import { assertRiskClear } from './risk'
import type { Bindings } from '../auth.server'
import { live } from './access'
import { assertOriginalPier,decimal,dispatchOrder,pierState } from './pier'
import { observeShipment } from './shipment-sync'
import { readOrder,saveOrder,type OrderWriteContext } from './store'
import { approval,actorLabel,fail,requirePerson,text,type Actor,type Approval,type DeliveryEvent,type LocalDelivery,type Order } from './model'
import { authorize } from './permissions'
import { observePierWork } from './pier-work'
export async function liveApproval(env:Bindings,actor:Actor,a?:Approval,right='fulfillment') {
 await live(env,actor)
 if(!a||!await env.DB.prepare(`SELECT o.id FROM oa_operators o LEFT JOIN st_staff g ON g.actor_id=o.id WHERE o.id=? AND o.version=? AND o.status='active' AND (o.role IN ('owner','admin') OR (g.revision=? AND g.staff_role IN (?,'administrator')))` ).bind(a.by,a.version,a.scopeRevision??'',right).first()) fail('APPROVAL_REVOKED','The recorded approver no longer has authority. Review with a current approver.')
}
export function exactRevision(order:Order,p:any) { if(p.revision!==order.revision) fail('CHANGED','The order changed. Review its current exact revision.') }
export async function shipmentCommand(env:Bindings,actor:Actor,type:string,p:any,preparation?:OrderWriteContext) {
 let order=await readOrder(env.DB,text(p.orderId,'Order'))
 if(order.shipping?.service.kind==='delivery'&&(order.localDelivery||type==='shipment.prepare'||!order.shipment||order.shipment.status==='draft')) fail('LOCAL_DELIVERY','Use the local delivery queue to fulfil this order.')
 await assertRiskClear(env,order.id)
 const before=order
 order=await observeShipment(env,actor,order)
 if(order.shipment?.status==='partial') fail('PART_ALREADY_SHIPPED',`Pier already shipped part of this order (${order.shipment.reference}). Finish the remaining lines in Pier, then refresh Stall.`)
 if(order.shipment?.status==='shipped'&&(type==='shipment.prepare'||before.shipment?.status!=='shipped')) fail('ALREADY_SHIPPED',`Pier already shipped this order (${order.shipment.reference}). Refresh Stall to see its shipment; do not ship it again.`)
 if(type==='shipment.prepare') {
  exactRevision(order,p)
  if(order.status!=='reserved'||!order.payment||!order.reservation) fail('SHIPMENT','Only paid orders with fully reserved stock can be shipped.')
  if(order.shipment&&order.shipment.status!=='draft') fail('SHIPMENT','This order already has an approved shipment.')
  return saveOrder(env,{...order,shipment:{id:order.shipment?.id??crypto.randomUUID(),reference:text(p.reference,'Shipment reference'),status:'draft',preparedBy:actorLabel(actor)}},'shipment.prepared',actor,'stripe',preparation)
 }
 requirePerson(actor)
 if(order.shipment?.status==='shipped') return order
 if(!order.shipment) fail('SHIPMENT','Prepare and review the shipment first.')
 if(order.shipment.status==='draft') {
  exactRevision(order,p)
  order=await saveOrder(env,{...order,shipment:{...order.shipment,status:'pending',approval:approval(actor,order.revision)}},'shipment.approved',actor)
 } else {
  if(p.revision!==order.revision&&p.revision!==order.shipment.approval?.revision) fail('CHANGED','Review the current shipment before resuming.')
  if(p.revision===order.revision&&(order.shipment.approval?.by!==actor.id||order.shipment.approval?.version!==actor.version)) order=await saveOrder(env,{...order,shipment:{...order.shipment,approval:approval(actor,order.revision)}},'shipment.reapproved',actor)
 }
 return finishShipment(env,actor,order)
}
export async function finishShipment(env:Bindings,actor:Actor,order:Order) {
 if(order.shipment?.status!=='pending') return order
 await liveApproval(env,actor,order.shipment.approval)
 const observed=await observeShipment(env,actor,order)
 if(observed.shipment?.status==='shipped') return observed
 if(observed.shipment?.status==='partial') fail('PART_ALREADY_SHIPPED',`Pier already shipped part of this order (${observed.shipment.reference}). Finish the remaining lines in Pier, then refresh Stall.`)
 await assertRiskClear(env,order.id)
 const result=await dispatchOrder(env,order)
 validateShipment(order,result)
 return saveOrder(env,{...order,status:'shipped',shipment:{...order.shipment,status:'shipped',pierShipmentId:result.id}},'shipment.shipped',actor)
}
export function validateShipment(order:Order,result:any,reference=order.shipment?.reference) {
 if(order.promotion?.lineDiscounts?.some(l=>l.discountCents>0)) {
  const reserved=order.reservation?.lines??[]
  if(typeof result?.id!=='string'||result.orderId!==order.reservation?.id||result.reference!==reference||!Array.isArray(result.lines)||result.lines.length!==reserved.length||!reserved.every(original=>{const matches=result.lines.filter((x:any)=>x.orderLineId===original.id&&x.itemId===original.itemId);return matches.length===1&&decimal(matches[0].quantity)===decimal(original.quantity)}))fail('PIER_RESPONSE','Pier shipment does not match the approved discounted order. Reconcile this shipment.',502)
  return
 }
 if(typeof result?.id!=='string'||result.orderId!==order.reservation?.id||result.reference!==reference||!Array.isArray(result.lines)||result.lines.length!==order.lines.length||!order.lines.every(l=>{
  const matches=result.lines.filter((x:any)=>x.itemId===l.itemId)
  return matches.length===1&&decimal(matches[0].quantity)===BigInt(l.quantity)*1000000n
 })) fail('PIER_RESPONSE','Pier shipment does not match the approved order. Reconcile this shipment.',502)
}

