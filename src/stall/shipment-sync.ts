import type { Bindings } from '../auth.server'
import { fail, physicalLines, Problem, sentByAgent, shortageDraft, type Actor, type Order, type PierDispatch, type Shipment } from './model'
import { assertOriginalPier, decimal, matchesShipment, pierState, SCALE } from './pier'
import { readOrder, saveOrder } from './store'
import { observePierWork } from './pier-work'
import { sendTrackingNotices } from './order-mail'
import { newsSince } from './order-notices'
import { mailsForAgents } from './customer-mail-rule'
import { tellableTracking, trackingCode, trackingUrl, typedTracking } from './parcel-tracking'

const plain = (value:unknown):string|undefined => typeof value==='string'&&value.length<=500?value:undefined
function dispatchRecord(value:any,parcel?:PierDispatch['parcel']):PierDispatch {
 const observed:PierDispatch['tracking']=Array.isArray(value.tracking)?value.tracking.map((t:any)=>{
  const code=trackingCode(t?.trackingCode),url=trackingUrl(t?.trackingUrl)
  return {
   ...(Number.isSafeInteger(t?.carton)?{carton:t.carton}:{}),
   ...(code?{trackingCode:code}:{}),
   ...(url?{trackingUrl:url}:{}),
  }
 }):[]
 return {id:value.id,reference:value.reference,
  ...(typeof value.createdAt==='string'&&Number.isFinite(Date.parse(value.createdAt))?{shippedAt:value.createdAt}:{}),
  ...(plain(value.deliveryStatus)?{deliveryStatus:plain(value.deliveryStatus)}:{}),
  tracking:tellableTracking(observed,value.reference,parcel?.tracking),
  lines:value.lines.map(({orderLineId,itemId,quantity}:any)=>({orderLineId,itemId,quantity})),
  ...(value.recordedBy==='agent'?{recordedBy:'agent' as const}:{}),
  ...(parcel?{parcel}:{})}
}

/** Read actual dispatches, including warehouse work performed entirely in Pier.
 * Aggregate every dispatch by the original order line before calling it shipped. */
