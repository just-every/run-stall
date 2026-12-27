import { money } from './market'
import { includedTaxLine } from './included-tax'
import { orderSums } from './order-sums'
import { transferInstructions } from './bank-transfer'
import { analyticsTestSession } from './analytics/test-mode'
import { ensureSaleTax } from './tax/transactions'
import { cancellationAccepted,riskEnabled,inspectRisk } from './risk'
import type { Bindings } from '../auth.server'
import { digest,live } from './access'
import { assertOriginalPier,fullyReserved,pierState,reserveOrder } from './pier'
import { stripe,checkoutSession,deliveryAddress,expireCheckout,signedEvent,validateSession } from './stripe'
import { originalCheckout } from './stripe-recovery'
import { closeCheckout,settleHold } from './checkout-end'
import { paidWithoutStock } from './stock-holds'
import { noteAddressChange } from './address-decision'
import { addressUndecided } from './address-change'
import { refundValue } from './refund-values'
import { readOrder,saveOrder } from './store'
import { startPaymentCheck,completePaymentCheck } from './operations'
import { observeShipment } from './shipment-sync'
import { observedStripeWork } from './integration-work'
import { lineDetail,sendConfirmation,tellOwner } from './order-mail'
import { pickupSummary } from './pickup'
import { orderNumber } from './source-orders'
import { customerCommit } from './customers/account'
import { canceledOrder,fail,physicalLines,Problem,shortageDraft,type Actor,type Order,type Refund } from './model'
export const paidCheckoutResult=(order:Order)=>({orderId:order.id,url:'/order?checkout=success&orderId='+encodeURIComponent(order.id),status:order.status})
const addressFields=(address:any):NonNullable<Order['taxBillingAddress']>=>({
 line1:address.line1??'',line2:address.line2??'',city:address.city??'',
 state:address.state??'',postal_code:address.postal_code??'',country:address.country??''
})
export async function paidSession(env:Bindings,order:Order,id:string,actor?:Actor) {
 if(actor) await live(env,actor)
 return recordPayment(env,order,await checkoutSession(env,id),actor)
}
async function recordPayment(env:Bindings,order:Order,session:any,actor?:Actor) {
 validateSession(order,session,true)
 await observedStripeWork(env.DB,`stall-checkout-${order.id}`,session.id)
 const first=!order.payment
 if(!order.payment) {
  // Store only the delivery fields the shop needs. Stripe holds the card and full payment record.
  const digitalOnly=order.shipping?.service.kind==='digital'
  const details=digitalOnly?undefined:session.collected_information?.shipping_details,known=deliveryAddress(order)
  const taxBillingAddress=digitalOnly&&order.tax?session.customer_details?.address:undefined
  const shippingDetails=known?{name:known.name,address:addressFields(known)}:details?.name&&details?.address?{name:String(details.name),address:addressFields(details.address)}:undefined
  try {
   order=await saveOrder(env,{...order,...(session.livemode===false?{analyticsExcluded:'test' as const}:{}),...(shippingDetails?{shippingDetails}:{}),...(taxBillingAddress?{taxBillingAddress:addressFields(taxBillingAddress)}:{}),payment:{sessionId:session.id,intentId:session.payment_intent,paidAt:new Date().toISOString()},status:'paid'},'payment.confirmed',actor,'stripe',{before:session.livemode===false?analyticsTestSession(env.DB,order):[]})
  } catch(error) {
   // Stripe's message and the minute's run can confirm one payment in the same moment. The first to save it does the rest.
   const latest=await readOrder(env.DB,order.id)
   if(latest.revision===order.revision||latest.payment?.sessionId!==session.id) throw error
   return latest
  }
 }
 try {
  await refreshRisk(env,order)
  order=await sendConfirmation(env,order)
  return await reservePaid(env,order,actor)
 } catch(error) {
  // The other one may also have set the goods aside first.
  if(error instanceof Problem) throw error
  const latest=await readOrder(env.DB,order.id)
  if(latest.revision===order.revision||!latest.reservation) throw error
  return latest
 } finally { if(first) await tellOwner(env,order.id) }
}
export async function reservePaid(env:Bindings,order:Order,actor?:Actor):Promise<Order> {
 // A canceled order takes no stock, whether or not its refund is approved yet.
 if(order.refunds.some(r=>(r.kind==='address_change'||r.kind==='cancellation')&&['pending','succeeded'].includes(r.status)||r.kind==='cancellation'&&r.returnCaseId))return order
 order=await ensureSaleTax(env,order)
 if(!order.payment) fail('PAYMENT','The order has no verified payment.')
 const physical=physicalLines(order.lines)
 if(!physical.length||order.substitution?.status==='accepted'||order.shipment?.status==='shipped'||order.pickup) return order
 order=await noteAddressChange(env,order,actor)
 assertOriginalPier(env,order)
 if(actor) await live(env,actor)
 order=await observeShipment(env,actor,order)
 if(order.shipment?.status==='shipped'||order.shipment?.status==='partial'||order.shipment?.dispatches?.length) return order
 // A cancellation accepted while the order still waited, for its sales tax for example, needs no stock held. One that Pier reserved has given it back.
 if(await cancellationAccepted(env.DB,order.id))return order
 let result:any
 if(order.reservation) {
  const state=await pierState(env)
  if(!Array.isArray(state.orders)) fail('PIER_RESPONSE','Pier orders are missing.',502)
  result=state.orders.find((x:any)=>x.id===order.reservation!.id)
 } else {
  result=await reserveOrder(env,order)
 }
 if(typeof result?.id!=='string'||typeof result?.reference!=='string'||!Array.isArray(result?.lines)) fail('PIER_RESPONSE','Pier returned an incomplete reservation. Reconcile this order.',502)
 const full=fullyReserved(result,physical,!!order.promotion?.lineDiscounts?.some(l=>l.discountCents>0))
 const reservation={id:result.id,reference:result.reference,lines:result.lines},status=full?'reserved' as const:'shortfall' as const
 if(order.status===status&&JSON.stringify(order.reservation)===JSON.stringify(reservation)) return order
 return saveOrder(env,{...order,reservation,status,refunds:full?order.refunds.filter(refund=>!shortageDraft(refund)):withShortageDraft(order)},full?'stock.reserved':'stock.shortfall',actor)
}
/** A buyer paid for goods that someone else got first. The whole refund is ready for a person to approve; nothing is paid back by itself. */
function withShortageDraft(order:Order):Refund[] {
 if(!order.hold||!order.payment?.intentId||order.refunds.length||order.substitution||order.tax&&!order.tax.transactionId) return order.refunds
 return [{id:crypto.randomUUID(),...refundValue(order,{kind:'cancellation'}),reason:'Sold out before this order was paid.',status:'draft',preparedBy:'stall'}]
}
/** The minute's run: Pier may have been silent when these orders were paid. */
export async function reserveWaiting(env:Bindings) {
 for(const id of await paidWithoutStock(env.DB)) {
  const waiting=await readOrder(env.DB,id)
  try {
   const order=await reservePaid(env,waiting)
   // The owner was told that the stock was not set aside yet. A shortage is news.
   if(order.status==='shortfall') await tellOwner(env,id,'stall-short-order')
  } catch(error) {
   if(!(error instanceof Problem)) {
    // A payment message or a person may have saved this order first. The next run looks again.
    if((await readOrder(env.DB,id)).revision===waiting.revision) throw error
    continue
   }
   if(error.code==='PIER_UNAVAILABLE') return
  }
 }
}
export async function refreshRisk(env:Bindings,order:Order) {
 if(order.payment?.source==='staff'||!order.payment?.intentId||!await riskEnabled(env.DB)) return {observed:false}
 return inspectRisk(env,order,await stripe(env,'/payment_intents/'+encodeURIComponent(order.payment.intentId)+'?expand[]=latest_charge'))
}
export async function webhook(request:Request,env:Bindings) {
 const {event,body}=await signedEvent(request,env)
 if(['charge.updated','review.opened','review.closed','payment_intent.succeeded'].includes(event.type)&&await riskEnabled(env.DB)) {
  const object=event.data?.object,intentId=object?.object==='payment_intent'?object.id:object?.payment_intent
  if(typeof intentId!=='string') fail('RISK_PAYMENT_MISMATCH','Risk callback is missing its payment reference.',400)
  const row=await env.DB.prepare("SELECT id FROM st_orders WHERE json_extract(value_json,'$.payment.intentId')=?").bind(intentId).first<{id:string}>()
  if(!row) return {received:true,ignored:true}
  const hash=await digest(body),previous=await env.DB.prepare('SELECT * FROM st_events WHERE id=?').bind(event.id).first<any>()
  if(previous&&(previous.digest!==hash||previous.order_id!==row.id)) fail('EVENT_MISMATCH','Stripe event ID was reused with different content.',400)
  if(previous?.completed_at) return {received:true,replayed:true}
  await env.DB.prepare('INSERT OR IGNORE INTO st_events(id,digest,order_id) VALUES(?,?,?)').bind(event.id,hash,row.id).run()
  await refreshRisk(env,await readOrder(env.DB,row.id))
  await env.DB.prepare('UPDATE st_events SET completed_at=? WHERE id=? AND digest=?').bind(new Date().toISOString(),event.id,hash).run()
  return {received:true}
 }
 if(['checkout.session.expired','checkout.session.async_payment_failed'].includes(event.type)) return checkoutEnded(env,event.data?.object)
 if(!['checkout.session.completed','checkout.session.async_payment_succeeded'].includes(event.type)) return {received:true,ignored:true}
 const session=event.data?.object
 if(typeof session?.metadata?.stall_order_id!=='string'||typeof session.id!=='string') fail('PAYMENT_MISMATCH','Stripe event is missing its order reference.',400)
 const orderId=session.metadata.stall_order_id,hash=await digest(body)
 const previous=await env.DB.prepare('SELECT * FROM st_events WHERE id=?').bind(event.id).first<any>()
 if(previous&&(previous.digest!==hash||previous.order_id!==orderId)) fail('EVENT_MISMATCH','Stripe event ID was reused with different content.',400)
 if(previous?.completed_at) return {received:true,replayed:true}
 await env.DB.prepare('INSERT OR IGNORE INTO st_events(id,digest,order_id) VALUES(?,?,?)').bind(event.id,hash,orderId).run()
 let order=await readOrder(env.DB,orderId)
 validateSession(order,session)
 if(session.payment_status!=='paid') {
  if(session.status==='complete') await settleHold(env,order,session)
  return {received:true,pending:true}
 }
 order=await paidSession(env,order,session.id)
 await env.DB.prepare('UPDATE st_events SET completed_at=? WHERE id=? AND digest=?').bind(new Date().toISOString(),event.id,hash).run()
 return {received:true,status:order.status}
}
/** Stripe says a payment page ended without money. The message is only a hint: Stripe is asked about the page itself. */
async function checkoutEnded(env:Bindings,said:any) {
 const id=said?.metadata?.stall_order_id
 if(typeof id!=='string'||typeof said.id!=='string'||!await env.DB.prepare("SELECT 1 FROM st_orders WHERE id=?").bind(id).first()) return {received:true,ignored:true}
 const order=await readOrder(env.DB,id)
 if(!order.hold&&order.shipping?.service.kind!=='digital') return {received:true,ignored:true}
 if(order.payment||order.checkoutExpiredAt) return {received:true,status:order.status}
 // A download with a lost creation response needs an unambiguous match.
 const session=!order.checkout&&!order.hold?await originalCheckout(env,order):await checkoutSession(env,order.checkout?.id??said.id)
 if(session?.id!==said.id) fail('PAYMENT_MISMATCH','Stripe session does not match this order.',400)
 return {received:true,status:(await settleSession(env,order,session,()=>readOrder(env.DB,id))).status}
}
/** Ask Stripe how this order's Checkout Session stands: confirm a payment, or give the goods back once the page has ended.
 * A local shop's only confirmation besides Reconcile; an online shop's safety net. */
