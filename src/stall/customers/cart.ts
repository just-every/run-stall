import { bankTransferAvailable } from '../bank-transfer'
import { checkoutAnalytics } from '../analytics/capture'
import type { AnalyticsSnapshot } from '../analytics/model'
import { activeBuyLink } from '../buy-links'
import { operatorAuth,type Bindings } from '../../auth.server'
import { audit,changed,clientKey,commit,current,digest,live } from '../access'
import { fail,text,email,integer,Problem,type Actor } from '../model'
import { rawBody } from '../stripe'
import { selectLines,priceSelection,type Selected } from '../order-selection'
import { taxDestinationHash } from '../tax/commerce-provider'
import { checkoutTax } from '../tax/commerce-quote'
import { checkout } from '../checkout'
import { checkoutReceiptCookies } from '../checkout-receipt'
import { purchasePromotion } from '../promotions/eligibility'
import { promotionCode } from '../promotions/model'
import { customerCommit,customerSessionGuard,requireProvenEmail } from './account'
import { includedTaxLine,includedTaxTo } from '../included-tax'
import { adjectives,countryName,currencyCode,delivers,money,shipsTo,shopCurrency } from '../market'
import { creditBalance } from './balances'
import { paidCheckoutResult } from '../payments'
import { readOrder } from '../store'
import { reorder } from './reorder'
import { checkoutFields,fieldReport,fieldSave,shopperDetails } from './checkout-details'
import { cancelPendingReminder,findReminderCart,prepareReminder,reminderMailEnabled,reminderOptions,restoreBasket,unsubscribeReminder } from './recovery'
import { rate } from '../headless/auth'
export type CartContext={actor:Actor|null;guestHash:string;cookie:string;client:string;analytics?:AnalyticsSnapshot}
export type NativeCart={id:string;owner_email:string|null;guest_hash:string|null;revision:string;value_json:string;updated_at:string;review_digest:string|null;checkout_key:string|null;checkout_intent:string|null;order_id:string|null}
export const cartPublic=(r:NativeCart)=>({id:r.id,revision:r.revision,value:JSON.parse(r.value_json),updatedAt:r.updated_at,locked:!!r.checkout_key,orderId:r.order_id})
const json=(v:unknown,ctx?:CartContext)=>Response.json(v,{headers:{'cache-control':'no-store','referrer-policy':'no-referrer','x-content-type-options':'nosniff',...(ctx?{'set-cookie':ctx.cookie}:{})}})
async function input(r:Request) {let p:any;try{p=JSON.parse(await rawBody(r,100000))}catch{fail('INPUT','Supply a JSON object.',400)}if(!p||typeof p!=='object'||Array.isArray(p))fail('INPUT','Supply a JSON object.',400);return p}
export async function cartContext(request:Request,env:Bindings):Promise<CartContext> {
 if(request.headers.has('authorization'))fail('CUSTOMER_AUTH','Use the native guest cart or independently verified customer session.',401)
 if(request.method!=='GET'&&request.headers.get('origin')!==env.AUTH_ORIGIN)fail('ORIGIN','Use this shop’s own cart.',403)
 const s=await operatorAuth(env).getSession(request),actor:Actor|null=s?{id:s.operator.id,email:s.operator.email,role:s.operator.role,version:s.operator.version,sessionId:s.id,agent:false}:null
 if(s)await requireProvenEmail(env,s.id,s.operator.id)
 const previous=request.headers.get('cookie')?.split(';').map(v=>v.trim()).find(v=>v.startsWith('stall_cart='))?.slice(11),token=previous&&/^[a-f0-9]{64}$/.test(previous)?previous:Array.from(crypto.getRandomValues(new Uint8Array(32)),v=>v.toString(16).padStart(2,'0')).join('')
 return {analytics:await checkoutAnalytics(request,env),actor,guestHash:await digest(token),client:await clientKey(env,request),cookie:`stall_cart=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000${new URL(env.AUTH_ORIGIN).protocol==='https:'?'; Secure':''}`}
}
function ownership(ctx:CartContext) {return ctx.actor?{sql:'owner_email=?',value:ctx.actor.email.toLowerCase()}:{sql:'owner_email IS NULL AND guest_hash=?',value:ctx.guestHash}}
// Reorders and merchant buy links have their own storefront entry points.
const storefrontCart = (owner:string) => `SELECT * FROM st_shop_carts WHERE ${owner} AND json_type(value_json,'$.source') IS NULL AND json_type(value_json,'$.reorder') IS NULL AND json_type(value_json,'$.recovery') IS NULL ORDER BY updated_at DESC,rowid DESC LIMIT 1`
async function storefront(env:Bindings,ctx:CartContext) {
 const own=ownership(ctx),latest=await env.DB.prepare(storefrontCart(own.sql)).bind(own.value).first<NativeCart>()
 // A paid basket is finished. The next visit starts with an empty one; a store credit basket still leads to its receipt.
 const paid=!!latest?.order_id&&!!await env.DB.prepare("SELECT 1 FROM st_orders WHERE id=? AND json_type(value_json,'$.payment')='object' AND json_extract(value_json,'$.payment.source') IS NOT 'store_credit'").bind(latest.order_id).first()
 const row=paid?null:latest
 const accountEmail=ctx.actor?.email.toLowerCase()
 if(ctx.actor)await customerCommit(env,ctx.actor)
 const guest=accountEmail?await env.DB.prepare(storefrontCart("owner_email IS NULL AND guest_hash=? AND checkout_key IS NULL AND json_extract(value_json,'$.customerEmail')=?")).bind(ctx.guestHash,accountEmail).first<NativeCart>():null
 return {cart:row?cartPublic(row):null,accountEmail,guest:guest?{id:guest.id,revision:guest.revision}:null,
  resumeToken:row?.checkout_key&&!row.checkout_key.startsWith('restored:')&&row.checkout_intent?row.review_digest:null}
}
export async function cartRead(env:Bindings,ctx:CartContext,id?:string):Promise<NativeCart|null> {
 // A signed-in browser may also hold an explicitly selected guest cart. Only
 // its existing HttpOnly capability can choose that separate guest context.
 if(id&&ctx.actor) {
  const guest=await env.DB.prepare('SELECT * FROM st_shop_carts WHERE id=? AND owner_email IS NULL AND guest_hash=?').bind(id,ctx.guestHash).first<NativeCart>()
  if(guest){ctx.actor=null;return guest}
 }
 const own=ownership(ctx),r=await env.DB.prepare(`SELECT * FROM st_shop_carts WHERE ${own.sql}${id?' AND id=?':''} ORDER BY updated_at DESC,rowid DESC LIMIT 1`).bind(own.value,...(id?[id]:[])).first<NativeCart>()
 if(id&&!r)fail('NOT_FOUND','Cart not found.',404)
 if(ctx.actor)await customerCommit(env,ctx.actor)
 return r
}
export async function cartWrite(env:Bindings,ctx:CartContext,statements:D1PreparedStatement[]) {if(ctx.actor)await customerCommit(env,ctx.actor,statements);else await env.DB.batch([...statements,env.DB.prepare('DELETE FROM st_guard')])}
function selection(value:any):Selected[] {if(Array.isArray(value)&&!value.length)return [];return selectLines(value)}
export async function cartCreate(env:Bindings,ctx:CartContext,value:any,guards:D1PreparedStatement[]=[],after?:(id:string,revision:string)=>D1PreparedStatement[]) {
 // A browser without a cart cookie counts by its address, like every other public door.
 await rate(env,'new-cart:'+ctx.client,30)
 const id=crypto.randomUUID(),stamp=new Date().toISOString(),revision=crypto.randomUUID()
 await cartWrite(env,ctx,[...guards,env.DB.prepare('INSERT INTO st_shop_carts VALUES(?,?,?,?,?,?,NULL,NULL,NULL,NULL)').bind(id,ctx.actor?.email.toLowerCase()??null,ctx.actor?null:ctx.guestHash,revision,JSON.stringify(value),stamp),...(after?.(id,revision)??[]),env.DB.prepare('INSERT INTO st_audit VALUES(?,?,?,?,?)').bind(crypto.randomUUID(),id,ctx.actor?'customer:'+ctx.actor.id:'guest','cart.created',stamp)])
 return (await cartRead(env,ctx,id))!
}
async function save(env:Bindings,ctx:CartContext,p:any,storefrontOnly=false) {
 if(Object.keys(p).some(k=>!['cartId','revision','lines','customerEmail','shopper','shipping','promotionCode','taxQuoteId','taxTotalCents','source','storefront','reminderPolicyVersion','paymentMethod'].includes(k)))fail('INPUT','Use the supported cart fields only.',400)
 const requested=p.cartId?await cartRead(env,ctx,text(p.cartId,'Cart ID',100)):null
 if(requested&&(requested.revision!==p.revision||requested.checkout_key))fail('CART_LOCKED','Cart changed or checkout already started. Review or copy it before changing it.')
 if(p.source&&!requested)fail('INPUT','Open a merchant checkout link to set its channel.',400)
 const verified=ctx.actor?.email.toLowerCase(),address=p.customerEmail?email(p.customerEmail):verified??''
 const lines=selection(p.lines??[])
 const previous=requested??(p.storefront===true&&verified===address&&lines.length
  ? await findReminderCart(env,address,lines) : null)
 const old=previous?JSON.parse(previous.value_json):{}
 const storefront=previous?old.storefront===true:p.storefront===true
 if(verified&&address!==verified)fail('CUSTOMER_AUTH','An account checkout uses only its verified mailbox.',403)
 if(p.paymentMethod!==undefined&&p.paymentMethod!=='store_credit'&&p.paymentMethod!=='bank_transfer')fail('INPUT','Choose a supported payment method.',400)
 if(p.paymentMethod==='store_credit'&&!ctx.actor)fail('CUSTOMER_AUTH','Sign in with your verified mailbox to pay with store credit.',403)
 const {source,reorder:lineage,recovery}=old
 if(p.paymentMethod==='bank_transfer'&&(!storefrontOnly||source||lineage||recovery))fail('INPUT','Choose bank transfer through the shop basket.',400)
 if(p.reminderPolicyVersion!==undefined&&(!(storefront||storefrontOnly)||!lines.length))fail('INPUT','Choose a storefront basket before requesting a reminder.',400)
 const reminder=p.reminderPolicyVersion===undefined?undefined:await prepareReminder(env,ctx,address,p.reminderPolicyVersion,lines)
 const value={...(p.paymentMethod?{paymentMethod:p.paymentMethod}:{}),...(storefront?{storefront}:{}),...(source?{source}:{}),...(lineage?{reorder:lineage}:{}),...(recovery?{recovery}:{}),...(p.taxQuoteId?{taxQuoteId:text(p.taxQuoteId,'Tax quote ID',36),taxTotalCents:integer(p.taxTotalCents,'Tax-inclusive total cents',50,99999999)}:{}),lines,customerEmail:address,...(p.shopper!==undefined?{shopper:p.shopper}:{}),...(p.shipping!==undefined?{shipping:p.shipping}:{}),...(p.promotionCode!==undefined?{promotionCode:promotionCode(p.promotionCode)}:{})}
 if(JSON.stringify(value).length>40000)fail('INPUT','This cart holds too much text. Shorten the notes or the personalization.',400)
 const own=ownership(ctx)
 if(!previous) {
  // A stale tab must not replace an editable basket or hide an unresolved Stripe checkout.
  // An already placed manual transfer order has its own instructions and lifecycle.
  const guards=storefrontOnly?[env.DB.prepare(`INSERT INTO st_guard(value) SELECT CASE WHEN EXISTS(
   SELECT 1 FROM (${storefrontCart(own.sql)}) c WHERE checkout_key IS NULL OR NOT EXISTS(
    SELECT 1 FROM st_orders o WHERE o.id=c.order_id AND
     (json_type(o.value_json,'$.payment')='object' OR json_extract(o.value_json,'$.bankTransfer')=1)
   )
  ) THEN 0 ELSE 1 END`).bind(own.value)]:[]
  return cartPublic(await cartCreate(env,ctx,value,guards,reminder))
 }
 const revision=crypto.randomUUID()
 const carryReminder=old.customerEmail===address&&JSON.stringify(old.lines)===JSON.stringify(lines)
  ? [env.DB.prepare('UPDATE st_cart_recovery SET cart_revision=? WHERE cart_id=? AND cart_revision=?').bind(revision,previous.id,previous.revision)]
  : []
 await cartWrite(env,ctx,[env.DB.prepare(`UPDATE st_shop_carts SET value_json=?,revision=?,updated_at=?,review_digest=NULL WHERE id=? AND revision=? AND checkout_key IS NULL AND ${own.sql}`).bind(JSON.stringify(value),revision,new Date().toISOString(),previous.id,previous.revision,own.value),changed(env.DB),...(reminder?.(previous.id,revision)??carryReminder)])
 return cartPublic((await cartRead(env,ctx,previous.id))!)
}