const deliveryEvents = {
 'delivery.start':'out_for_delivery',
 'delivery.fail':'failed_attempt',
 'delivery.deliver':'delivered',
} as const

function recordedDelivery(order:Order,kind:DeliveryEvent['kind'],revision:unknown) {
 return order.localDelivery?.events.some(event=>event.kind===kind&&event.revision===revision)
}

export async function deliveryCommand(env:Bindings,actor:Actor,type:keyof typeof deliveryEvents,p:any) {
 requirePerson(actor)
 authorize(actor,'fulfillment')
 let order=await readOrder(env.DB,text(p.orderId,'Order'))
 if(order.shipping?.service.kind!=='delivery') fail('LOCAL_DELIVERY','This order does not use local delivery.')
 const kind=deliveryEvents[type], delivery=order.localDelivery
 const reason=kind==='failed_attempt'?text(p.reason,'Reason for the failed attempt',500):undefined

 // A response can arrive after a later step. A replay of a recorded revision
 // returns the current order and cannot start or fail another attempt.
 if(recordedDelivery(order,kind,p.revision)) return order
 if(kind==='out_for_delivery'&&delivery?.status==='dispatch_pending') {
  if(p.revision!==delivery.approval.revision) exactRevision(order,p)
  if(p.revision===order.revision&&(delivery.approval.by!==actor.id||delivery.approval.version!==actor.version||delivery.approval.scopeRevision!==actor.scopeRevision)) {
   await assertRiskClear(env,order.id)
   order=await saveOrder(env,{...order,localDelivery:{...delivery,approval:approval(actor,order.revision)}},'delivery.dispatch-reapproved',actor)
  }
  return finishLocalDelivery(env,actor,order)
 }
 exactRevision(order,p)
 if(kind==='out_for_delivery') {
  if(delivery?.status==='ready_for_retry') {
   await assertRiskClear(env,order.id)
   return recordDelivery(env,actor,order,delivery,{kind,at:new Date().toISOString(),by:actor.id,revision:order.revision},'out_for_delivery')
  }
  if(delivery) fail('DELIVERY_STATE','Only a delivery that is ready can go out.')
  if(order.status!=='reserved'||!order.payment||!order.reservation||!order.shippingDetails?.address.line1||order.refunds.some(refund=>['pending','succeeded'].includes(refund.status))) {
   fail('DELIVERY_STATE','Local delivery requires a paid order, reserved stock and a delivery address.')
  }
  await assertRiskClear(env,order.id)
  order=await observeShipment(env,actor,order)
  if(order.shipment&&order.shipment.status!=='draft') fail('DELIVERY_STATE','A Pier shipment already exists. Review it in the order history.')
  try {
   order=await saveOrder(env,{...order,shipment:undefined,localDelivery:{status:'dispatch_pending',approval:approval(actor,order.revision),events:[]}},'delivery.dispatch-approved',actor)
  } catch(error) {
   await live(env,actor)
   const current=await readOrder(env.DB,order.id)
   if(recordedDelivery(current,kind,p.revision)||current.localDelivery?.approval.revision===p.revision) return current
   throw error
  }
  return finishLocalDelivery(env,actor,order)
 }
 if(delivery?.status!=='out_for_delivery') fail('DELIVERY_STATE','Only an order out for delivery can be marked failed or delivered.')
 return recordDelivery(env,actor,order,delivery,{kind,at:new Date().toISOString(),by:actor.id,revision:order.revision,...(reason?{reason}:{})},kind==='delivered'?'delivered':'ready_for_retry')
}