export async function confirmFromStripe(env:Bindings,order:Order,current?:()=>Promise<Order>):Promise<Order> {
 const over=!!order.hold&&Date.parse(order.hold.until)<=Date.now()
 if(order.payment||order.checkoutExpiredAt||!order.checkout&&!over) return order
 // Stripe's answer to the first request may have been lost. After the last moment to open a page, none can still appear.
 const session=order.checkout?await checkoutSession(env,order.checkout.id):await originalCheckout(env,order,undefined,true)
 if(!order.checkout&&!session) return closeCheckout(env,order)
 return settleSession(env,order,session,current)
}
async function settleSession(env:Bindings,order:Order,session:any,current?:()=>Promise<Order>) {
 const paid=session?.payment_status==='paid'
 if(paid) {
  validateSession(order,session)
  session=await checkoutSession(env,session.id)
 }
 if(current) {
  // A webhook or a consent withdrawal can change the order during either lookup.
  order=await current()
  if(order.payment||order.checkoutExpiredAt) return order
 }
 if(paid) return recordPayment(env,order,session)
 validateSession(order,session)
 return settleHold(env,order,session,current)
}
const checkoutStatus=(order:Order)=>order.payment?'paid':order.checkoutExpiredAt&&!order.bankTransfer?'closed':'awaiting_payment'