export async function cartQuote(env:Bindings,ctx:CartContext,row:NativeCart) {
 const value=JSON.parse(row.value_json)
 if(['checkout_link','buy_button'].includes(value.source?.channel))await activeBuyLink(env,value.source.id)
 const selected=selectLines(value.lines),customerEmail=ctx.actor?.email.toLowerCase()??email(value.customerEmail),details=await shopperDetails(env.DB,value.shopper)
 const verified=ctx.actor?.email.toLowerCase()===customerEmail?customerEmail:undefined
 const address=details?.address,shipping={...(value.shipping??{}),...(address&&delivers(address.country)?{country:address.country,postalCode:address.postal_code}:{})}
 const priced=await priceSelection(env,selected,undefined,shipping)
 if(priced.shipping.service.kind!=='digital') {
  if(!value.storefront&&!address&&priced.shipping.service.kind!=='pickup')fail('ADDRESS_REQUIRED','Choose a native delivery address before checkout review.',400)
  if(address&&!delivers(address.country))fail('DESTINATION_UNAVAILABLE',`This shop’s current checkout serves ${adjectives(shipsTo,'and')} delivery only. Your ${countryName(address.country)==='Canada'?'Canadian ':''}address and basket are preserved.`,400)
 }
 if(value.paymentMethod&&value.paymentMethod!=='stripe'&&priced.lines.some(line=>line.digitalFile))
  fail('DIGITAL_CHECKOUT','Digital files are delivered through verified Stripe checkout.',400)
 const promotion=await purchasePromotion(env,{...value,customerEmail},priced,verified,ctx.client)
 const tax=await checkoutTax(env,{taxQuoteId:value.taxQuoteId,expectedTotalCents:value.taxTotalCents},priced.lines,priced.shippingCents-(promotion?.snapshot.shippingDiscountCents??0),customerEmail,priced.shipping,promotion?.snapshot,verified)
 if(tax&&priced.shipping.service.kind!=='digital'&&details?.address&&tax.destinationHash!==await taxDestinationHash(env,details.address))fail('TAX_ADDRESS','Calculate tax for this exact delivery address before reviewing checkout.')
 const totalCents=tax?.totalCents??(priced.totalCents-(promotion?.discountCents??0))
 let credit
 if(value.paymentMethod==='store_credit') {
  if(shopCurrency!=='usd')fail('CREDIT_UNAVAILABLE',`Store credit is kept in US dollars and cannot pay an order in ${currencyCode}.`)
  if(!ctx.actor)fail('CUSTOMER_AUTH','Sign in with your verified mailbox to pay with store credit.',403)
  credit=await creditBalance(env.DB,customerEmail)
  if(!credit||totalCents<=0||credit.creditCents<totalCents)fail('CREDIT_INSUFFICIENT','Your store credit must cover the full order total.')
 }
 const bankTransfer=value.paymentMethod==='bank_transfer'
 if(bankTransfer&&!await bankTransferAvailable(env))fail('BANK_TRANSFER_UNAVAILABLE','Bank transfer is unavailable for this checkout.',409)
 const held=includedTaxTo(priced.shipping.country).includedTax
 const shopper=details?{...value.shopper,fieldsRevision:details.fieldsRevision}:undefined,review={cartId:row.id,revision:row.revision,customerEmail,lines:priced.lines,shipping:priced.shipping,subtotalCents:priced.totalCents-priced.shippingCents,discountCents:promotion?.discountCents??0,giftCardCents:0,giftCardsStatus:'not_available',shippingCents:priced.shippingCents,taxStatus:tax?'calculated':'no_tax_recorded',taxCents:tax?.taxCents??0,...(held?{includedTax:includedTaxLine(held,totalCents,cents=>money(cents))}:{}),totalCents,payableCents:credit?0:totalCents,...(bankTransfer?{paymentMethod:'bank_transfer' as const}:{}),shopper:details,promotion:promotion?.snapshot??null,...(credit?{storeCredit:{appliedCents:totalCents,remainingCents:credit.creditCents-totalCents}}:{})}
 return {review,credit,digest:await digest(JSON.stringify(credit?{review,credit}:review)),intent:{...(bankTransfer?{paymentMethod:'bank_transfer' as const}:{}),...(tax?{taxQuoteId:tax.quoteId}:{}),customerEmail,lines:selected,shipping:{service:priced.shipping.service.code,...(priced.shipping.country?{country:priced.shipping.country}:{}),postalCode:priced.shipping.postalCode,quote:priced.shipping.quote},...(shopper?{shopper}:{}),...(value.promotionCode?{promotionCode:value.promotionCode}:{})}}
}
async function review(env:Bindings,ctx:CartContext,p:any) {
 const row=(await cartRead(env,ctx,text(p.cartId,'Cart ID',100)))!
 if(row.revision!==p.revision||row.checkout_key)fail('CART_LOCKED','Review the current cart before payment.')
 const quoted=await cartQuote(env,ctx,row),own=ownership(ctx)
 if(p.expectedTotalCents!==undefined&&integer(p.expectedTotalCents,'Reviewed total cents',50,99999999)!==quoted.review.totalCents)fail('PRICE_CHANGED','The total changed. Refresh the shop and review the current total.')
 await cartWrite(env,ctx,[env.DB.prepare(`UPDATE st_shop_carts SET review_digest=? WHERE id=? AND revision=? AND checkout_key IS NULL AND ${own.sql}`).bind(quoted.digest,row.id,row.revision,own.value),changed(env.DB)])
 const lines=quoted.review.lines.map(({digitalFile,...line})=>({...line,...(digitalFile?{digital:true}:{})}))
 return {...cartPublic(row),review:{...quoted.review,lines},reviewToken:quoted.digest}
}
async function buy(env:Bindings,ctx:CartContext,p:any) {
 const row=(await cartRead(env,ctx,text(p.cartId,'Cart ID',100)))!,own=ownership(ctx)
 if(row.revision!==p.revision||!row.review_digest||row.review_digest!==p.reviewToken)fail('REVIEW_CHANGED','Review this exact current cart before payment.')
 if(row.checkout_key?.startsWith('restored:'))fail('RESTORED_CART','This restored cart has no spending authority. Copy its lines and review a new cart.')
 const value=JSON.parse(row.value_json),source=value.source
 const channel=source?.channel==='checkout_link'||source?.channel==='buy_button'?source.channel as 'checkout_link'|'buy_button':undefined
 if(value.paymentMethod==='store_credit') {
  const actor=ctx.actor
  if(!actor)fail('CUSTOMER_AUTH','Sign in with your verified mailbox to pay with store credit.',403)
  const key='credit:'+row.id
  const replay=async(current:NativeCart)=>{
   if(current.checkout_key!==key||!current.order_id||current.review_digest!==p.reviewToken)return null
   const order=await readOrder(env.DB,current.order_id)
   if(order.erasedAt||order.customerEmail!==actor.email.toLowerCase()||order.payment?.source!=='store_credit')fail('NOT_FOUND','Order not found.',404)
   await customerCommit(env,actor)
   return paidCheckoutResult(order)
  }
  if(row.checkout_key)return await replay(row)??fail('CART_LOCKED','Recover the existing checkout before continuing.')
  try {
   const quoted=await cartQuote(env,ctx,row)
   if(quoted.digest!==p.reviewToken||!quoted.credit)fail('REVIEW_CHANGED','The cart or store credit balance changed. Review again.')
   // Lock the cart only if the ledger debit, paid order and cart link commit.
   return await checkout(env,{...quoted.intent,expectedTotalCents:quoted.review.totalCents,idempotencyKey:row.id},{
    channel,check:async()=>{await cartRead(env,ctx,row.id)},statements:order=>[
     customerSessionGuard(env.DB,actor),
     env.DB.prepare(`UPDATE st_shop_carts SET checkout_key=?,order_id=? WHERE id=? AND revision=? AND review_digest=? AND checkout_key IS NULL AND ${own.sql}`)
      .bind(key,order.id,row.id,row.revision,quoted.digest,own.value),changed(env.DB)
    ]
   },undefined,actor.email.toLowerCase(),ctx.analytics,{...quoted.credit,actorId:actor.id})
  } catch(error) {
   const completed=await replay((await cartRead(env,ctx,row.id))!)
   if(completed)return completed
   throw error
  }
 }
 let intent:any
 if(!row.checkout_key) {
  const quoted=await cartQuote(env,ctx,row)
  if(quoted.digest!==p.reviewToken)fail('REVIEW_CHANGED','Products, stock, shipping, questions or totals changed. Your basket is preserved; review again.')
  const key=crypto.randomUUID();intent={...quoted.intent,expectedTotalCents:quoted.review.totalCents,idempotencyKey:key}
  await cartWrite(env,ctx,[env.DB.prepare(`UPDATE st_shop_carts SET checkout_key=?,checkout_intent=? WHERE id=? AND revision=? AND review_digest=? AND checkout_key IS NULL AND ${own.sql}`).bind(key,JSON.stringify(intent),row.id,row.revision,quoted.digest,own.value),changed(env.DB)])
 } else {if(!row.checkout_intent)fail('CART_LOCKED','Recover the existing checkout before continuing.');intent=JSON.parse(row.checkout_intent)}
 // A concurrent expiry and fresh review may already have replaced this lock.
 const key=intent.idempotencyKey
 const guard=()=>env.DB.prepare(`INSERT INTO st_guard(value) SELECT CASE WHEN EXISTS(SELECT 1 FROM st_shop_carts WHERE id=? AND revision=? AND checkout_key=? AND ${own.sql}) THEN 1 ELSE 0 END`).bind(row.id,row.revision,key,own.value)
 let result:Awaited<ReturnType<typeof checkout>>
 try {
  result=await checkout(env,intent,{channel,...(value.paymentMethod==='bank_transfer'&&!channel?{allowBankTransfer:true as const}:{}),check:async()=>{await cartRead(env,ctx,row.id)},statements:()=>[guard(),...(ctx.actor?[customerSessionGuard(env.DB,ctx.actor)]:[])]},ctx.actor?undefined:ctx.client,ctx.actor?.email.toLowerCase(),ctx.analytics)
 } catch(error) {
  // Stripe can only be called after the order commits. The order insert also
  // checks this cart lock, so a concurrent retry cannot spend after it clears.
  // An order whose payment page has ended can no longer be paid either.
  const checkoutKey=await digest(key)
  await cartWrite(env,ctx,[env.DB.prepare(`UPDATE st_shop_carts SET revision=?,review_digest=NULL,checkout_key=NULL,checkout_intent=NULL,order_id=NULL
   WHERE id=? AND revision=? AND checkout_key=? AND ${own.sql}
   AND NOT EXISTS(SELECT 1 FROM st_orders WHERE json_extract(value_json,'$.checkoutKey')=?
    AND (json_extract(value_json,'$.checkoutExpiredAt') IS NULL OR json_extract(value_json,'$.payment') IS NOT NULL))`)
   .bind(crypto.randomUUID(),row.id,row.revision,key,own.value,checkoutKey)])
  throw error
 }
 await cartWrite(env,ctx,[env.DB.prepare(`UPDATE st_shop_carts SET order_id=? WHERE id=? AND checkout_key=? AND ${own.sql}`).bind(result.orderId,row.id,key,own.value)])
 return result
}
async function claim(env:Bindings,ctx:CartContext,p:any,storefrontOnly=false) {
 if(!ctx.actor||p.confirm!==true)fail('CUSTOMER_AUTH','Sign in and explicitly confirm this guest cart handoff.',403)
 const row=await env.DB.prepare('SELECT * FROM st_shop_carts WHERE id=? AND guest_hash=? AND owner_email IS NULL').bind(text(p.cartId,'Cart ID',100),ctx.guestHash).first<NativeCart>()
 if(!row||row.revision!==p.revision||row.checkout_key)fail('NOT_FOUND','A current uncommitted guest cart was not found.',404)
 const value=JSON.parse(row.value_json),address=ctx.actor.email.toLowerCase()
 if(value.customerEmail!==address)fail('CUSTOMER_AUTH','The guest cart needs the same email as your verified account.',403)
 const accountBasket=storefrontCart('owner_email=?')
 const guards=storefrontOnly?[env.DB.prepare(`INSERT INTO st_guard(value) SELECT CASE WHEN EXISTS(SELECT 1 FROM (${accountBasket}) WHERE checkout_key IS NULL AND json_array_length(value_json,'$.lines')>0) THEN 0 ELSE 1 END`).bind(address)]:[]
 value.customerEmail=address
 await customerCommit(env,ctx.actor,[...guards,env.DB.prepare('UPDATE st_shop_carts SET owner_email=?,guest_hash=NULL,value_json=?,revision=?,review_digest=NULL,updated_at=? WHERE id=? AND owner_email IS NULL AND guest_hash=? AND revision=? AND checkout_key IS NULL').bind(address,JSON.stringify(value),crypto.randomUUID(),new Date().toISOString(),row.id,ctx.guestHash,row.revision),changed(env.DB),audit(env.DB,ctx.actor,row.id,'cart.claimed')]);return cartPublic((await cartRead(env,ctx,row.id))!)
}
export async function cartResponse(request:Request,env:Bindings):Promise<Response|null> {
 const url=new URL(request.url),path=url.pathname
 if(path==='/api/stall/checkout-fields') {
  if(request.method==='GET')return json(await checkoutFields(env.DB))
  if(request.method!=='POST')fail('METHOD','Use GET or POST.',405)
  const a=await current(request,env);if(request.headers.get('origin')!==env.AUTH_ORIGIN)fail('ORIGIN','Use this shop’s settings.',403);return json(await fieldSave(env,a,await input(request)))
 }
 if(path==='/api/stall/checkout-fields/report'&&request.method==='GET') {const a=await current(request,env);requireOwner(a);await live(env,a);return json(await fieldReport(env.DB,text(url.searchParams.get('field'),'Field',40)))}
 if(!['/api/stall/cart','/api/stall/cart/review','/api/stall/cart/checkout','/api/stall/cart/claim','/api/stall/cart/copy','/api/stall/cart/reorder','/api/stall/cart/recovery','/api/stall/cart/recovery/unsubscribe','/api/stall/cart/recovery/cancel'].includes(path))return null
 const ctx=await cartContext(request,env)
 const isRecovery=path.startsWith('/api/stall/cart/recovery')
 if(isRecovery&&request.method==='POST')await rate(env,'cart-recovery:'+ctx.client,30)
 else await rate(env,'native-cart:'+ctx.guestHash,120)
 if(request.method==='POST')await rate(env,'cart-changes:'+ctx.client,300)
 if(path==='/api/stall/cart/recovery'&&request.method==='GET')return json({reminder:await reminderOptions(env,ctx),canSignIn:!ctx.actor&&reminderMailEnabled(env)})
 const storefrontOnly=url.searchParams.get('storefront')==='1'
 if(path==='/api/stall/cart'&&request.method==='GET'&&storefrontOnly)return json(await storefront(env,ctx),ctx)
 if(path==='/api/stall/cart'&&request.method==='GET')return json({cart:await cartRead(env,ctx,url.searchParams.get('cartId')??undefined).then(r=>r?cartPublic(r):null)},ctx)
 const p=await input(request)
 if(path==='/api/stall/cart/recovery'&&request.method==='POST')return json(await restoreBasket(env,ctx,p.token),ctx)
 if(path==='/api/stall/cart/recovery/cancel'&&request.method==='POST')return json(await cancelPendingReminder(env,ctx))
 if(path==='/api/stall/cart/recovery/unsubscribe'&&request.method==='POST')return json(await unsubscribeReminder(env,p.token),ctx)
 if(path==='/api/stall/cart/reorder'&&request.method==='POST')return json(await reorder(env,ctx,p),ctx)
 if(path==='/api/stall/cart'&&request.method==='POST')return json({cart:await save(env,ctx,p,storefrontOnly)},ctx)
 if(path==='/api/stall/cart/review'&&request.method==='POST')return json(await review(env,ctx,p),ctx)
 if(path==='/api/stall/cart/checkout'&&request.method==='POST') {
  const result=await buy(env,ctx,p),response=json(result,ctx)
  for(const cookie of await checkoutReceiptCookies(env,result.orderId))response.headers.append('set-cookie',cookie)
  return response
 }
 if(path==='/api/stall/cart/claim'&&request.method==='POST')return json({cart:await claim(env,ctx,p,storefrontOnly)},ctx)
 if(path==='/api/stall/cart/copy'&&request.method==='POST') {const row=(await cartRead(env,ctx,text(p.cartId,'Cart ID',100)))!;return json({cart:cartPublic(await cartCreate(env,ctx,JSON.parse(row.value_json)))},ctx)}
 return fail('NOT_FOUND','Unknown cart operation.',404)
}
function requireOwner(a:Actor) {if(a.agent||!['owner','admin'].includes(a.role))fail('FORBIDDEN','Use the owner or administrator’s native session.',403)}
export function cartErasureStatements(db:D1Database,address:string) {return [db.prepare("DELETE FROM st_shop_carts WHERE owner_email=? OR lower(json_extract(value_json,'$.customerEmail'))=?").bind(address,address)]}
export async function cartBusinessRecords(db:D1Database) {
 const carts=await db.prepare('SELECT id,owner_email AS ownerEmail,revision,value_json,updated_at AS updatedAt,order_id AS orderId FROM st_shop_carts ORDER BY id').all<any>()
 return {carts:carts.results.map(({value_json,...r})=>({...r,value:JSON.parse(value_json)})),fields:await checkoutFields(db)}
}