async function recordDelivery(env:Bindings,actor:Actor,order:Order,delivery:LocalDelivery,event:DeliveryEvent,status:LocalDelivery['status']) {
 try {
  return await saveOrder(env,{...order,status:status==='delivered'?'shipped':order.status,
   localDelivery:{...delivery,status,events:[...delivery.events,event]}},'delivery.'+event.kind,actor)
 } catch(error) {
  await live(env,actor)
  const current=await readOrder(env.DB,order.id)
  if(recordedDelivery(current,event.kind,event.revision)) return current
  throw error
 }
}

export async function finishLocalDelivery(env:Bindings,actor:Actor,order:Order) {
 const delivery=order.localDelivery
 if(delivery?.status!=='dispatch_pending') return order
 await liveApproval(env,actor,delivery.approval)
 assertOriginalPier(env,order)
 const dispatch={id:'local-'+order.id,reference:'Local delivery '+order.id}
 const snapshot=await pierState(env)
 if(!Array.isArray(snapshot.orders)||!Array.isArray(snapshot.shipments)) fail('PIER_RESPONSE','Pier did not return orders and stock dispatches.',502)
 const native=snapshot.orders.find((entry:any)=>entry.id===order.reservation?.id)
 if(!native) fail('PIER_ORDER_MISSING','Restore the original Pier reservation before reconciling this delivery.')
 if(native.customerId!==undefined&&native.customerId!==order.pierCustomerId) fail('PIER_RESPONSE','Pier returned a different customer for this order.',502)
 const existing=snapshot.shipments.filter((shipment:any)=>shipment.orderId===native.id)
 if(existing.length>1||existing.some((shipment:any)=>shipment.reference!==dispatch.reference)) fail('DELIVERY_STATE','Pier already has a different dispatch. Review it in Pier before starting this delivery.')
 let result=existing[0]
 if(!result) {
  await assertRiskClear(env,order.id)
  try {
   result=await dispatchOrder(env,order,dispatch,async()=>{
    const current=await readOrder(env.DB,order.id)
    if(current.localDelivery?.status!=='dispatch_pending'||current.localDelivery.approval.revision!==delivery.approval.revision) {
     fail('CHANGED','The delivery approval changed. Review the current order.')
    }
    await liveApproval(env,actor,delivery.approval)
    await assertRiskClear(env,order.id)
   })
  } catch(error) {
   await live(env,actor)
   const current=await readOrder(env.DB,order.id)
   if(recordedDelivery(current,'out_for_delivery',delivery.approval.revision)) return current
   throw error
  }
 }
 validateShipment(order,result,dispatch.reference)
 if(!order.reservation?.lines.every(line=>result.lines.some((shipped:any)=>shipped.orderLineId===line.id&&shipped.itemId===line.itemId&&decimal(shipped.quantity)===decimal(line.quantity)))) {
  fail('PIER_RESPONSE','Pier dispatch lines do not match the original local delivery reservation.',502)
 }
 if(existing.length) await observePierWork(env.DB,'stall-ship-'+dispatch.id,result.id)
 return recordDelivery(env,actor,order,{...delivery,pierShipmentId:result.id},
  {kind:'out_for_delivery',at:new Date().toISOString(),by:delivery.approval.by,revision:delivery.approval.revision},'out_for_delivery')
}