/** Only the checkout browser or verified buyer may expire the page. A cart alone can check status. */
export async function leaveCheckout(env:Bindings,orderId:string,buyer:(order:Order)=>Promise<boolean>) {
 let order=await readOrder(env.DB,orderId)
 if((order.hold||order.shipping?.service.kind==='digital')&&order.checkout&&!order.payment&&!order.checkoutExpiredAt&&!order.erasedAt&&await buyer(order)) {
  // Stripe refuses expiry once a debit has started. Check the same session, and
  // give a concurrent webhook precedence over either answer (including errors).
  const id=order.checkout.id
  const lookup=expireCheckout(env,order).catch(error=>{
   if(!(error instanceof Problem)) throw error
   return checkoutSession(env,id)
  })
  order=await confirmForBuyer(env,order,lookup)
 }
 return {status:checkoutStatus(order)}
}
/** A recorded payment survives a failed Stripe lookup or a stock or tax problem awaiting Reconcile. */
export async function confirmForBuyer(env:Bindings,order:Order,lookup?:Promise<unknown>) {
 const current=async()=>{
  const latest=await readOrder(env.DB,order.id)
  if(latest.erasedAt||latest.checkoutKey!==order.checkoutKey||latest.requestDigest!==order.requestDigest) fail('NOT_FOUND','Order not found.',404)
  return latest
 }
 try {
  if(!lookup) return await confirmFromStripe(env,order,current)
  return await settleSession(env,order,await lookup,current)
 } catch(error) {
  const latest=await current()
  if(latest.payment) return latest
  // A tax refusal itself closes an unsent checkout. Keep that reason for the buyer.
  if(!latest.checkoutExpiredAt||error instanceof Problem&&error.code==='TAX_CHANGED') throw error
  return latest
 }
}
type Visitor={customer:()=>Promise<Actor>;reads:(order:Order)=>Promise<boolean>;transferKey?:unknown}
/** The customer's return from Stripe: confirm the payment by asking Stripe. Any browser that comes back learns
 * whether it is paid; what was bought is only for a visitor who may read the order. */
