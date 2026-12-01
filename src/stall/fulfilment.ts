import { assertRiskClear } from './risk'
import type { Bindings } from '../auth.server'
import { live } from './access'
import { allocateShipment,approvedShipmentLines,decimal,dispatchOrder,matchesShipment,remainingShipmentLines,SCALE } from './pier'
import { observeShipment } from './shipment-sync'
import { readOrder,saveOrder,type OrderWriteContext } from './store'
import { approval,actorLabel,fail,integer,requirePerson,text,type Actor,type Approval,type Order } from './model'
export async function liveApproval(env:Bindings,actor:Actor,a?:Approval,right='fulfillment') {
 await live(env,actor)
 if(!a||!await env.DB.prepare(`SELECT o.id FROM oa_operators o LEFT JOIN st_staff g ON g.actor_id=o.id WHERE o.id=? AND o.version=? AND o.status='active' AND (o.role IN ('owner','admin') OR (g.revision=? AND g.staff_role IN (?,'administrator')))` ).bind(a.by,a.version,a.scopeRevision??'',right).first()) fail('APPROVAL_REVOKED','The recorded approver no longer has authority. Review with a current approver.')
}
export function exactRevision(order:Order,p:any) { if(p.revision!==order.revision) fail('CHANGED','The order changed. Review its current exact revision.') }
function parcelLines(order:Order,selection:unknown) {
 if(selection===undefined) {
  if(order.shipment?.dispatches?.length) fail('PART_ALREADY_SHIPPED','Pier already shipped part of this order. Choose the remaining quantities for this parcel.')
  return remainingShipmentLines(order)
 }
 if(!Array.isArray(selection)||!selection.length||selection.length>order.lines.length) fail('INPUT','Choose at least one order line for the parcel.',400)
 const wanted=new Map<string,bigint>()
 for(const entry of selection) {
  const line=order.lines.find(line=>line.sku===entry?.sku)
  if(!line||wanted.has(line.itemId)) fail('INPUT','Choose each order line at most once.',400)
  wanted.set(line.itemId,BigInt(integer(entry.quantity,'Parcel quantity',1))*SCALE)
 }
 return allocateShipment(order,wanted)
}
function assertParcelAvailable(order:Order) {
 const remaining=new Map(remainingShipmentLines(order).map(line=>[line.orderLineId,decimal(line.quantity)]))
 if(approvedShipmentLines(order).some(line=>decimal(line.quantity)>(remaining.get(line.orderLineId)??0n))||
  order.shipment?.dispatches?.some(dispatch=>dispatch.reference===order.shipment?.reference))
  fail('SHIPMENT_CHANGED','Pier already dispatched stock or used the reference for this parcel. Review the dispatch history before continuing.')
}
function parcelSuperseded():never {
 return fail('SHIPMENT_CHANGED','Pier shipped stock assigned to this parcel. Review the dispatch history and prepare another parcel for the remaining quantities.')
}
export async function shipmentCommand(env:Bindings,actor:Actor,type:string,p:any,preparation?:OrderWriteContext) {
 let order=await readOrder(env.DB,text(p.orderId,'Order'))
 await assertRiskClear(env,order.id)
 const before=order
 order=await observeShipment(env,actor,order)
 if(type==='shipment.prepare') {
  if(order.shipment?.status==='shipped') fail('ALREADY_SHIPPED',`Pier already shipped this order (${order.shipment.reference}).`)
  exactRevision(order,p)
  if(order.status!=='reserved'||!order.payment||!order.reservation) fail('SHIPMENT','Only paid orders with fully reserved stock can be shipped.')
  if(order.shipment?.status==='pending') fail('SHIPMENT','Reconcile the approved parcel before preparing the next one.')
  const reference=text(p.reference,'Shipment reference')
  const dispatches=order.shipment?.dispatches
  if(dispatches?.some(dispatch=>dispatch.reference===reference)) fail('SHIPMENT_REFERENCE','This order already has a dispatch with that reference. Enter a distinct reference for this parcel.')
  const lines=parcelLines(order,p.lines)
  if(!lines.length) fail('SHIPMENT_QUANTITY','No reserved quantities remain to ship.')
  return saveOrder(env,{...order,shipment:{id:order.shipment?.status==='draft'?order.shipment.id:crypto.randomUUID(),reference,status:'draft',preparedBy:actorLabel(actor),lines,...(dispatches?{dispatches}:{})}},'shipment.prepared',actor,'stripe',preparation)
 }
 requirePerson(actor)
 if(order.shipment?.dispatches?.some(dispatch=>dispatch.parcel?.approval.revision===p.revision)) return order
 if(order.shipment?.status==='shipped') fail('ALREADY_SHIPPED',`Pier already shipped this order (${order.shipment.reference}).`)
 if(before.shipment?.status==='pending'&&order.shipment?.status==='partial') parcelSuperseded()
 if(!order.shipment||order.shipment.status==='partial') fail('SHIPMENT','Prepare and review the next parcel first.')
 if(order.shipment.status==='draft') {
  exactRevision(order,p)
  assertParcelAvailable(order)
  order=await saveOrder(env,{...order,shipment:{...order.shipment,status:'pending',approval:approval(actor,order.revision)}},'shipment.approved',actor)
 } else {
  if(p.revision!==order.revision&&p.revision!==order.shipment.approval?.revision) fail('CHANGED','Review the current shipment before resuming.')
  if(p.revision===order.revision&&(order.shipment.approval?.by!==actor.id||order.shipment.approval?.version!==actor.version)) order=await saveOrder(env,{...order,shipment:{...order.shipment,approval:approval(actor,order.revision)}},'shipment.reapproved',actor)
 }
 const finished=await finishShipment(env,actor,order)
 if(!finished.shipment?.dispatches?.some(dispatch=>dispatch.parcel?.id===order.shipment?.id)) parcelSuperseded()
 return finished
}
export async function finishShipment(env:Bindings,actor:Actor,order:Order) {
 if(order.shipment?.status!=='pending') return order
 await liveApproval(env,actor,order.shipment.approval)
 const observed=await observeShipment(env,actor,order)
 if(observed.shipment?.status!=='pending') return observed
 assertParcelAvailable(observed)
 await assertRiskClear(env,order.id)
 const result=await dispatchOrder(env,observed)
 validateShipment(observed,result)
 const shipped=await observeShipment(env,actor,observed)
 if(!shipped.shipment?.dispatches?.some(dispatch=>dispatch.id===result.id&&dispatch.parcel?.id===observed.shipment?.id))
  fail('PIER_RESPONSE','Pier did not confirm the approved parcel in its dispatch history. Reconcile this shipment.',502)
 return shipped
}
export function validateShipment(order:Order,result:any) {
 if(!matchesShipment(order,result)) fail('PIER_RESPONSE','Pier shipment does not match the approved parcel. Reconcile this shipment.',502)
}
