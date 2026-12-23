import { adjectives,delivers,shipsTo,validPlace } from './market'
import type { Bindings } from '../auth.server'
import { audit, commit } from './access'
import { refuseUndecided } from './address-change'
import { exactRevision, finishShipment } from './fulfilment'
import { actorLabel, approval, fail, Problem, refuseUnrecorded, text, type Actor, type Approval, type Order, type Shipment } from './model'
import { decimal, fullyReserved, pierState } from './pier'
import { assertRiskClear, riskBlock } from './risk'
import { shippingBatchLimit, type BatchDetails, type BatchHistory, type BatchSelection, type BatchOrder, type BatchOutcome, type BatchReview, type ShippingBatch } from './shipping-batch-model'
import { observeShipment } from './shipment-sync'
import { readOrder } from './store'

type BatchRow={id:string;revision:string;value_json:string;approval_json:string|null}
function decodeBatch(row:BatchRow):ShippingBatch {
 const review=JSON.parse(row.value_json) as BatchSelection & { preparedBy:string }
 return {...review,id:row.id,revision:row.revision,approval:row.approval_json?JSON.parse(row.approval_json) as Approval:undefined}
}

export async function readBatch(db:D1Database,id:string):Promise<ShippingBatch> {
 const row=await db.prepare('SELECT * FROM st_shipping_batches WHERE id=?').bind(id).first<BatchRow>()
 if(!row) fail('NOT_FOUND','Packing batch not found.',404)
 return decodeBatch(row)
}

export async function batchHistory(db:D1Database,before:string|null):Promise<BatchHistory> {
 const {results}=await db.prepare(`SELECT id,json_extract(approval_json,'$.at') AS approvedAt,
    json_array_length(value_json,'$.eligible') AS orderCount
   FROM st_shipping_batches WHERE approval_json IS NOT NULL
    AND (? IS NULL OR (json_extract(approval_json,'$.at'),id)<
     (SELECT json_extract(approval_json,'$.at'),id FROM st_shipping_batches WHERE id=?))
   ORDER BY approvedAt DESC,id DESC LIMIT 21`).bind(before,before).all<BatchHistory['batches'][number]>()
 const batches=results.slice(0,20)
 return {batches,next:results.length>20?batches.at(-1)?.id:undefined}
}

function batchOutcome(orderId:string,batchId:string,shipment?:Pick<Shipment,'batchId'|'status'>):BatchOutcome {
 if(shipment?.batchId!==batchId||!['pending','shipped'].includes(shipment.status))
  return {orderId,status:'changed',reason:'This order’s shipment changed. Review it in the order desk.'}
 return {orderId,status:shipment.status==='shipped'?'shipped':'pending'}
}

export async function batchDetails(db:D1Database,id:string):Promise<BatchDetails> {
 const {approval,...batch}=await readBatch(db,id)
 if(!approval) fail('NOT_FOUND','Approved packing batch not found.',404)
 const {results}=await db.prepare(`SELECT entry.value AS orderId,
    json_extract(o.value_json,'$.shipment.batchId') AS batchId,
    json_extract(o.value_json,'$.shipment.status') AS status
   FROM json_each(?) AS entry LEFT JOIN st_orders AS o ON o.id=entry.value
   ORDER BY entry.key`).bind(JSON.stringify(batch.eligible.map(order=>order.orderId)))
  .all<{orderId:string;batchId:string;status:Shipment['status']}>()
 return {...batch,approvedBy:approval.by,approvedAt:approval.at,
  outcomes:results.map(({orderId,...shipment})=>batchOutcome(orderId,id,shipment))}
}

export async function exportedBatches(db:D1Database) {
 const {results}=await db.prepare('SELECT * FROM st_shipping_batches ORDER BY id').all<BatchRow>()
 return results.map(row=>{
  const {approval,...batch}=decodeBatch(row)
  return {...batch,approval:approval?{by:approval.by,version:approval.version,revision:approval.revision,at:approval.at}:undefined}
 })
}

