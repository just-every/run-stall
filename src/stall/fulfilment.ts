import { assertRiskClear,riskBlock } from './risk'
import type { Bindings } from '../auth.server'
import { changed,commit,live,systemAudit } from './access'
import { sendPickupReady } from './order-mail'
import { allocateShipment,approvedShipmentLines,assertOriginalPier,decimal,dispatchOrder,fullyReserved,matchesShipment,pierState,remainingShipmentLines,reservedShipmentLines,SCALE } from './pier'
import { observePierWork } from './pier-work'
import { refuseUndecided } from './address-change'
import { ordersWithTracking,parcelTracking } from './parcel-tracking'
import { observeShipment } from './shipment-sync'
import { orders,readOrder,saveOrder,type OrderWriteContext } from './store'
import { approval,actorLabel,fail,integer,paidBack,physicalLines,refuseUnrecorded,requirePerson,text,unrecordedCents,type Actor,type Approval,type Order,type ParcelTracking,type Shipment } from './model'
export function approvalAuthority(a:Approval,right='fulfillment') {
 return {
  sql:`SELECT o.id FROM oa_operators o LEFT JOIN st_staff g ON g.actor_id=o.id WHERE o.id=? AND o.version=? AND o.status='active' AND (o.role IN ('owner','admin') OR (g.revision=? AND g.staff_role IN (?,'administrator')))`,
  args:[a.by,a.version,a.scopeRevision??'',right],
 }
}
export async function liveApproval(env:Bindings,actor:Actor,a?:Approval,right='fulfillment') {
 await live(env,actor)
 if(!a) fail('APPROVAL_REVOKED','The recorded approver no longer has authority. Review with a current approver.')
 const {sql,args}=approvalAuthority(a,right)
 if(!await env.DB.prepare(sql).bind(...args).first()) fail('APPROVAL_REVOKED','The recorded approver no longer has authority. Review with a current approver.')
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
  if(!line?.itemId||wanted.has(line.itemId)) fail('INPUT','Choose each order line at most once.',400)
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
/** Goods leave only while the shop still has money for them. A second parcel counts too. */
function refuseUnpaid(order:Order) {
 refuseUnrecorded(order)
 if(paidBack(order)) fail('REFUNDED','The customer has the whole payment back, so nothing more can be sent. Release what Pier still keeps for this order there.')
}
/** What keeps an agent from sending this order, whoever says yes. */
function refuseUnready(order:Order) {
 const refunded=order.refunds.some(r=>['pending','draft','succeeded'].includes(r.status))
 if(order.tax&&!order.tax.transactionId&&!refunded) fail('TAX_OPEN',`Stripe does not hold the sales tax of this order yet, so nothing can be sent.${order.taxOpen?` ${order.taxOpen.message}`:''}`)
 if(order.status!=='reserved'||!order.reservation||order.pickup||order.substitution||
  (order.shipping&&order.shipping.service.kind!=='ship')||refunded)
  fail('SHIPMENT','Use a paid, reserved shipping order without an open or completed refund.')
 if(!order.shipment) {refuseUnrecorded(order);refuseUndecided(order)}
}
type Dispatch={orderId:string;revision:string;tracking?:ParcelTracking}
/** The number an agent gives for a parcel. One that another customer already got is a mix-up, and no person looks at it here. */
async function agentTracking(db:D1Database,p:Dispatch) {
 const tracking=parcelTracking(p.tracking)
 if(tracking&&ordersWithTracking(await orders(db),p.orderId,'',tracking).length) fail('TRACKING_USED','Another order already has this tracking number.')
 return tracking
}
/** Checked before the owner is asked: their yes could not send this parcel. One that was begun is judged when the call runs,
 * unless money went back since. */
export async function checkDispatch(db:D1Database,p:Dispatch) {
 const order=await readOrder(db,p.orderId)
 if(order.shipment?.status==='pending') {
  if(unrecordedCents(order)||order.refunds.some(r=>['pending','draft','succeeded'].includes(r.status)))
   fail('PARCEL_REFUNDED','Money of this order went back, or is about to, after its parcel was begun.')
  return
 }
 if(order.erasedAt||!order.payment) fail('NOT_FOUND','Paid order not found.',404)
 exactRevision(order,p)
 refuseUnready(order)
 if(order.shipment) fail('SHIPMENT','Leave the existing shipment to its original workflow.')
 await agentTracking(db,p)
}
// A delegation covers the entire original reservation. Never consume a desk
// draft, substitute goods, collect a pickup or authorize a different parcel.
export async function dispatchReserved(env:Bindings,actor:Actor,p:Dispatch,operationId:string) {
 if(actor.businessTool!=='stall.shipment.dispatch'||!actor.businessConsent||!actor.businessGuards) fail('FORBIDDEN','Use signed dispatch authority.',403)
 const db=env.DB
 let order=await readOrder(db,p.orderId)
 if(order.erasedAt||!order.payment) fail('NOT_FOUND','Paid order not found.',404)
 exactRevision(order,p)
 refuseUnready(order)
 const original=order.reservation!
 const existing=order.shipment
 if(existing&&(existing.status!=='pending'||existing.approval?.by!==actorLabel(actor)||existing.dispatches?.length||
  !await db.prepare(`SELECT 1 FROM agent_door_audit WHERE id=? AND agent=? AND json_extract(row,'$.consent')=?
   AND json_extract(row,'$.sponsor.id')=? AND json_extract(row,'$.tool')='stall.shipment.dispatch'`)
   .bind(existing.id,actor.grantId!,actor.businessConsent,actor.id).first()))
  fail('SHIPMENT','Leave the existing shipment to its original workflow.')
 await assertRiskClear(env,order.id)
 assertOriginalPier(env,order)
 const checkStock=(state:any)=>{
  if(!Array.isArray(state.orders)||!Array.isArray(state.items)||physicalLines(order.lines).some(line=>
   !state.items.some((item:any)=>item.id===line.itemId&&item.sku===line.sku&&!item.archived)))
   fail('SHIPMENT_CHANGED','Verify the active Pier items on the original reservation.')
  const current=state.orders.find((entry:any)=>entry.id===original.id)
  if(!current||current.customerId!==order.pierCustomerId||!Array.isArray(state.shipments)||
   state.shipments.some((entry:any)=>entry.orderId===original.id)||
   !fullyReserved(current,physicalLines(order.lines),order.promotion?.lineDiscounts?.some(l=>l.discountCents>0))||
   current.lines.length!==original.lines.length||new Set(current.lines.map((l:any)=>l.id)).size!==current.lines.length||
   !original.lines.every(line=>current.lines.some((entry:any)=>entry.id===line.id&&entry.itemId===line.itemId&&
    decimal(entry.quantity)===decimal(line.quantity)&&decimal(entry.reserved)===decimal(line.quantity))))
   fail('SHIPMENT_CHANGED','Pier must still hold every original unit for this order.')
 }
 const state=await pierState(env)
 if(existing) {
  const observed=await observeShipment(env,actor,order,state)
  if(observed.status==='shipped'&&observed.shipment?.dispatches?.some(d=>d.parcel?.id===existing.id)) return observed
  exactRevision(observed,p)
  refuseUnrecorded(observed)
 }
 checkStock(state)
 const guard=(revision:string)=>db.prepare(`INSERT INTO st_guard(value) SELECT count(*) FROM st_orders
  WHERE id=? AND revision=? AND NOT ${riskBlock()} AND NOT EXISTS(
   SELECT 1 FROM st_return_cases c WHERE c.order_id=st_orders.id AND c.kind='cancellation' AND c.state IN ('requested','accepted'))`)
  .bind(order.id,revision)
 if(!existing) {
  const by=actorLabel(actor),tracking=await agentTracking(db,p)
  order=await saveOrder(env,{...order,shipment:{id:operationId,reference:'parcel-'+operationId,status:'pending',
   preparedBy:by,approval:{...approval(actor,order.revision),by},lines:reservedShipmentLines(order),...(tracking?{tracking}:{})}},
   'shipment.delegated',actor,'pier',{before:[guard(order.revision)]})
 }
 assertParcelAvailable(order)
 const result=await dispatchOrder(env,order,undefined,{checkStock,claim:attempt=>commit(db,actor,[guard(order.revision),attempt,changed(db)])})
 validateShipment(order,result)
 const shipped=await observeShipment(env,actor,order)
 if(shipped.status!=='shipped'||!shipped.shipment?.dispatches?.some(d=>d.id===result.id&&d.parcel?.id===order.shipment?.id))
  fail('PIER_RESPONSE','Check the original dispatch. Pier has not confirmed it.',502)
 return shipped
}

export async function shipmentCommand(env:Bindings,actor:Actor,type:string,p:any,preparation?:OrderWriteContext) {
 let order=await readOrder(env.DB,text(p.orderId,'Order'))
 if(order.shipping?.service.kind==='pickup') fail('PICKUP','Use the pickup actions for this order.')
 if(order.substitution?.status==='accepted'&&!order.shipment) fail('SUBSTITUTION_ACCEPTED','Review the replacement shipment draft for the goods the shopper accepted.')
 await assertRiskClear(env,order.id)
 const before=order
 order=await observeShipment(env,actor,order)
 if(type==='shipment.prepare') {
  if(order.shipment?.status==='shipped') fail('ALREADY_SHIPPED',`Pier already shipped this order (${order.shipment.reference}).`)
  exactRevision(order,p)
  refuseUnpaid(order)
  refuseUndecided(order)
  if(order.status!=='reserved'||!order.payment||!order.reservation) fail('SHIPMENT','Only paid orders with fully reserved stock can be shipped.')
  if(order.shipment?.status==='pending') fail('SHIPMENT','Reconcile the approved parcel before preparing the next one.')
  const reference=text(p.reference,'Shipment reference')
  const dispatches=order.shipment?.dispatches
  if(dispatches?.some(dispatch=>dispatch.reference===reference)) fail('SHIPMENT_REFERENCE','This order already has a dispatch with that reference. Enter a distinct reference for this parcel.')
  const lines=parcelLines(order,p.lines),tracking=parcelTracking(p.tracking)
  if(!lines.length) fail('SHIPMENT_QUANTITY','No reserved quantities remain to ship.')
  return saveOrder(env,{...order,shipment:{id:order.shipment?.status==='draft'?order.shipment.id:crypto.randomUUID(),reference,status:'draft',preparedBy:actorLabel(actor),lines,...(tracking?{tracking}:{}),...(dispatches?{dispatches,fulfilledSkus:order.shipment?.fulfilledSkus}:{})}},'shipment.prepared',actor,'stripe',preparation)
 }
 requirePerson(actor)
 if(order.shipment?.dispatches?.some(dispatch=>dispatch.parcel?.approval.revision===p.revision)) return order
 if(order.shipment?.status==='shipped') {
  if(before.shipment?.status==='shipped') return order
  fail('ALREADY_SHIPPED',`Pier already shipped this order (${order.shipment.reference}).`)
 }
 if(!order.shipment||order.shipment.status==='partial') fail('SHIPMENT','Prepare and review the next parcel first.')
 if(order.shipment.status==='draft') {
  exactRevision(order,p)
  refuseUnpaid(order)
  refuseUndecided(order)
  assertParcelAvailable(order)
  order=await saveOrder(env,{...order,shipment:{...order.shipment,status:'pending',approval:approval(actor,order.revision)}},'shipment.approved',actor)
 } else {
  if(p.revision!==order.revision&&p.revision!==order.shipment.approval?.revision) fail('CHANGED','Review the current shipment before resuming.')
  if(p.revision===order.revision&&(order.shipment.approval?.by!==actor.id||order.shipment.approval?.version!==actor.version)) order=await saveOrder(env,{...order,shipment:{...order.shipment,approval:approval(actor,order.revision)}},'shipment.reapproved',actor)
 }
 return finishShipment(env,actor,order)
}
/** What Pier sent, without the parcel that stays here. */
function sentOnly({dispatches=[],fulfilledSkus}:Shipment):Shipment|undefined {
 const last=dispatches.at(-1),parcel=last?.parcel
 return last&&{id:parcel?.id??last.id,reference:dispatches.map(dispatch=>dispatch.reference).join(' · '),status:'partial',preparedBy:parcel?.preparedBy??'pier',...(parcel?{approval:parcel.approval}:{}),pierShipmentId:last.id,dispatches,fulfilledSkus}
}
export async function finishShipment(env:Bindings,actor:Actor,order:Order) {
 if(order.shipment?.status!=='pending') return order
 await liveApproval(env,actor,order.shipment.approval)
 const observed=await observeShipment(env,actor,order)
 if(observed.shipment?.status!=='pending') return observed
 // Pier has not sent this parcel yet, so a refund made in Stripe since its approval still holds it back.
 refuseUnrecorded(observed)
 if(paidBack(observed)) await saveOrder(env,{...observed,shipment:sentOnly(observed.shipment)},'shipment.withdrawn',actor)
 refuseUnpaid(observed)
 assertParcelAvailable(observed)
 await assertRiskClear(env,order.id)
 const result=await dispatchOrder(env,observed)
 validateShipment(observed,result)
 const shipped=await observeShipment(env,actor,observed)
 if(!shipped.shipment?.dispatches?.some(dispatch=>dispatch.id===result.id&&dispatch.parcel?.id===observed.shipment?.id))
  fail('PIER_RESPONSE','Pier did not confirm the approved parcel in its dispatch history. Reconcile this shipment.',502)
 return shipped
}
export function validateShipment(order:Order,result:any,pickupReference?:string) {
 if(!matchesShipment(order,result,pickupReference,pickupReference?reservedShipmentLines(order):undefined)) fail('PIER_RESPONSE','Pier shipment does not match the approved parcel. Reconcile this shipment.',502)
}

const pickupDispatch = (order:Order) => ({commandId:`stall-pickup-${order.id}`,reference:`pickup-${order.id}`})

/** Before ready or collection, verify that Pier still holds the original lines.
 * A lost collection reply can also be resolved from the original dispatch. */
async function checkPickupStock(env:Bindings,order:Order,dispatch?:ReturnType<typeof pickupDispatch>) {
 assertOriginalPier(env,order)
 const state=await pierState(env)
 if(!Array.isArray(state.orders)||!Array.isArray(state.shipments)) fail('PIER_RESPONSE','Pier did not return orders and shipments. Check the pickup reservation.',502)
 const original=order.reservation!
 const current=state.orders.find((entry:any)=>entry.id===original.id)
 if(!current||current.customerId!==order.pierCustomerId||!Array.isArray(current.lines))
  fail('PICKUP_STOCK','Pier is missing the original pickup reservation. Check the order in Pier.')
 const work=dispatch&&await env.DB.prepare('SELECT attempts,provider_id FROM st_pier_work WHERE id=? AND order_id=?').bind(dispatch.commandId,order.id).first<{attempts:number;provider_id:string|null}>()
 const dispatched=state.shipments.filter((entry:any)=>entry.orderId===original.id)
 if(dispatched.length) {
  const result=dispatched[0]
  if(dispatch&&work&&work.attempts>0&&dispatched.length===1&&result.reference===dispatch.reference&&(!work.provider_id||work.provider_id===result.id)) {
   validateShipment(order,result,dispatch.reference)
   await observePierWork(env.DB,dispatch.commandId,result.id)
   return result
  }
  fail('PICKUP_STOCK','Pier already dispatched stock from this reservation. Review the dispatch in Pier before proceeding.')
 }
 if(work?.provider_id) fail('PICKUP_STOCK','Pier is missing the dispatch already recorded for this pickup. Restore its dispatch history before continuing.')
 const split=order.promotion?.lineDiscounts?.some(line=>line.discountCents>0)
 if(!fullyReserved(current,physicalLines(order.lines),split)||current.lines.length!==original.lines.length||!original.lines.every(line=>current.lines.some((entry:any)=>entry.id===line.id&&entry.itemId===line.itemId&&decimal(entry.quantity)===decimal(line.quantity))))
  fail('PICKUP_STOCK','Pier no longer holds the full original pickup reservation. Check the order in Pier.')
}

/** Persist the outcome without overwriting a collection or other concurrent edit. */
export async function sendPendingPickup(env:Bindings,orderId:string) {
 const {notice,refusal}=await sendPickupReady(env,await readOrder(env.DB,orderId))
 const revision=crypto.randomUUID()
 await env.DB.batch([
  env.DB.prepare(`UPDATE st_orders SET value_json=json_set(value_json,'$.pickup.ready.notice',?,'$.revision',?${refusal?",'$.pickup.ready.refusal',json(?)":''}),revision=? WHERE id=? AND json_extract(value_json,'$.pickup.ready.notice')='pending'`)
   .bind(notice,revision,...(refusal?[JSON.stringify(refusal)]:[]),revision,orderId),
  changed(env.DB),
  systemAudit(env.DB,orderId,`pickup.notice-${notice}`,'mail'),
  env.DB.prepare('DELETE FROM st_guard'),
 ])
 return readOrder(env.DB,orderId)
}

export async function pickupCommand(env:Bindings,actor:Actor,type:'pickup.ready'|'pickup.collect',p:{orderId?:unknown;revision?:unknown}) {
 requirePerson(actor)
 let order=await readOrder(env.DB,text(p.orderId,'Order'))
 const place=order.shipping?.place
 if(order.shipping?.service.kind!=='pickup'||!place?.name||!place.address)
  fail('PICKUP','This order has no saved local pickup location.')
 if(order.status==='picked_up'||(type==='pickup.ready'&&order.pickup)) return order
 if(type==='pickup.collect'&&!order.pickup) fail('PICKUP','Mark the order ready for pickup first.')
 if(!order.pickup?.collection) {refuseUnpaid(order);await assertRiskClear(env,order.id)}
 if(!order.pickup) order=await observeShipment(env,actor,order)
 if(!order.payment||!order.reservation||order.status!=='reserved'||(order.shipment&&order.shipment.status!=='draft'))
  fail('PICKUP','Only paid pickup orders with fully reserved stock and no dispatch can be collected here.')

 if(type==='pickup.ready') {
  exactRevision(order,p)
  await checkPickupStock(env,order)
  try {
   order=await saveOrder(env,{...order,shipment:undefined,pickup:{ready:{by:actor.id,at:new Date().toISOString(),notice:'pending'}}},'pickup.ready',actor)
  } catch(error) {
   const current=await readOrder(env.DB,order.id)
   if(current.pickup) return current
   throw error
  }
  // Only the writer that won the ready transition attempts mail.
  return sendPendingPickup(env,order.id)
 }

 const pickup=order.pickup!
 if(!pickup.collection) {
  exactRevision(order,p)
  await checkPickupStock(env,order)
  try {
   order=await saveOrder(env,{...order,pickup:{...pickup,collection:approval(actor,order.revision)}},'pickup.collection-approved',actor)
  } catch(error) {
   const current=await readOrder(env.DB,order.id)
   if(current.pickup?.collection) return current
   throw error
  }
 } else if(p.revision!==order.revision&&(p.revision!==pickup.collection.revision||pickup.collection.by!==actor.id||pickup.collection.version!==actor.version||pickup.collection.scopeRevision!==actor.scopeRevision)) {
  return order
 }

 const dispatch=pickupDispatch(order)
 let result=await checkPickupStock(env,order,dispatch)
 if(!result) {
  await live(env,actor)
  await assertRiskClear(env,order.id)
  // The goods are still here, so money that went back since the collection was approved keeps them here.
  const current=await readOrder(env.DB,order.id)
  refuseUnrecorded(current)
  if(paidBack(current)) await saveOrder(env,{...current,pickup:{...current.pickup!,collection:undefined}},'pickup.collection-withdrawn',actor)
  refuseUnpaid(current)
  result=await dispatchOrder(env,order,dispatch)
 }
 validateShipment(order,result,dispatch.reference)
 // The provider effect is complete. Retry the local write if another action
 // changed the order while Pier was responding.
 for(let attempt=0;attempt<2;attempt++) {
  const current=await readOrder(env.DB,order.id)
  if(current.status==='picked_up') return current
  try {
   return await saveOrder(env,{...current,status:'picked_up',pickup:{...current.pickup!,collection:{...current.pickup!.collection!,completedAt:new Date().toISOString(),dispatchId:result.id}}},'pickup.collected',actor)
  } catch(error) {
   if(attempt===1||current.revision===(await readOrder(env.DB,order.id)).revision) throw error
  }
 }
 return readOrder(env.DB,order.id)
}
