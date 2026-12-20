import type { Bindings } from '../auth.server'
import { audit,changed,commit } from './access'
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

// Only a native person save can establish the exact terms for delegation.
// The preparation audit and revision are written together. Older drafts fail closed.
export async function readyForPublication(db:D1Database,product:Product) {
 const draft=product.value.draft
 return !!draft?.active&&!draft.archived&&!draft.publishAt&&draft.sku===product.id&&
  !!await db.prepare("SELECT 1 FROM st_audit WHERE id=? AND subject=? AND action='product.prepared' AND actor NOT LIKE 'agent:%'")
   .bind(product.revision,product.id).first()
}

export async function productCommand(env:Bindings,actor:Actor,type:string,p:any,publication?:{revision:number;seq:number}) {
 const sku=text(p.sku,'SKU',100)
 const prior=(await products(env.DB)).find(p=>p.id===sku)
 let value:ProductValue
 if(type==='product.prepare') {
  if(prior&&p.revision!==prior.revision) fail('CHANGED','Refresh this product before preparing a new version.')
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
  if(!actor.businessConsent||!publication||type!=='product.approve') requirePerson(actor)
  if(!prior?.value.draft||p.revision!==prior.revision) fail('CHANGED','Approve the exact prepared product revision.')
  if(actor.agent&&!await readyForPublication(env.DB,prior)) fail('NOT_READY','Ask a person to save an active, unscheduled draft with the exact terms.')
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
 const revision=crypto.randomUUID()
 const statement=prior?env.DB.prepare('UPDATE st_products SET value_json=?,revision=? WHERE id=? AND revision=?').bind(JSON.stringify(value),revision,sku,prior.revision):env.DB.prepare('INSERT INTO st_products VALUES(?,?,?)').bind(sku,JSON.stringify(value),revision)
 // Pier can take time. Fence policy changes during that read alongside Stop and revocation.
 const fence=publication?[env.DB.prepare(`INSERT INTO st_guard(value) VALUES(EXISTS(
  SELECT 1 FROM agent_door_state WHERE id=1 AND json_extract(envelope,'$.revision')=?
  AND json_extract(envelope,'$.seq')=?))`).bind(publication.revision,publication.seq)]:[]
 await commit(env.DB,actor,[...fence,statement,changed(env.DB),audit(env.DB,actor,sku,type==='product.prepare'?'product.prepared':'product.published',revision)])
 return {id:sku,value,revision}
}