function checkOrder(order:Order) {
 if(order.shipment?.status==='shipped'||order.status==='shipped') fail('ALREADY_SHIPPED','Already fulfilled.')
 if(order.shipment?.status==='partial') fail('PART_ALREADY_SHIPPED','Part of this order already shipped. Finish it in Pier.')
 if(order.shipment?.status==='pending') fail('APPROVED_SHIPMENT','Dispatch is already approved. Resume the original shipment.')
 if(order.shipping&&order.shipping.service.kind!=='ship') fail('NO_SHIPPING','This order is for pickup or local delivery.')
 if(!order.payment) fail('PAYMENT_REQUIRED','Payment has not been recorded or verified.')
 const refunded=order.refunds.filter(refund=>refund.status==='succeeded').reduce((sum,refund)=>sum+refund.amountCents,0)
 if(refunded>0&&refunded>=order.totalCents)
  fail('REFUNDED','Payment was fully refunded.')
 refuseUnrecorded(order)
 refuseUndecided(order)
 if(order.status!=='reserved'||!order.reservation) fail('STOCK_NOT_RESERVED','Stock is not fully reserved.')
 const to=order.shippingDetails, address=to?.address
 if(!to?.name.trim()||!address?.line1.trim()||!address.city.trim()||!delivers(address.country)||!validPlace(address))
  fail('SHIPPING_ADDRESS',`A complete ${adjectives(shipsTo,'or')} shipping address is required.`)
}

function checkReservation(order:Order,snapshot:Awaited<ReturnType<typeof pierState>>) {
 const reservation=order.reservation!
 const native=snapshot.orders.find((value:{id:string})=>value.id===reservation.id)
 const split=order.promotion?.lineDiscounts?.some(line=>line.discountCents>0)
 if(!fullyReserved(native,order.lines,split)||reservation.lines.length!==native.lines.length||
    !reservation.lines.every(line=>native.lines.some((current:{id:string;itemId:string;quantity:string})=>
     current.id===line.id&&current.itemId===line.itemId&&decimal(current.quantity)===decimal(line.quantity))))
  fail('STOCK_NOT_RESERVED','Pier no longer shows the original fully reserved stock.')
}

export async function reviewBatch(env:Bindings,actor:Actor,selection:unknown):Promise<BatchReview> {
 if(!Array.isArray(selection)||!selection.length||selection.length>shippingBatchLimit)
  fail('INPUT',`Select between 1 and ${shippingBatchLimit} orders for packing.`,400)
 const selected=selection.map((entry:Partial<BatchOrder>|null)=>{
  const orderId=text(entry?.orderId,'Order')
  const reference=entry?.reference===undefined||entry.reference===''?'':text(entry.reference,'Tracking reference')
  return {orderId,reference}
 })
 if(new Set(selected.map(entry=>entry.orderId)).size!==selected.length) fail('INPUT','Select each order once.',400)
 const result:BatchSelection={eligible:[],skipped:[]}
 let snapshot:Awaited<ReturnType<typeof pierState>>
 for(const entry of selected) {
  try {
   let order=await readOrder(env.DB,entry.orderId)
   checkOrder(order)
   await assertRiskClear(env,order.id)
   snapshot??=await pierState(env)
   order=await observeShipment(env,actor,order,snapshot)
   checkOrder(order)
   checkReservation(order,snapshot)
   result.eligible.push({...entry,reference:entry.reference||order.shipment?.reference||'',revision:order.revision})
  } catch(error) {
   if(!(error instanceof Problem)||error.status>=500) throw error
   result.skipped.push({orderId:entry.orderId,code:error.code,reason:error.message})
  }
 }
 if(!result.eligible.length||result.eligible.some(entry=>!entry.reference)) return result
 const id=crypto.randomUUID(),revision=crypto.randomUUID()
 await commit(env.DB,actor,[
  env.DB.prepare('INSERT INTO st_shipping_batches (id,revision,value_json) VALUES (?,?,?)').bind(id,revision,JSON.stringify({...result,preparedBy:actorLabel(actor)})),
 ])
 return {...result,id,revision}
}