export async function observeShipment(env:Bindings,actor:Actor|undefined,order:Order,snapshot?:any):Promise<Order> {
 if(!order.payment||!order.reservation||order.pickup) return order
 assertOriginalPier(env,order)
 const state=snapshot??await pierState(env)
 if(!Array.isArray(state.orders)||!Array.isArray(state.shipments)) fail('PIER_RESPONSE','Pier did not return orders and shipments. Shipping has not been refreshed.',502)
 const native=state.orders.find((o:any)=>o.id===order.reservation!.id)
 if(!native||!Array.isArray(native.lines)) fail('PIER_ORDER_MISSING','This order is missing from Pier, possibly after a restore. Restore its original order history before shipping again.')
 if(native.customerId!==undefined&&native.customerId!==order.pierCustomerId) fail('PIER_RESPONSE','Pier returned a different customer for this order.',502)
 const dispatched=state.shipments.filter((s:any)=>s.orderId===native.id).sort((a:any,b:any)=>String(a.id).localeCompare(String(b.id)))
 const previous=order.shipment
 const delegated=previous?.approval?.by.startsWith('agent:')
 const commandId=previous?.status==='pending'?`stall-ship-${previous.id}`:undefined
 const work=commandId&&(delegated||dispatched.length)
  ?await env.DB.prepare('SELECT provider_id AS providerId FROM st_pier_work WHERE id=? AND order_id=? AND attempts>0')
   .bind(commandId,order.id).first<{providerId:string|null}>()
  :null
 if(!dispatched.length) {
  if(delegated&&(work?.providerId||state.shipments.some((s:any)=>s.reference===previous?.reference)))
   fail('PIER_RESPONSE','Reconcile the original delegated dispatch in Pier before resuming.',502)
  if(order.shipment?.dispatches?.length||order.shipment?.status==='shipped') fail('PIER_SHIPMENT_MISSING','Pier no longer has this order’s recorded shipment, possibly after a restore. Restore its dispatch history before shipping again.')
  return order
 }
 const physical=physicalLines(order.lines)
 const totals=new Map<string,bigint>(),ids=new Set<string>()
 for(const shipment of dispatched) {
  if(typeof shipment.id!=='string'||ids.has(shipment.id)||typeof shipment.reference!=='string'||!Array.isArray(shipment.lines)||!shipment.lines.length) fail('PIER_RESPONSE','Pier returned an incomplete or duplicate shipment. Review this order in Pier.',502)
  ids.add(shipment.id)
  for(const line of shipment.lines) {
   const original=order.reservation.lines.find((l:any)=>l.id===line.orderLineId&&l.itemId===line.itemId)
   if(!original||!physical.some(l=>l.itemId===line.itemId)) fail('PIER_RESPONSE','Pier shipment lines do not match this order. Review its dispatch history.',502)
   const quantity=decimal(line.quantity)
   if(quantity<=0n) fail('PIER_RESPONSE','Pier returned an empty shipment line.',502)
   const shipped=(totals.get(original.id)??0n)+quantity
   if(shipped>decimal(original.quantity)) fail('PIER_RESPONSE','Pier reports more shipped units than the original reservation. Review its dispatch history.',502)
   totals.set(original.id,shipped)
  }
 }
 if((order.shipment?.pierShipmentId&&!ids.has(order.shipment.pierShipmentId))||order.shipment?.dispatches?.some(s=>!ids.has(s.id))) fail('PIER_SHIPMENT_MISSING','Pier is missing a previously recorded dispatch, possibly after a restore. Restore its dispatch history before shipping again.')
 const fulfilledSkus=physical.filter(line=>{
  const matches=order.reservation!.lines.filter((l:any)=>l.itemId===line.itemId)
  if((order.promotion?.lineDiscounts?.some(l=>l.discountCents>0)?matches.length<1||matches.length>2:matches.length!==1)) fail('PIER_RESPONSE','Pier order lines do not match this order.',502)
  const quantity=matches.reduce((n:bigint,l:any)=>n+(totals.get(l.id)??0n),0n),wanted=BigInt(line.quantity)*SCALE
  if(quantity>wanted) fail('PIER_RESPONSE','Pier reports more shipped units than this order purchased. Review its dispatch history.',502)
  return quantity===wanted
 }).map(line=>line.sku)
 const complete=fulfilledSkus.length===physical.length
 const parcels=new Map(previous?.dispatches?.filter(d=>d.parcel).map(d=>[d.id,d.parcel]))
 let confirmedId:string|undefined
 if(previous?.approval) {
  // After a lost reply the exact reference and lines can recover an attempt.
  // Once Pier supplies an ID, it must match on every delegated refresh too.
  const receiptId=commandId?work?.providerId:previous.pierShipmentId
  // An agent's parcel is matched again on every refresh. Its typed number is kept only with the parcel by then.
  const tracking=previous.tracking??(receiptId?parcels.get(receiptId)?.tracking:undefined)
  const parcel={id:previous.id,preparedBy:previous.preparedBy,approval:previous.approval,...(previous.batchId?{batchId:previous.batchId}:{}),...(tracking?{tracking}:{})}
  const canMatch=commandId
   ?work||(!delegated&&!previous.lines&&complete&&dispatched.length===1)
   :receiptId&&(delegated||!parcels.has(receiptId))
  const matches=canMatch?dispatched.filter((s:any)=>(!receiptId||s.id===receiptId)&&matchesShipment(order,s)):[]
  // Never adopt a different warehouse shipment and its mail authority in
  // place of a delegation for one whole parcel.
  if(delegated&&(dispatched.length!==1||matches.length!==1))
   fail('PIER_RESPONSE','Reconcile the original delegated parcel and its exact lines in Pier.',502)
  if(matches.length===1) {
   const id:string=matches[0].id
   if(commandId) {
    await observePierWork(env.DB,commandId,id)
    confirmedId=id
   }
   parcels.set(id,parcel)
  }
 }
 const previousDispatches=new Map(previous?.dispatches?.map(dispatch=>[dispatch.id,dispatch]))
 const observed:PierDispatch[]=dispatched.map((value:any)=>dispatchRecord(value,parcels.get(value.id)))
 const agentMail=observed.some(sentByAgent)&&await mailsForAgents(env.DB)
 const records=observed.map(dispatch=>{
  const saved=previousDispatches.get(dispatch.id)
  // Record the decision with the receipt, before tracking can arrive on a
  // later refresh (including one handled by an older Worker). The owner's one
  // yes lets an agent's parcel be told like any other.
  if(sentByAgent(dispatch)&&!agentMail&&(!saved?.trackingNotice||saved.trackingNotice.status==='queued'))
   dispatch.trackingNotice={status:'suppressed',at:new Date().toISOString()}
  else if(saved?.trackingNotice) dispatch.trackingNotice=saved.trackingNotice
  else if(!order.trackingMailRestored&&!order.erasedAt&&order.customerEmail&&dispatch.tracking.some(t=>t.trackingCode||t.trackingUrl)
   &&!saved?.tracking.some(t=>trackingCode(t.trackingCode)||trackingUrl(t.trackingUrl))
   // A parcel recorded before its typed number was read may have arrived long ago.
   &&!(saved&&dispatch.tracking.length===1&&dispatch.tracking[0].trackingCode===typedTracking(dispatch.reference))) {
   dispatch.trackingNotice={status:'queued',at:new Date().toISOString()}
  }
  return dispatch
 })
 const latest=records.find(d=>d.id===(confirmedId??previous?.pierShipmentId))??records.find(d=>d.parcel)??records[0]
 const active=!complete&&!confirmedId&&(previous?.status==='draft'||previous?.status==='pending')
 const shipment:Shipment=active?{...previous,dispatches:records,fulfilledSkus}:{
  id:latest.parcel?.id??latest.id,reference:records.map(s=>s.reference).join(' · '),status:complete?'shipped':'partial',
  preparedBy:latest.parcel?.preparedBy??'pier',...(latest.parcel?{approval:latest.parcel.approval,...(latest.parcel.batchId?{batchId:latest.parcel.batchId}:{})}:{}),pierShipmentId:latest.id,dispatches:records,fulfilledSkus,
 }
 const status=complete?'shipped' as const:order.status==='shipped'?'reserved' as const:order.status
 if(JSON.stringify(shipment)!==JSON.stringify(previous)||status!==order.status) {
  // Goods that left were found after all, so the refund Stall drafted for a sold-out order goes.
  order=await saveOrder(env,{...order,status,shipment,refunds:order.refunds.filter(refund=>!shortageDraft(refund))},confirmedId?'shipment.shipped':'shipment.observed',actor,'pier')
 }
 return sendTrackingNotices(env,order,actor)
}

