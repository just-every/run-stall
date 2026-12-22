import type { Bindings } from '../auth.server'
import { audit,changed,commit,digest } from './access'
import { products } from './store'
import { productDetails } from './product-details'
import { decimal,pierState,SCALE,stockLookup } from './pier'
import { checkListing } from './listing-checks'
import { sellables } from './listing'
import { actorLabel,approval,fail,integer,requirePerson,text,type Actor,type Product,type ProductValue } from './model'
export function productFields(input: {name?: unknown; description?: unknown; unitCents?: unknown}) {
 return {
  name:text(input.name,'Product name'),
  description:typeof input.description==='string'&&input.description.length<=4000?input.description:fail('INPUT','Description must be at most 4000 characters.',400),
  unitCents:integer(input.unitCents,'Unit cents',1),
 }
}

export function unpublishedProduct(draft: Omit<ProductValue,'draft'>): ProductValue {
 const {publishAt:_when,archived:_gone,...unlisted}=draft
 return {...unlisted,active:false,draft}
}

type Delegation={agent:{id:string};person:{id:string};consent?:string;scopes:readonly string[]}
type Publication={tool:string;operationId:string;scopes:readonly string[]}

function copyDraft(value:ProductValue,description:string) {
 const {approval:_approval,draft:_draft,...listing}=value
 return {...listing,description}
}

// Bind the entire prepared record to the native audit, including terms inherited
// from the base. The receipt carries no extra authority across a restore.
const termsReceipt=(revision:string,value:ProductValue)=>digest(JSON.stringify([revision,value]))

// The door operation UUID doubles as the native preparation revision. Ordinary
// personal drafts have no matching signed preparation decision, even at the same price.
async function preparation(db:D1Database,product:Product,grant?:Delegation,fence=false) {
 const {id,revision,value}=product, draft=value.draft
 if(!draft?.active||draft.archived||draft.publishAt||draft.sku!==id) return
 const copy=grant?.consent&&value.approval&&value.active&&!value.archived&&!value.publishAt&&
  JSON.stringify(draft)===JSON.stringify(copyDraft(value,draft.description))
 const sql=`SELECT 1 FROM st_audit p WHERE p.id=? AND p.subject=? AND p.action='product.prepared'
  AND (p.actor NOT LIKE 'agent:%' OR EXISTS(
   SELECT 1 FROM agent_door_audit a WHERE a.id=p.id AND a.agent=? AND p.actor='agent:'||a.agent
   AND ((? AND json_extract(a.row,'$.tool')='stall.catalog.refresh')
    OR (json_extract(a.row,'$.tool')='stall.catalog.prepare' AND EXISTS(
     SELECT 1 FROM st_audit t WHERE t.id=? AND t.action='product.terms-recorded' AND t.actor=p.actor AND t.subject=p.subject)))
   AND json_extract(a.row,'$.consent')=?
   AND json_extract(a.row,'$.sponsor.id')=? AND (json_extract(a.row,'$.decision') IN ('autonomous','approval')
    OR EXISTS(SELECT 1 FROM agent_door_reviews r WHERE r.id=json_extract(a.row,'$.review.id') AND r.state='reviewed'))
  ))`
 return db.prepare(fence?`INSERT INTO st_guard(value) VALUES(EXISTS(${sql}))`:sql)
  .bind(revision,id,grant?.agent.id??null,copy&&grant?.scopes.includes('catalog:refresh')?1:0,
   grant?.scopes.includes('catalog:prepare')?await termsReceipt(revision,value):null,grant?.consent??null,grant?.person.id??null)
}

export async function readyForPublication(db:D1Database,product:Product,grant?:Delegation) {
 return !!await (await preparation(db,product,grant))?.first()
}

