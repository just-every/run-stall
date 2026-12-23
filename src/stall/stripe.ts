import { netLineCents } from './promotions/paid-values'
import { requirePayableTax } from './tax/commerce-quote'
import type { Bindings } from '../auth.server'
import { cityLine,flatShippingName,placeName,postalName } from './market'
import { canOpenPayment } from './stock-holds'
import { fail,Problem,type Order,type Refund } from './model'
import { demoEffect } from '../modules/demo/index.mjs'
import { demoStripe } from './demo/providers'
import { stripeWrite } from './integration-work'
import { originalCheckout,originalRefund } from './stripe-recovery'
// A shop on the owner's computer cannot receive Stripe's webhooks (Stripe reaches only
// public addresses), so it confirms each payment by asking Stripe instead
// (payments.ts confirmFromStripe). An online shop keeps signed webhooks.
export const localShop=(env:Bindings)=>env.AUTH_LOCAL==='true'
export const paymentsReady=(env:Bindings)=>Boolean(env.STRIPE_SECRET_KEY&&(env.STRIPE_WEBHOOK_SECRET||localShop(env)))
export async function stripe(env:Bindings,path:string,form?:URLSearchParams,key?:string):Promise<any> {
 if(!env.STRIPE_SECRET_KEY) fail('STRIPE_UNAVAILABLE','Connect Stripe before accepting payments or issuing refunds.',503)
 // A demo shop works against its own simulated Stripe account (demo/providers.ts).
 return demoEffect(()=>request(env,path,form,key),()=>demoStripe(env.DB,path,form))
}
/** Stripe answered that it will not make this refund, so no money moved. Every other failed answer leaves the result unknown. */
export class StripeRefusal extends Problem {
 constructor(public refusal='refused') { super('STRIPE_REFUSED','Stripe refused this refund. No money moved.') }
}
async function request(env:Bindings,path:string,form?:URLSearchParams,key?:string):Promise<any> {
 let response:Response
 try { response=await fetch('https://api.stripe.com/v1'+path,{method:form?'POST':'GET',redirect:'manual',signal:AbortSignal.timeout(15000),headers:{authorization:`Bearer ${env.STRIPE_SECRET_KEY}`,'Stripe-Version':'2025-06-30.basil',...(form?{'content-type':'application/x-www-form-urlencoded'}:{}),...(key?{'Idempotency-Key':key}:{})},...(form?{body:form.toString()}:{})}) }
 catch { return fail('STRIPE_UNAVAILABLE','Stripe did not answer. The operation is saved; retry or reconcile the same order.',503) }
 if(form&&path==='/refunds'&&[400,402,404].includes(response.status)) {
  const error=(await response.json().catch(()=>null) as {error?:{type?:unknown;code?:unknown}}|null)?.error
  if(error?.type==='invalid_request_error') throw new StripeRefusal(typeof error.code==='string'&&/^[a-z_]{1,60}$/.test(error.code)?error.code:undefined)
 }
 if(!response.ok) fail('STRIPE_UNAVAILABLE','Stripe did not confirm this operation. Its result may be unknown. Check the original payment dashboard, then reconcile the same order.',503)
 return response.json()
}
// Stripe may discard idempotency keys after 24 hours. Never blindly repeat an unknown write after that window.
function writeWindow(at:string) { if(Date.now()-Date.parse(at)>23*3600000) fail('STRIPE_RECOVERY','This unresolved operation is outside the safe retry window. Recover its existing Stripe ID in the dashboard before continuing.',409) }
/** The address the shop already has and worked postage out for. An order without a hold is older than this: Stripe asks for its address. */
export const deliveryAddress=(o:Order)=>o.hold&&['ship','delivery'].includes(o.shipping?.service.kind??'')?o.shopper?.address:undefined
/** Stripe asks for an address only when the shop has none, so the buyer cannot pay for one and type another.
 * Stripe's hosted page cannot work postage out again, so a door that knows only the postal code names it there. */