export async function confirmReturn(env:Bindings,orderId:string,visitor?:Visitor) {
 let order=await readOrder(env.DB,orderId)
 let instructions:string|undefined
 const {customer,transferKey}=visitor??{}
 if(order.bankTransfer) {
  if(order.erasedAt||typeof transferKey!=='string'||transferKey.length!==36||await digest(transferKey)!==order.checkoutKey)
   fail('NOT_FOUND','Bank transfer checkout not found.',404)
  instructions=await transferInstructions(env.DB,orderId)
  if(!instructions) fail('NOT_FOUND','Bank transfer checkout not found.',404)
 } else {
  if(order.payment?.source==='staff') fail('NOT_FOUND','This is not a storefront checkout.',404)
  if(order.payment?.source==='store_credit') {
   if(!customer||order.erasedAt)fail('NOT_FOUND','Order not found.',404)
   const actor=await customer()
   if(order.customerEmail!==actor.email.toLowerCase())fail('NOT_FOUND','Order not found.',404)
   await customerCommit(env,actor)
  }
  order=await confirmForBuyer(env,order)
 }
 if(order.erasedAt)fail('NOT_FOUND','Order not found.',404)
 const status=checkoutStatus(order)
 if(visitor&&!order.bankTransfer&&order.payment?.source!=='store_credit'&&!await visitor.reads(order))return {status}
 return {status,number:orderNumber(order),...(canceledOrder(order)?{canceled:true}:order.status==='shipped'?{shipped:true}:order.status==='shortfall'?{short:true}:addressUndecided(order)?{addressOpen:true}:{}),...(order.bankTransfer?{paymentMethod:'bank_transfer',...(!order.payment&&order.checkoutExpiredAt?{closed:true}:!order.payment?{bankTransfer:{instructions,reference:orderNumber(order)}}:{})}:{}),summary:{currency:order.currency,lines:order.lines.map(line=>({name:line.name,quantity:line.quantity,unitCents:line.unitCents,detail:lineDetail(line,order.currency),...(line.digitalFile?{digital:true}:{})})),...orderSums(order),...(order.tax?{taxCents:order.tax.taxCents}:{}),...(order.includedTax?{includedTax:includedTaxLine(order.includedTax,order.totalCents,cents=>money(cents,order.currency))}:{}),totalCents:order.totalCents,...(order.payment?.source==='store_credit'?{storeCredit:{appliedCents:order.totalCents,remainingCents:order.payment.remainingCreditCents}}:{}),pickup:pickupSummary(order)}}
}
/** The scheduled check (every minute, also under rer dev): orders still awaiting
 * payment from the last day, while their Checkout Sessions can still be paid. A page
 * whose time is over and one that is still open take turns, so neither kind waits for the other. */