async function recordApproval(env:Bindings,actor:Actor,batch:ShippingBatch) {
 const granted=approval(actor,batch.revision),snapshot=await pierState(env)
 const entries=[]
 for(const entry of batch.eligible) {
  const order=await readOrder(env.DB,entry.orderId)
  exactRevision(order,entry)
  checkOrder(order)
  await assertRiskClear(env,order.id)
  const observed=await observeShipment(env,actor,order,snapshot)
  exactRevision(observed,entry)
  checkReservation(observed,snapshot)
  // The number typed with a prepared parcel goes along, as long as it is still that parcel.
  const draft=observed.shipment?.status==='draft'&&observed.shipment.reference===entry.reference?observed.shipment:undefined
  const shipment:Shipment={id:crypto.randomUUID(),batchId:batch.id,reference:entry.reference,status:'pending',
   preparedBy:batch.preparedBy,approval:{...granted,revision:entry.revision},...(draft?.tracking?{tracking:draft.tracking}:{})}
  entries.push({...entry,shipment,nextRevision:crypto.randomUUID(),auditId:crypto.randomUUID()})
 }
 const db=env.DB
 // Fence every reviewed revision and risk decision in the same transaction as
 // the approval. No Pier write starts unless the entire reviewed set commits.
 await commit(db,actor,[
  db.prepare('UPDATE st_shipping_batches SET approval_json=? WHERE id=? AND revision=? AND approval_json IS NULL')
   .bind(JSON.stringify(granted),batch.id,batch.revision),
  db.prepare('INSERT INTO st_guard(value) VALUES(changes())'),
  db.prepare(`UPDATE st_orders
   SET revision=json_extract(entry.value,'$.nextRevision'),
       value_json=json_set(st_orders.value_json,'$.revision',json_extract(entry.value,'$.nextRevision'),
          '$.shipment',json_extract(entry.value,'$.shipment'))
   FROM json_each(?) AS entry
   WHERE st_orders.id=json_extract(entry.value,'$.orderId') AND st_orders.revision=json_extract(entry.value,'$.revision')
     AND NOT ${riskBlock()}`).bind(JSON.stringify(entries)),
  db.prepare('INSERT INTO st_guard(value) VALUES(changes()=?)').bind(entries.length),
  db.prepare(`INSERT INTO st_audit(id,subject,actor,action,at)
   SELECT json_extract(value,'$.auditId'),json_extract(value,'$.orderId'),?,'shipment.approved',? FROM json_each(?)`)
   .bind(actor.id,granted.at,JSON.stringify(entries)),
  audit(db,actor,batch.id,'shipment.batch.approved'),
 ])
}

export async function approveBatch(env:Bindings,actor:Actor,id:string,revision:string) {
 const batch=await readBatch(env.DB,id)
 if(revision!==batch.revision) fail('CHANGED','The packing batch changed. Review it before approving.')
 if(!batch.approval) {
  try { await recordApproval(env,actor,batch) }
  catch(error) {
   // A concurrent approval of this exact batch can win the transaction.
   if(!(await readBatch(env.DB,id)).approval) throw error
  }
 }
 const outcomes:BatchOutcome[]=[]
 for(const entry of batch.eligible) {
  try {
   const order=await readOrder(env.DB,entry.orderId)
   const current=batchOutcome(entry.orderId,batch.id,order.shipment)
   if(current.status!=='pending') { outcomes.push(current); continue }
   const result=await finishShipment(env,actor,order)
   outcomes.push(batchOutcome(entry.orderId,batch.id,result.shipment))
  } catch(error) {
   outcomes.push({orderId:entry.orderId,status:'pending',
    reason:error instanceof Problem?error.message:'The shipment changed during dispatch. Retry this packing batch to check its status.'})
  }
 }
 return {outcomes}
}
