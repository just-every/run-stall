import { money,postalName } from './market'
import { includedTaxLine } from './included-tax'
import { orderSums } from './order-sums'
import { transferInstructions } from './bank-transfer'
import { analyticsTestSession } from './analytics/test-mode'
import { paidTaxAddress,requireTaxDestination } from './tax/commerce-provider'
import { ensureSaleTax } from './tax/transactions'
import { riskEnabled,inspectRisk } from './risk'
import type { Bindings } from '../auth.server'
import { digest,live } from './access'
import { assertOriginalPier,fullyReserved,pierState,reserveOrder } from './pier'
import { stripe,checkoutSession,signedEvent,validateSession } from './stripe'
import { readOrder,saveOrder } from './store'
import { startPaymentCheck,completePaymentCheck } from './operations'
import { observeShipment } from './shipment-sync'
import { observedStripeWork } from './integration-work'
import { lineDetail,sendConfirmation,tellOwner } from './order-mail'
import { pickupSummary } from './pickup'
import { customerCommit } from './customers/account'
import { fail,physicalLines,Problem,type Actor,type Order } from './model'
export const paidCheckoutResult=(order:Order)=>({orderId:order.id,url:'/order?checkout=success&orderId='+encodeURIComponent(order.id),status:order.status})
const addressFields=(address:any):NonNullable<Order['taxBillingAddress']>=>({
 line1:address.line1??'',line2:address.line2??'',city:address.city??'',
 state:address.state??'',postal_code:address.postal_code??'',country:address.country??''
})
export async function paidSession(env:Bindings,order:Order,id:string,actor?:Actor) {
 if(actor) await live(env,actor)
 const session=await checkoutSession(env,id)
 validateSession(order,session,true)
 await observedStripeWork(env.DB,`stall-checkout-${order.id}`,session.id)
 const first=!order.payment
 if(!order.payment) {
  // Store only the delivery fields the shop needs. Stripe holds the card and full payment record.
  const digitalOnly=order.shipping?.service.kind==='digital'
  const details=digitalOnly?undefined:session.collected_information?.shipping_details
  const taxBillingAddress=digitalOnly&&order.tax?session.customer_details?.address:undefined
  const shippingDetails=details?.name&&details?.address?{name:String(details.name),address:addressFields(details.address)}:undefined
  order=await saveOrder(env,{...order,...(session.livemode===false?{analyticsExcluded:'test' as const}:{}),...(shippingDetails?{shippingDetails}:{}),...(taxBillingAddress?{taxBillingAddress:addressFields(taxBillingAddress)}:{}),payment:{sessionId:session.id,intentId:session.payment_intent,paidAt:new Date().toISOString()},status:'paid'},'payment.confirmed',actor,'stripe',{before:session.livemode===false?analyticsTestSession(env.DB,order):[]})
 }
 try {
  await refreshRisk(env,order)
  order=await sendConfirmation(env,order)
  return await reservePaid(env,order,actor)
 } finally { if(first) await tellOwner(env,order.id) }
}
export async function reservePaid(env:Bindings,order:Order,actor?:Actor):Promise<Order> {
 if(order.refunds.some(r=>(r.kind==='address_change'||r.kind==='cancellation')&&['pending','succeeded'].includes(r.status)))return order
 if(order.tax)await requireTaxDestination(env,order.tax,paidTaxAddress(order))
 order=await ensureSaleTax(env,order)
 if(!order.payment) fail('PAYMENT','The order has no verified payment.')
 const physical=physicalLines(order.lines)
 if(!physical.length||order.substitution?.status==='accepted'||order.shipment?.status==='shipped'||order.pickup) return order
 requireQuotedDestination(order)
 assertOriginalPier(env,order)
 if(actor) await live(env,actor)
 order=await observeShipment(env,actor,order)
 if(order.shipment?.status==='shipped'||order.shipment?.status==='partial'||order.shipment?.dispatches?.length) return order
 let result:any
 if(order.reservation) {
  const state=await pierState(env)
  if(!Array.isArray(state.orders)) fail('PIER_RESPONSE','Pier orders are missing.',502)
  result=state.orders.find((x:any)=>x.id===order.reservation!.id)
 } else result=await reserveOrder(env,order)
 if(typeof result?.id!=='string'||typeof result?.reference!=='string'||!Array.isArray(result?.lines)) fail('PIER_RESPONSE','Pier returned an incomplete reservation. Reconcile this order.',502)
 const full=fullyReserved(result,physical,!!order.promotion?.lineDiscounts?.some(l=>l.discountCents>0))
 const reservation={id:result.id,reference:result.reference,lines:result.lines},status=full?'reserved' as const:'shortfall' as const
 if(order.status===status&&JSON.stringify(order.reservation)===JSON.stringify(reservation)) return order
 return saveOrder(env,{...order,reservation,status},full?'stock.reserved':'stock.shortfall',actor)
}
/** Stripe collects the delivery address after the shopper was quoted for one postal
 * code and country. Stock is reserved only for that destination; another needs a fresh quote
 * and checkout, so staff refund this payment instead. */