export async function checkAwaitingPayments(env:Bindings) {
 const attempt=await startPaymentCheck(env)
 const result:{checked:number;confirmed:number;failed:number;lastErrorCode?:string}={checked:0,confirmed:0,failed:0}
 if(!env.STRIPE_SECRET_KEY) {
  await completePaymentCheck(env,attempt,result,'not_configured')
  return result
 }
 try {
  const now=new Date().toISOString(),since=new Date(Date.now()-25*3600000).toISOString(),until="json_extract(value_json,'$.hold.until')"
  const rows=(await env.DB.prepare(`SELECT id FROM st_orders WHERE json_extract(value_json,'$.bankTransfer') IS NULL AND json_extract(value_json,'$.payment') IS NULL AND json_extract(value_json,'$.checkoutExpiredAt') IS NULL
   AND (json_extract(value_json,'$.status')='awaiting_payment' AND (json_extract(value_json,'$.createdAt')>? OR ${until}>?) OR json_extract(value_json,'$.status')='checkout_pending' AND ${until}<=? AND ${until}>?)
   ORDER BY row_number() OVER (PARTITION BY coalesce(${until}<=?,0) ORDER BY random()) LIMIT 20`).bind(since,since,now,since,now).all<{id:string}>()).results
  for(const row of rows) {
   result.checked++
   try { if((await confirmFromStripe(env,await readOrder(env.DB,row.id))).payment) result.confirmed++ }
   catch(error) {
    result.failed++
    result.lastErrorCode=error instanceof Problem&&/^[A-Z][A-Z0-9_]{0,79}$/.test(error.code)?error.code:'PAYMENT_CHECK_FAILED'
    if(!(error instanceof Problem)) throw error
   }
  }
  await completePaymentCheck(env,attempt,result,result.failed?'failed':'complete')
  return result
 } catch(error) {
  if(!result.failed) { result.failed++;result.lastErrorCode='PAYMENT_CHECK_FAILED' }
  await completePaymentCheck(env,attempt,result,'failed')
  throw error
 }
}
