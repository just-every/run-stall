import { bankTransferSettings,snapshotTransferInstructions,transferInstructions } from './bank-transfer'
import { analyticsTestMode,analyticsTestSession } from './analytics/test-mode'
import { checkoutTax,claimTaxQuote } from './tax/commerce-quote'
import { publicTaxCommerce } from './tax/commerce'
import { shopperDetails } from './customers/checkout-details'
import { creditBalance,redeemCredit,type CreditBalance } from './customers/balances'
import type { CommerceAuthority } from './commerce-authority'
import type { Bindings } from '../auth.server'
import { digest,systemAudit } from './access'
import { pierOrigin } from './pier'
import { selectLines,priceSelection } from './order-selection'
import { checkoutSession,createCheckout,paymentsReady,validateSession } from './stripe'
import { readOrder,saveOrder } from './store'
import { confirmForBuyer,paidCheckoutResult,paidSession,reservePaid } from './payments'
import { closeCheckout } from './checkout-end'
import { refuseCheckout,refusedCheckoutTax } from './integration-work'
import { claimStock,newHold } from './stock-holds'
import { holdInPier,leavesOwnHolds,noteOldPier,releaseHold } from './pier-holds'
import { sendConfirmation,sendTransferInstructions,tellOwner } from './order-mail'
import { sameTaxDestination } from './tax/commerce-provider'
import { includedTaxTo } from './included-tax'
import { adjectives,anAddress,delivers,postalName,shipsTo } from './market'
import { email,fail,integer,physicalLines,Problem,shopCurrency,text,type Order } from './model'
import { promotionCode } from './promotions/model'
import { purchasePromotion,reservePromotion } from './promotions/eligibility'
import { rate } from './headless/auth'
import { checkoutAnalyticsStatements } from './analytics/capture'
import type { AnalyticsSnapshot } from './analytics/model'
/** A closed Stripe checkout needs a new review, even when there was no stock to hold. */
async function refuseClosed(env:Bindings,order:Order) {
 if(order.bankTransfer||order.payment||!order.checkoutExpiredAt) return
 // A retry may have lost the tax refusal itself. Only an unsent creation can have closed this way.
 const changed=order.tax&&!order.checkout&&await refusedCheckoutTax(env.DB,order.id)
 refuseCheckout(changed?'TAX_CHANGED':'CHECKOUT_EXPIRED')
}
/** `client` keys an unverified caller: one whose checkout email no session proves. */
export async function checkout(env:Bindings,p:any,authority?:CommerceAuthority,client?:string,verifiedCustomerEmail?:string,analytics?:AnalyticsSnapshot,credit?:CreditBalance&{actorId:string}) {
 await authority?.check()
 if(p.paymentMethod==='store_credit')fail('INPUT','Select store credit in the native cart review.',400)
 const taxMode=await publicTaxCommerce(env)
 if(taxMode.requiresReview)fail('TAX_CONFIGURATION','The shop is reviewing its sales tax settings, so it can’t take payments at the moment. Nothing was charged. Contact the shop.',503)
 const key=text(p.idempotencyKey,'Checkout idempotency key',100)
 if(!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(key)) fail('INPUT','Use a fresh random UUID for each checkout and retain it when retrying.',400)
 const bankTransfer=p.paymentMethod==='bank_transfer'
 if(p.paymentMethod!==undefined&&p.paymentMethod!=='stripe'&&!bankTransfer) fail('INPUT','Choose Stripe or bank transfer.',400)
 if(bankTransfer&&authority&&!authority.allowBankTransfer) fail('INPUT','Bank transfer is available through this shop’s checkout.',400)
 if(bankTransfer&&p.expectedTotalCents===undefined) fail('REVIEW_REQUIRED','Review the exact total before placing a bank transfer order.',400)
 const customerEmail=email(p.customerEmail)
 if(credit&&(!authority||customerEmail!==verifiedCustomerEmail))fail('CUSTOMER_AUTH','Use your verified customer cart to pay with store credit.',403)
 const selection=selectLines(p.lines)
 const code=p.promotionCode===undefined?undefined:promotionCode(p.promotionCode)
 if(code!==undefined&&p.expectedTotalCents===undefined) fail('REVIEW_REQUIRED','Review the promotion and exact total before creating checkout.',400)
 const checkoutKey=await digest(credit?'credit:'+key:key),requestDigest=await digest(JSON.stringify({...(bankTransfer?{paymentMethod:'bank_transfer'}:{}),...(authority?.channel?{channel:authority.channel}:{}),...(credit?{credit}:{}),customerEmail,lines:selection,expectedTotalCents:p.expectedTotalCents??null,taxQuoteId:p.taxQuoteId??null,...(p.shopper!==undefined?{shopper:p.shopper}:{}),...(code!==undefined?{promotionCode:code}:{}),...(p.shipping!==undefined?{shipping:p.shipping}:{})}))
 let row=await env.DB.prepare("SELECT id FROM st_orders WHERE json_extract(value_json,'$.checkoutKey')=?").bind(checkoutKey).first<any>()
 let order:Order,allowCreate=false
 if(row) {
  order=await readOrder(env.DB,row.id)
  if(order.requestDigest!==requestDigest||order.erasedAt) fail('IDEMPOTENCY','This checkout key belongs to a different or erased purchase. Start a new checkout.')
  // A lost creation response needs a final search before an expired hold can be released.
  if(!order.checkout&&order.hold&&!order.payment&&Date.parse(order.hold.until)<=Date.now()) order=await confirmForBuyer(env,order)
  await refuseClosed(env,order)
 } else {
  if(client!==undefined)await rate(env,'checkout:'+client,30)
  const shopper=await shopperDetails(env.DB,p.shopper)
  const transfer=bankTransfer?await bankTransferSettings(env.DB):undefined
  if(transfer) {
   if(!transfer.revision||!transfer.enabled||taxMode.enabled) fail('BANK_TRANSFER_UNAVAILABLE','Bank transfer is unavailable for this checkout.',409)
  } else if(!credit&&!paymentsReady(env)) fail('STRIPE_UNAVAILABLE','Connect Stripe on Settings before accepting payments.',503)
  const priced=await priceSelection(env,selection,undefined,p.shipping)
  if(priced.shipping.service.kind!=='digital'&&shopper?.address&&shopper.address.country!==(priced.shipping.country??'US'))fail('DESTINATION_UNAVAILABLE',delivers(shopper.address.country)?'Review shipping for the delivery address country.':`This checkout currently serves ${adjectives(shipsTo,'and')} delivery only.`,400)
  const qualified=await purchasePromotion(env,{...p,customerEmail,promotionCode:code},priced,verifiedCustomerEmail,client)
  // Automatic offers reserve the same shared budget as explicit codes.
  if(qualified&&client!==undefined)await rate(env,'promotion-checkout:'+client,5)
  if(qualified&&p.expectedTotalCents===undefined)fail('REVIEW_REQUIRED','Review the promotion and exact total before creating checkout.',400)
  if((bankTransfer||credit)&&priced.lines.some(line=>line.digitalFile)) fail('DIGITAL_CHECKOUT','Digital files are delivered through verified Stripe checkout.',400)
  const {lines,shipping,read}=priced,shippingCents=priced.shippingCents-(qualified?.snapshot.shippingDiscountCents??0),netTotalCents=priced.totalCents-(qualified?.discountCents??0)
  let shippingDetails:Order['shippingDetails']
  // The parcel goes to this address, so postage must have been worked out for it.
  if(shopper?.address&&['ship','delivery'].includes(shipping.service.kind)&&shipping.postalCode&&shopper.address.postal_code.slice(0,5)!==shipping.postalCode)
   fail('DESTINATION_CHANGED',`Review shipping for the delivery address ${postalName(shopper.address.country)}.`)
  if(bankTransfer&&shipping.service.kind!=='pickup') {
   if(!shopper?.address) fail('ADDRESS_REQUIRED',`Enter ${anAddress(shipsTo,'delivery address')} for this bank transfer order.`,400)
   const {name,...address}=shopper.address
   shippingDetails={name,address}
  }
  const tax=await checkoutTax(env,p,lines,shippingCents,customerEmail,shipping,qualified?.snapshot,verifiedCustomerEmail),totalCents=tax?.totalCents??netTotalCents
  if(bankTransfer&&tax) fail('BANK_TRANSFER_UNAVAILABLE','Bank transfer is unavailable for taxed checkout.')
  // Stripe does not ask for this address again, so the tax must have been worked out for it.
  if(tax&&shopper?.address&&['ship','delivery'].includes(shipping.service.kind)&&!await sameTaxDestination(env,tax,shopper.address))fail('TAX_DESTINATION_CHANGED','The delivery address changed after its sales tax was reviewed. Review the tax again before paying.')
  if(!tax&&p.expectedTotalCents!==undefined&&integer(p.expectedTotalCents,'Reviewed total cents',credit?1:50,99999999)!==totalCents) fail('PRICE_CHANGED','The promotion or total changed. Review the current quote before paying.')
  // A bank transfer order writes to the address it was given.
  if(bankTransfer&&client!==undefined)await rate(env,'bank-transfer-checkout:'+client,5)
  const id=crypto.randomUUID(),revision=crypto.randomUUID(),at=new Date().toISOString(),includedTax=includedTaxTo(shipping.country)
  const pending:Order={id,revision,customerEmail,...(analyticsTestMode(env)?{analyticsExcluded:'test' as const}:{}),...(authority?.channel?{channel:authority.channel}:{}),...(tax?{tax}:{}),...includedTax,...(shopper?{shopper}:{}),...(bankTransfer?{bankTransfer:true as const,...(includedTax.includedTax?{}:{taxTreatment:'no_tax_recorded' as const})}:{}),...(shippingDetails?{shippingDetails}:{}),lines,totalCents,shippingCents,shipping,...(qualified?{promotion:qualified.snapshot}:{}),currency:shopCurrency,status:bankTransfer?'awaiting_payment':'checkout_pending',createdAt:at,requestDigest,checkoutKey,...(physicalLines(lines).length?{pierOrigin:pierOrigin(env),pierCustomerId:env.PIER_CUSTOMER_ID!,...(bankTransfer?{}:{hold:newHold()})}:{}),refunds:[]}
  order=pending
  if(credit) {
   if(!shopper?.address&&shipping.service.kind!=='pickup')fail('ADDRESS_REQUIRED','Choose a delivery address before paying with store credit.',400)
   if(totalCents<=0||credit.creditCents<totalCents)fail('CREDIT_INSUFFICIENT','Store credit must cover the full reviewed total.')
   const shippingDetails=shopper?.address&&(({name,...address})=>({name,address}))(shopper.address)
   order={...order,status:'paid',...(shippingDetails?{shippingDetails}:{}),payment:{source:'store_credit',paidAt:at,remainingCreditCents:credit.creditCents-totalCents}}
  }
  // Pier sets the whole basket aside before anyone is charged. Without it, on an older Pier, this shop's own hold stands.
  let settled:D1PreparedStatement|undefined
  if(order.hold&&read) {
   const held=read.pierHolds?await holdInPier(env,order):void await noteOldPier(env)
   if(held) {
    settled=held.settled;pending.hold=order.hold={...order.hold,pier:held.hold}
    if(!await leavesOwnHolds(env,order)) {
     await releaseHold(env,order.pierOrigin!,held.hold.id);await settled.run()
     await priceSelection(env,selection,undefined,p.shipping)
     fail('STOCK','Another buyer got these items first. Nothing was charged. Refresh the shop.')
    }
   }
  }
  // Unique checkout key prevents two orders even if concurrent requests observed no row.
  const files=lines.flatMap(line=>line.personalization?.flatMap(answer=>answer.fileId?[answer.fileId]:[])??[])
  const promotedCredit=credit&&qualified
  try {
   await env.DB.batch([
    ...(authority?.statements(order)??[]),...claimTaxQuote(env,order),
    ...(credit?redeemCredit(env.DB,credit,customerEmail,id,totalCents,credit.actorId,at):[]),
    env.DB.prepare('INSERT INTO st_orders VALUES(?,?,?)').bind(id,JSON.stringify(promotedCredit?pending:order),revision),
    ...(transfer?.revision?snapshotTransferInstructions(env.DB,id,transfer.revision):[]),
    ...(qualified?reservePromotion(env.DB,order,qualified.snapshot,qualified.customerKey):[]),
    ...(promotedCredit?[
     env.DB.prepare('UPDATE st_orders SET value_json=? WHERE id=?').bind(JSON.stringify(order),id),
     env.DB.prepare("UPDATE st_promotion_allocations SET status='used',used_at=? WHERE order_id=?").bind(at,id)
    ]:[]),
    ...checkoutAnalyticsStatements(env,id,analytics),
    systemAudit(env.DB,id,credit?'payment.store-credit-confirmed':'checkout.prepared','customer'),
    ...files.map(file=>env.DB.prepare('UPDATE st_uploads SET order_id=? WHERE id=? AND order_id IS NULL').bind(id,file)),
    env.DB.prepare('INSERT INTO st_guard(value) SELECT CASE WHEN (SELECT COUNT(*) FROM st_uploads WHERE order_id=?)=? THEN 1 ELSE 0 END').bind(id,files.length),
    ...(settled?[settled]:order.hold&&read?claimStock(env.DB,order,read):[]),
    env.DB.prepare('DELETE FROM st_guard')
   ])
   allowCreate=true;order=await readOrder(env.DB,id)
  }
  catch(error) {
   const winner=await env.DB.prepare("SELECT id FROM st_orders WHERE json_extract(value_json,'$.checkoutKey')=?").bind(checkoutKey).first<any>()
   // The same checkout sent twice shares one hold. Any other hold has no order now.
   if(settled) {
    if(!winner||(await readOrder(env.DB,winner.id)).hold?.pier?.id!==order.hold!.pier!.id) await releaseHold(env,order.pierOrigin!,order.hold!.pier!.id)
    await settled.run()
   }
   if(!winner) {
    if(credit&&(await creditBalance(env.DB,customerEmail))?.revision!==credit.revision)fail('CREDIT_CHANGED','Your store credit balance changed. Review the cart again.')
    if(qualified&&String(error).includes('ST_PROMOTION_')) fail('PROMOTION_CHANGED','Promotion availability or authority changed. Review a new quote before paying.')
    // Another buyer may have taken the goods in the same moment. A fresh reading says so in plain words.
    if(order.hold)await priceSelection(env,selection,undefined,p.shipping)
    throw error
   }
   order=await readOrder(env.DB,winner.id)
   if(order.requestDigest!==requestDigest||order.erasedAt) fail('IDEMPOTENCY','This checkout key belongs to a different or erased purchase.')
  }
 }
 if(order.bankTransfer) {
  const instructions=await transferInstructions(env.DB,order.id)
  if(!instructions) fail('NOT_FOUND','This bank transfer checkout is unavailable on this installation.',404)
  const url='/order?checkout=bank-transfer&orderId='+encodeURIComponent(order.id)+'#transferKey='+encodeURIComponent(key)
  if(allowCreate) await sendTransferInstructions(env,order,instructions,env.AUTH_ORIGIN+url)
  return {orderId:order.id,url,status:order.status}
 }
 if(order.payment?.source==='store_credit'&&allowCreate) {
  try {order=await reservePaid(env,await sendConfirmation(env,order))}
  catch(error) {
   // The payment and receipt are durable. Staff can reconcile stock or tax.
   if(!(error instanceof Problem))throw error
   order=await readOrder(env.DB,order.id)
  }
  await tellOwner(env,order.id)
 }
 if(!order.payment&&(await publicTaxCommerce(env)).enabled&&!order.tax)fail('TAX_QUOTE_REQUIRED','Taxed sales were enabled after this order was prepared. Review a fresh address-level quote and checkout.')
 if(order.tax?.exemption&&verifiedCustomerEmail!==order.customerEmail)fail('TAX_IDENTITY','Sign in with the proven customer email to use this exemption.',403)
 if(order.payment) return paidCheckoutResult(order)
 if(order.erasedAt||!order.customerEmail) fail('ERASED','This customer record was erased.')
 // A saved link may already have been paid or closed, even while the hold is current.
 const lookup=order.checkout
  ? checkoutSession(env,order.checkout.id)
  : createCheckout(env,order,allowCreate,authority?.check).catch(async error=>{
   // Nothing was sent to Stripe, so nobody can pay this order any more.
   if(error instanceof Problem&&['CHECKOUT_EXPIRED','TAX_CHANGED'].includes(error.code))await closeCheckout(env,order)
   throw error
  })
 if(!allowCreate) {
  order=await confirmForBuyer(env,order,lookup)
  if(order.payment) return paidCheckoutResult(order)
  await refuseClosed(env,order)
 }
 const session=await lookup
 if(allowCreate) validateSession(order,session)
 else if(session.status!=='open'||session.payment_status!=='unpaid'||order.hold?.bank) fail('PAYMENT_PENDING','Stripe has not confirmed this payment yet. Do not pay again. Check back later.')
 if(!order.checkout) {
  let link:URL;try { link=new URL(session.url) }catch { return fail('STRIPE_RESPONSE','Stripe did not return a hosted checkout link.',502) }
  if(link.protocol!=='https:'||link.hostname!=='checkout.stripe.com') fail('STRIPE_RESPONSE','Stripe returned an invalid checkout link.',502)
  order=await readOrder(env.DB,order.id)
  validateSession(order,session)
  // An expiry webhook can arrive before the original creation response.
  await refuseClosed(env,order)
  if(!order.checkout) {
   try { order=await saveOrder(env,{...order,...(session.livemode===false?{analyticsExcluded:'test' as const}:{}),checkout:{id:session.id,url:link.href},status:order.status==='checkout_pending'?'awaiting_payment':order.status},'checkout.created',undefined,'stripe',{before:session.livemode===false?analyticsTestSession(env.DB,order):[]}) }
   catch(error) {
    const winner=await readOrder(env.DB,order.id)
    if(winner.checkout?.id!==session.id) throw error
    order=winner
   }
  }
 }
 // A demo's simulated Stripe Checkout is paid at once: confirm it as the webhook would.
 if(env.RER_DEMO==='1'&&!order.payment) order=await paidSession(env,order,order.checkout!.id)
 if(order.payment) return paidCheckoutResult(order)
 return {orderId:order.id,url:order.checkout!.url,status:order.status}
}