function requireQuotedDestination(order:Order) {
 if(!order.shipping||order.shipping.service.kind==='pickup')return
 const {country,postalCode}=order.shipping,paid=order.shippingDetails?.address
 if((country&&paid?.country!==country)||(postalCode!==undefined&&paid?.postal_code.trim().slice(0,5)!==postalCode)) fail('DESTINATION_CHANGED',`The delivery address paid in Stripe is outside the ${postalName(country??'US')} this order was quoted for. Refund this payment; the shopper checks out again for that address.`,409)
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
 if(session.payment_status!=='paid') return {received:true,pending:true}
 order=await paidSession(env,order,session.id)
 await env.DB.prepare('UPDATE st_events SET completed_at=? WHERE id=? AND digest=?').bind(new Date().toISOString(),event.id,hash).run()
 return {received:true,status:order.status}
}
/** Ask Stripe whether this order's Checkout Session is paid, and confirm it if so.
 * A local shop's only confirmation besides Reconcile; an online shop's safety net. */
export async function confirmFromStripe(env:Bindings,order:Order):Promise<Order> {
 if(order.payment||!order.checkout) return order
 const session=await checkoutSession(env,order.checkout.id)
 validateSession(order,session)
 return session.payment_status==='paid'?paidSession(env,order,session.id):order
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
  try { order=await confirmFromStripe(env,order) }
  catch(error) {
   // Payment may be recorded while Pier is unreachable; the order then waits for Reconcile.
   if(!(error instanceof Problem)) throw error
   order=await readOrder(env.DB,orderId)
   if(!order.payment) throw error
  }
 }
 if(order.erasedAt)fail('NOT_FOUND','Order not found.',404)
 const status=order.payment?'paid':'awaiting_payment'
 if(visitor&&!order.bankTransfer&&order.payment?.source!=='store_credit'&&!await visitor.reads(order))return {status}
 return {status,...(order.status==='shortfall'?{short:true}:{}),...(order.bankTransfer?{paymentMethod:'bank_transfer',...(!order.payment?{bankTransfer:{instructions,reference:order.id}}:{})}:{}),summary:{currency:order.currency,lines:order.lines.map(line=>({name:line.name,quantity:line.quantity,unitCents:line.unitCents,detail:lineDetail(line,order.currency),...(line.digitalFile?{digital:true}:{})})),...orderSums(order),...(order.tax?{taxCents:order.tax.taxCents}:{}),...(order.includedTax?{includedTax:includedTaxLine(order.includedTax,order.totalCents,cents=>money(cents,order.currency))}:{}),totalCents:order.totalCents,...(order.payment?.source==='store_credit'?{storeCredit:{appliedCents:order.totalCents,remainingCents:order.payment.remainingCreditCents}}:{}),pickup:pickupSummary(order)}}
}
/** The scheduled check (every minute, also under rer dev): orders still awaiting
 * payment from the last day, while their Checkout Sessions can still be paid. */
export async function checkAwaitingPayments(env:Bindings) {
 const attempt=await startPaymentCheck(env)
 const result:{checked:number;confirmed:number;failed:number;lastErrorCode?:string}={checked:0,confirmed:0,failed:0}
 if(!env.STRIPE_SECRET_KEY) {
  await completePaymentCheck(env,attempt,result,'not_configured')
  return result
 }
 try {
  const since=new Date(Date.now()-25*3600000).toISOString()
  const rows=(await env.DB.prepare("SELECT id FROM st_orders WHERE json_extract(value_json,'$.status')='awaiting_payment' AND json_extract(value_json,'$.bankTransfer') IS NULL AND json_extract(value_json,'$.createdAt')>? ORDER BY json_extract(value_json,'$.createdAt') LIMIT 20").bind(since).all<{id:string}>()).results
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
