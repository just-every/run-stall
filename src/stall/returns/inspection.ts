import type { Bindings } from '../../auth.server'
import { audit,changed,commit,digest,live } from '../access'
import { shopCurrency } from '../market'
import { fail,integer,text,type Actor,type Order,type Refund } from '../model'
import { readOrder } from '../store'
import type { CaseLine,CaseRow } from './eligibility'
import { requireDecider } from './policy'

export type InspectionGroup={
 sku:string;quantity:number;condition:'resellable'|'damaged';disposition:'restock'|'quarantine'|'dispose';approved:boolean
}
export type Inspection={groups:InspectionGroup[];at:string;by:string}
type Quantity={sku:string;quantity:number}
type Receipt={id:string;lines_json:string;inspection_json:string|null}

function quantities(groups:Quantity[]) {
 const totals=new Map<string,number>()
 for(const {sku,quantity} of groups) totals.set(sku,(totals.get(sku)??0)+quantity)
 return [...totals].map(([sku,quantity])=>({sku,quantity})).sort((a,b)=>a.sku.localeCompare(b.sku))
}
function inspectedGroups(input:unknown,authorized:CaseLine[]) {
 if(!Array.isArray(input)||!input.length) fail('INPUT','Record at least one received unit.',400)
 const groups=new Map<string,InspectionGroup>()
 for(const raw of input) {
  const sku=text(raw?.sku,'Received SKU',100),quantity=integer(raw?.quantity,'Received quantity',1,1000000)
  const {condition,disposition,approved}=raw
  if((condition!=='resellable'&&condition!=='damaged')||(disposition!=='restock'&&disposition!=='quarantine'&&disposition!=='dispose')||typeof approved!=='boolean')
   fail('INPUT','Choose a condition, disposition and refund decision for each group.',400)
  if(condition==='damaged'&&disposition==='restock') fail('INPUT','Choose quarantine or disposal for damaged units.',400)
  const key=JSON.stringify([sku,condition,disposition,approved])
  groups.set(key,{sku,quantity:quantity+(groups.get(key)?.quantity??0),condition,disposition,approved})
 }
 const sorted=[...groups.keys()].sort().map(key=>groups.get(key)!)
 const cap=new Map(authorized.map(line=>[line.sku,line.quantity]))
 if(quantities(sorted).some(line=>line.quantity>(cap.get(line.sku)??0)))
  fail('INSPECTION_QUANTITY','Received quantities must fit the accepted lines on this case.',400)
 return sorted
}

const receiptFor=(db:D1Database,caseId:string,orderId:string)=>
 db.prepare('SELECT id,lines_json,inspection_json FROM st_return_receipts WHERE request_id=? AND order_id=?').bind(caseId,orderId).first<Receipt>()
export const parseInspection=(value:string|null):Inspection|null=>value?JSON.parse(value):null
export const approvedQuantities=(inspection:Inspection)=>quantities(inspection.groups.filter(group=>group.approved))
export const canRetryReturnRefund=(status:Refund['status'])=>status==='failed'||status==='canceled'
export function linkedRefund(refundsJson:string|null,caseId:string,currency:Order['currency']) {
 const refund=(JSON.parse(refundsJson??'[]') as Refund[]).findLast(refund=>refund.returnCaseId===caseId)
 return refund?{id:refund.id,amountCents:refund.amountCents,...(currency===shopCurrency?{}:{currency}),status:refund.status,source:refund.source??'stripe',lines:refund.lines}:null
}

export async function inspectReturn(env:Bindings,actor:Actor,p:any) {
 requireDecider(actor)
 const caseId=text(p.caseId,'Return case',100),revision=text(p.revision,'Reviewed case revision',100)
 const row=await env.DB.prepare('SELECT id,order_id,kind,state,lines_json,revision FROM st_return_cases WHERE id=?').bind(caseId).first<CaseRow&{revision:string}>()
 if(!row) fail('NOT_FOUND','Return case not found.',404)
 const order=await readOrder(env.DB,row.order_id)
 if(order.erasedAt) fail('NOT_FOUND','Return case not found.',404)
 if(row.kind!=='return'||row.state!=='accepted'||!order.payment||order.shipment?.status!=='shipped')
  fail('RETURN_STATE','Inspection requires an accepted return of a paid, shipped order.')
 if(row.revision!==revision) fail('CHANGED','The return case changed. Review its current state.')
 const groups=inspectedGroups(p.groups,JSON.parse(row.lines_json)),lines=JSON.stringify(quantities(groups))
 function replay(receipt:Receipt|null) {
  const saved=parseInspection(receipt?.inspection_json??null)
  if(!receipt||!saved) return null
  if(JSON.stringify(saved.groups)!==JSON.stringify(groups))
   fail('RETURN_RECORDED','This case already has a different inspection.')
  return {receiptId:receipt.id,inspection:saved}
 }
 const prior=await receiptFor(env.DB,caseId,order.id),existing=replay(prior)
 if(existing) {await live(env,actor);return existing}
 if(prior&&JSON.stringify(quantities(JSON.parse(prior.lines_json)))!==lines)
  fail('INSPECTION_QUANTITY','Inspect the same quantities as the existing receipt.')
 const at=new Date().toISOString(),inspection:Inspection={groups,at,by:actor.id}
 const id=prior?.id??crypto.randomUUID()
 const guard=env.DB.prepare(`INSERT INTO st_guard(value) SELECT count(*) FROM st_return_cases c
  JOIN st_orders o ON o.id=c.order_id
  WHERE c.id=? AND c.revision=? AND o.revision=? AND json_extract(o.value_json,'$.erasedAt') IS NULL`).bind(caseId,revision,order.revision)
 const write=prior
  ?env.DB.prepare('UPDATE st_return_receipts SET inspection_json=? WHERE id=? AND inspection_json IS NULL').bind(JSON.stringify(inspection),id)
  :env.DB.prepare('INSERT INTO st_return_receipts(id,request_id,order_id,source_revision,lines_json,fingerprint,received_by,created_at,inspection_json) VALUES(?,?,?,?,?,?,?,?,?)')
   .bind(id,caseId,order.id,order.revision,lines,await digest(JSON.stringify({revision:order.revision,lines:JSON.parse(lines)})),actor.id,at,JSON.stringify(inspection))
 try {
  await commit(env.DB,actor,[guard,write,changed(env.DB),audit(env.DB,actor,order.id,'return.inspected')])
 } catch(error) {
  await live(env,actor)
  const winner=replay(await receiptFor(env.DB,caseId,order.id))
  if(winner) return winner
  throw error
 }
 return {receiptId:id,inspection}
}

export async function returnRefundQuantities(db:D1Database,caseId:string,orderId:string) {
 const row=await db.prepare("SELECT r.inspection_json FROM st_return_cases c LEFT JOIN st_return_receipts r ON r.request_id=c.id AND r.order_id=c.order_id WHERE c.id=? AND c.order_id=? AND c.kind='return' AND c.state='accepted'").bind(caseId,orderId).first<{inspection_json:string|null}>()
 if(!row) fail('NOT_FOUND','Accepted return case for this order not found.',404)
 const inspection=parseInspection(row.inspection_json)
 if(!inspection) fail('RETURN_INSPECTION','Record the received units and their inspection before preparing a refund.')
 const lines=approvedQuantities(inspection)
 if(!lines.length) fail('RETURN_INSPECTION','The inspection did not approve any units for refund.')
 return lines
}