/** One shared read for the desk. A damaged/restored order must not prevent
 * another order's actual shipment from becoming visible. */
export async function refreshShipments(env:Bindings,actor:Actor|undefined,history:Order[],needsRefresh=(order:Order)=>!!order.payment&&!!order.reservation) {
 const shipmentSync:{checkedAt?:string;error?:string}={}
 const eligible=(order:Order)=>!order.pickup&&needsRefresh(order)
 if(!history.some(eligible)) return {orders:history,shipmentSync}
 let snapshot:any
 try { snapshot=await pierState(env) }
 catch(error) {
  if(!(error instanceof Problem)) throw error
  return {orders:history,shipmentSync:{error:error.message}}
 }
 const updated:Order[]=[],errors=new Set<string>()
 for(const order of history) {
  if(!eligible(order)) { updated.push(order);continue }
  try { updated.push(await observeShipment(env,actor,order,snapshot)) }
  catch(error) {
   if(!(error instanceof Problem)) {
    if(actor) throw error
    // A simultaneous refresh or order update may have won the revision check.
    const current=await readOrder(env.DB,order.id)
    if(current.revision===order.revision) throw error
    updated.push(current)
    continue
   }
   errors.add(`${order.reservation?.reference??'Order'}: ${error.message}`)
   updated.push(order)
  }
 }
 if(errors.size) shipmentSync.error=[...errors].join(' ')
 else shipmentSync.checkedAt=new Date().toISOString()
 return {orders:updated,shipmentSync}
}

/** The minute's check for a shop whose desk nobody has open: paid orders still waiting for a parcel, and parcels whose
 * tracking email is still queued. Pier is read only while there is one. */
export async function refreshWaitingShipments(env:Bindings) {
 // Every waiting order, not the oldest ones only: a few that never ship would keep the later parcels from being seen.
 const rows=(await env.DB.prepare(`SELECT value_json,revision FROM st_orders WHERE json_extract(value_json,'$.reservation') IS NOT NULL AND json_extract(value_json,'$.pickup') IS NULL
  AND (json_extract(value_json,'$.status')='reserved' OR json_extract(value_json,'$.trackingMailRestored') IS NULL AND json_extract(value_json,'$.erasedAt') IS NULL
   AND EXISTS(SELECT 1 FROM json_each(value_json,'$.shipment.dispatches') WHERE json_extract(value,'$.trackingNotice.status')='queued' AND json_extract(value,'$.trackingNotice.at')>=?)) ORDER BY json_extract(value_json,'$.createdAt')`).bind(newsSince()).all<{value_json:string;revision:string}>()).results
 const waiting:Order[]=rows.map(row=>({...JSON.parse(row.value_json),revision:row.revision}))
 if(waiting.length) await refreshShipments(env,undefined,waiting)
}