export async function productCommand(env:Bindings,actor:Actor,type:string,p:any,publication?:Publication) {
 const sku=text(p.sku,'SKU',100)
 const prior=(await products(env.DB)).find(p=>p.id===sku)
 let value:ProductValue
 if(publication&&(actor.businessTool!==publication.tool||!actor.businessGuards)) fail('FORBIDDEN','Use signed catalog authority.',403)
 const editing=publication&&type==='product.prepare'
 const grant=publication?{agent:{id:actor.grantId!},person:actor,consent:actor.businessConsent,scopes:publication.scopes}:undefined
 if(editing) {
  const preparing=publication.tool==='stall.catalog.prepare'
  if(!actor.businessConsent||!publication.scopes.includes(preparing?'catalog:prepare':'catalog:refresh'))
   fail('FORBIDDEN','Explicit product preparation delegation required.',403)
  if(prior?.revision!==p.revision||(!prior&&!preparing)) fail('CHANGED','Check the current published revision.')
  const current=prior?.value
  if(current&&(current.draft||!current.approval||!current.active||current.archived||current.publishAt||current.sku!==sku))
   fail('NOT_READY','Use a published unscheduled SKU with no pending draft.')
  const draft=preparing
   ?{sku,...productFields(p),active:true,...(current?.details?{details:current.details}:{})}
   :copyDraft(current!,text(p.description,'Description',4000))
  await checkListing(env.DB,draft,await products(env.DB))
  value=current?{...current,draft}:unpublishedProduct(draft)
 } else if(type==='product.prepare') {
  if(prior&&p.revision!==prior.revision) fail('CHANGED',`${sku} already exists. Read its current revision from products in GET /api/stall/state, and send it as revision.`)
  const details=p.details===undefined?(prior?.value.draft??prior?.value)?.details:productDetails(p.details)
  const before=prior?.value.draft??prior?.value
  const archived=p.archived===undefined?before?.archived===true:p.archived===true
  let publishAt=p.publishAt===undefined?before?.publishAt:undefined
  if(p.publishAt!==undefined&&p.publishAt!==null) { const time=Date.parse(typeof p.publishAt==='string'?p.publishAt:''); if(!Number.isFinite(time)) fail('INPUT','Scheduled publication needs a valid date and time.',400);publishAt=new Date(time).toISOString() }
  if(archived) publishAt=undefined
  const draft:Omit<ProductValue,'draft'>={...(details&&Object.keys(details).length?{details}:{}),...(publishAt?{publishAt}:{}),...(archived?{archived:true as const}:{}),sku,...productFields(p),active:archived?false:p.active===true}
  await checkListing(env.DB,draft,await products(env.DB))
  value=prior?{...prior.value,draft}:unpublishedProduct(draft)
 } else {
  if(!actor.businessConsent||publication?.tool!=='stall.catalog.publish'||!publication.scopes.includes('catalog:publish')||type!=='product.approve') requirePerson(actor)
  if(!prior?.value.draft||p.revision!==prior.revision) fail('CHANGED','Approve the exact prepared product revision.')
  if(actor.agent&&!await readyForPublication(env.DB,prior,grant))
   fail('NOT_READY','Inspect the exact person-prepared draft or your own explicitly delegated revision.')
  await checkListing(env.DB,prior.value.draft,await products(env.DB))
  if(prior.value.draft.active) {
   const live=sellables(prior.value.draft)
   if(!live.length) fail('LISTING_VARIANTS','Keep at least one variant that is not archived.',400)
   const physical=live.filter(entry=>!entry.variant?.digitalFile)
   if(physical.length) {
    const stock=await pierState(env)
    const missing=physical.find(({sku})=>!Array.isArray(stock.items)||!stock.items.some((item:any)=>item.sku===sku&&!item.archived))
    if(missing) fail('PIER_SKU',`${missing.sku} must exist and be active in Pier before publication.`)
    if(actor.agent) {
     const lookup=stockLookup(env,stock)
     if(physical.some(({sku})=>decimal(lookup(sku)?.available??'0')<SCALE)) fail('NO_STOCK','Every physical variant needs available stock.')
    }
   }
  }
  value={...prior.value.draft,approval:{...approval(actor,prior.revision),by:actorLabel(actor)}}
 }
 const revision=editing?publication.operationId:crypto.randomUUID()
 const statement=prior?env.DB.prepare('UPDATE st_products SET value_json=?,revision=? WHERE id=? AND revision=?').bind(JSON.stringify(value),revision,sku,prior.revision):env.DB.prepare('INSERT INTO st_products VALUES(?,?,?)').bind(sku,JSON.stringify(value),revision)
 const fence:D1PreparedStatement[]=[]
 if(publication&&prior) fence.push(env.DB.prepare(`INSERT INTO st_guard(value) VALUES(EXISTS(
  SELECT 1 FROM st_products WHERE id=? AND revision=? AND value_json=?))`).bind(sku,prior.revision,JSON.stringify(prior.value)))
 if(publication&&!editing) fence.push((await preparation(env.DB,prior!,grant,true))!)
 if(publication?.tool==='stall.catalog.prepare') fence.push(audit(env.DB,actor,sku,'product.terms-recorded',await termsReceipt(revision,value)))
 await commit(env.DB,actor,[...fence,statement,changed(env.DB),audit(env.DB,actor,sku,type==='product.prepare'?'product.prepared':'product.published',revision)])
 return {id:sku,value,revision}
}