function deliveryForm(o:Order):Record<string,string> {
 const to=deliveryAddress(o),{country='US',postalCode}=o.shipping??{}
 if(!to)return {'shipping_address_collection[allowed_countries][0]':country,...(o.hold&&postalCode?{'custom_text[shipping_address][message]':`Delivery was worked out for ${placeName(country,postalCode)}. For another ${postalName(country)}, go back and choose delivery again.`}:{})}
 const {name,...address}=to
 return {'payment_intent_data[shipping][name]':name,...Object.fromEntries(Object.entries(address).filter(([,value])=>value).map(([key,value])=>[`payment_intent_data[shipping][address][${key}]`,String(value)])),
  'custom_text[submit][message]':`Delivery to ${[name,address.line1,address.line2,cityLine(address)].filter(Boolean).join(', ')}. To change it, go back to the shop.`.slice(0,1200)}
}
export async function createCheckout(env:Bindings,o:Order,allowCreate=false,beforeEffect?:()=>Promise<void>) {
 const form=new URLSearchParams({mode:'payment',customer_email:o.customerEmail!,client_reference_id:o.id,'metadata[stall_order_id]':o.id,'payment_intent_data[metadata][stall_order_id]':o.id,success_url:env.AUTH_ORIGIN+'/order?checkout=success&orderId='+encodeURIComponent(o.id),cancel_url:env.AUTH_ORIGIN+'/order?checkout=cancelled&orderId='+encodeURIComponent(o.id),...(o.shipping?.service.kind==='digital'?(o.tax?{billing_address_collection:'required'}:{}):o.shipping?.service.kind==='pickup'?{}:deliveryForm(o)),...(o.hold?{expires_at:String(Date.parse(o.hold.until)/1000)}:{})})
 o.lines.forEach((l,i)=>{form.set(`line_items[${i}][quantity]`,String(o.promotion?.lineDiscounts?.length?1:l.quantity));form.set(`line_items[${i}][price_data][currency]`,o.currency);form.set(`line_items[${i}][price_data][unit_amount]`,String(o.promotion?.lineDiscounts?.length?netLineCents(o,l):l.unitCents));form.set(`line_items[${i}][price_data][product_data][name]`,o.promotion?.lineDiscounts?.length?`${l.name} · ${l.quantity} item(s)`:l.name);if(l.personalization?.length)form.set(`line_items[${i}][price_data][product_data][description]`,l.personalization.map(a=>`${a.label}: ${a.value}`).join('; ').slice(0,500))})
 if(o.tax?.taxCents) {const i=o.lines.length;form.set(`line_items[${i}][quantity]`,'1');form.set(`line_items[${i}][price_data][currency]`,o.currency);form.set(`line_items[${i}][price_data][unit_amount]`,String(o.tax.taxCents));form.set(`line_items[${i}][price_data][product_data][name]`,'Sales tax');form.set('metadata[stall_tax_calculation]',o.tax.calculationId);form.set('payment_intent_data[metadata][stall_tax_calculation]',o.tax.calculationId)}
 // Where Stripe asks for the address once more, another one may owe another tax, and then the order cannot be sent.
 if(o.tax&&!deliveryAddress(o))form.set(o.shipping?.service.kind==='digital'?'custom_text[submit][message]':'custom_text[shipping_address][message]',`Sales tax was worked out for the address you entered in the shop (${o.tax.destination.state} ${o.tax.destination.postal_code}). Enter the same address here. For another address, go back and check out again.`)
 const shippingCents=o.shippingCents??0
 if(shippingCents>0&&deliveryAddress(o)) {
  const i=o.lines.length+(o.tax?.taxCents?1:0)
  form.set(`line_items[${i}][quantity]`,'1');form.set(`line_items[${i}][price_data][currency]`,o.currency);form.set(`line_items[${i}][price_data][unit_amount]`,String(shippingCents));form.set(`line_items[${i}][price_data][product_data][name]`,`Delivery: ${o.shipping?.service.name??flatShippingName}`)
 } else if(shippingCents>0) {
  form.set('shipping_options[0][shipping_rate_data][type]','fixed_amount')
  form.set('shipping_options[0][shipping_rate_data][fixed_amount][amount]',String(shippingCents))
  form.set('shipping_options[0][shipping_rate_data][fixed_amount][currency]',o.currency)
  form.set('shipping_options[0][shipping_rate_data][display_name]',o.shipping?.service.name??flatShippingName)
 }
 return stripeWrite(env,{id:`stall-checkout-${o.id}`,orderId:o.id,kind:'checkout',value:{lines:o.lines,totalCents:o.totalCents,shippingCents:o.shippingCents??0,currency:o.currency,...(o.tax?{taxCalculationId:o.tax.calculationId,taxCents:o.tax.taxCents}:{})}},()=>stripe(env,'/checkout/sessions',form,`stall-checkout-${o.id}`),id=>originalCheckout(env,o,id),allowCreate,async()=>{await beforeEffect?.();if(o.tax)await requirePayableTax(env,o.tax)
writeWindow(o.createdAt);if(!canOpenPayment(o))fail('CHECKOUT_EXPIRED','The time to pay for this order ran out and no payment was taken. Review the basket and pay again.');if(!env.STRIPE_SECRET_KEY)fail('STRIPE_UNAVAILABLE','Connect Stripe before sending this saved operation.',503)})
}
/** Closes a payment page the buyer has left. Stripe refuses when the page is no longer open. */
export const expireCheckout=(env:Bindings,o:Order)=>stripe(env,`/checkout/sessions/${encodeURIComponent(o.checkout!.id)}/expire`,new URLSearchParams(),`stall-expire-${o.id}`)
export const checkoutSession=(env:Bindings,id:string)=>stripe(env,'/checkout/sessions/'+encodeURIComponent(id))
export async function createRefund(env:Bindings,o:Order,r:Refund,allowCreate:boolean,beforeEffect:()=>Promise<unknown>) {
 if(o.payment?.source==='staff'||!o.payment?.intentId) fail('PAYMENT','Only a verified Stripe payment can be refunded through Stripe.')
 return stripeWrite(env,{id:`stall-refund-${r.id}`,orderId:o.id,kind:'refund',value:{intentId:o.payment!.intentId,amountCents:r.amountCents,currency:o.currency}},()=>stripe(env,'/refunds',new URLSearchParams({payment_intent:o.payment!.intentId!,amount:String(r.amountCents),'metadata[stall_order_id]':o.id,'metadata[stall_refund_id]':r.id}),`stall-refund-${r.id}`),id=>originalRefund(env,o,r,id),allowCreate,()=>{writeWindow(r.startedAt!);if(!env.STRIPE_SECRET_KEY)fail('STRIPE_UNAVAILABLE','Connect Stripe before sending this saved operation.',503);return beforeEffect()})
}
export const retrieveRefund=(env:Bindings,id:string)=>stripe(env,'/refunds/'+encodeURIComponent(id))
export function validateSession(o:Order,s:any,paid=false) {
 if(o.bankTransfer||typeof s?.id!=='string'||!/^cs_[A-Za-z0-9_]+$/.test(s.id)||s.object!=='checkout.session'||s.mode!=='payment'||s.client_reference_id!==o.id||s.metadata?.stall_order_id!==o.id||s.currency!==o.currency||s.amount_total!==o.totalCents||(o.checkout&&o.checkout.id!==s.id)||(o.payment&&o.payment.sessionId!==s.id)) fail('PAYMENT_MISMATCH','Stripe session does not match this order.',400)
 // Postage to an address the shop already had is one of the page's lines, and the total above covers it.
 if((o.shippingCents??0)>0&&s.total_details?.amount_shipping!==o.shippingCents&&!(o.hold&&!s.total_details?.amount_shipping)) fail('PAYMENT_MISMATCH','Stripe shipping does not match the reviewed shipping charge.',400)
 if(o.tax&&s.livemode!==!!o.tax.live)fail('TAX_MODE',`This order’s sales tax was calculated in Stripe’s ${o.tax.live?'live':'test'} mode, and this payment is in the other mode.`,400)
 if(paid&&(s.payment_status!=='paid'||s.status!=='complete'||typeof s.payment_intent!=='string'||!/^pi_[A-Za-z0-9_]+$/.test(s.payment_intent)||(o.payment&&o.payment.intentId!==s.payment_intent))) fail('PAYMENT_MISMATCH','Stripe has not confirmed the expected completed payment.',400)
}
export async function signedEvent(request:Request,env:Bindings) {
 if(!env.STRIPE_WEBHOOK_SECRET) fail('WEBHOOK_UNAVAILABLE','Stripe webhook is not configured.',503)
 const body=await rawBody(request,1000000),header=request.headers.get('stripe-signature')??''
 const parts=header.split(',').map(x=>x.trim().split('=')),times=parts.filter(x=>x[0]==='t')
 if(times.length!==1||!/^\d+$/.test(times[0][1]??'')) fail('SIGNATURE','Invalid Stripe signature.',400)
 const stamp=Number(times[0][1]);if(!Number.isSafeInteger(stamp)||Math.abs(Date.now()/1000-stamp)>300) fail('SIGNATURE','Stripe signature timestamp is outside the accepted window.',400)
 const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(env.STRIPE_WEBHOOK_SECRET),{name:'HMAC',hash:'SHA-256'},false,['verify'])
 let valid=false
 for(const [kind,hex] of parts) if(kind==='v1'&&/^[a-f0-9]{64}$/.test(hex??'')) {
  const signature=Uint8Array.from(hex.match(/../g)!,x=>parseInt(x,16))
  if(await crypto.subtle.verify('HMAC',key,signature,new TextEncoder().encode(`${stamp}.${body}`))) valid=true
 }
 if(!valid) fail('SIGNATURE','Invalid Stripe signature.',400)
 let event:any;try { event=JSON.parse(body) }catch { return fail('INPUT','Invalid event JSON.',400) }
 if(typeof event?.id!=='string'||!/^evt_[A-Za-z0-9_]+$/.test(event.id)||typeof event.type!=='string') fail('INPUT','Invalid Stripe event.',400)
 return {event,body}
}
export async function rawBody(request:Request,limit:number) {
 if(Number(request.headers.get('content-length')??0)>limit) fail('INPUT','Request body is too large.',413)
 const reader=request.body?.getReader();if(!reader) return ''
 let size=0;const chunks:Uint8Array[]=[]
 while(true) { const {done,value}=await reader.read();if(done) break;size+=value.byteLength;if(size>limit) { await reader.cancel();fail('INPUT','Request body is too large.',413) };chunks.push(value) }
 const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks) { bytes.set(chunk,offset);offset+=chunk.length }
 try { return new TextDecoder('utf-8',{fatal:true}).decode(bytes) }catch { return fail('INPUT','Request must be valid UTF-8.',400) }
}
