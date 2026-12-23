import { anAddress,countryPart,currencyWords,postalLabel,shipsTo,type Country } from './market'
import { includedTaxTo } from './included-tax'
import { placeValue } from './delivery-address'
import type { Bindings } from '../auth.server'
import { audit,changed,commit,digest,live } from './access'
import { actorLabel,email,fail,integer,Problem,requirePerson,requireSupplier,shopCurrency,text,type Actor,type Order,type ManualPayment } from './model'
import { businessTimeZone } from './preferences'
import { assertOriginalPier,pierOrigin } from './pier'
import { priceLines,priceSelection,selectLines } from './order-selection'
import { allocate } from './analytics/money'
import { stamp } from './customers/order-history'
import { inHistory,notInHistory,requireShopCurrency,sourceKey } from './source-orders'
import { readOrder,saveOrder } from './store'
import { staffPaymentLabel } from './payment-labels'
import { reservePaid } from './payments'
import { authorize } from './permissions'
import type { DraftValue, Invoice, InvoiceLink, OrderDraft } from './order-draft-model'
import { sendConfirmation } from './order-mail'
import { transferInstructions } from './bank-transfer'

type Recipient=Pick<DraftValue,'customerEmail'|'shippingDetails'>
type PaymentInput=Pick<ManualPayment,'method'|'receivedOn'|'amountCents'|'reference'>
type DraftRow={id:string;revision:string;value_json:string;invoice_expires_at:number|null;invoice_opened_at:number|null;order_id:string|null}
const draftColumns='id,revision,value_json,invoice_expires_at,invoice_opened_at,order_id'
const uuid='[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}'
const invoiceToken=new RegExp(`^(${uuid})\\.(${uuid})\\.(\\d{13})\\.([a-f0-9]{64})$`)

/** Match the original receipt on replay and leave stock recovery to the original Pier command. */
export async function recordBankTransfer(env:Bindings,actor:import('./model').Actor,p:any):Promise<Order> {
 requirePerson(actor);authorize(actor,'finance')
 const id=text(p.orderId,'Order'),revision=text(p.revision,'Order revision')
 let order=await readOrder(env.DB,id)
 if(!order.bankTransfer||order.erasedAt)
  fail('NOT_FOUND','Bank transfer order not found on this installation.',404)
 if(!order.payment&&(order.bankTransferArchived||!await transferInstructions(env.DB,id)))
  fail('BANK_TRANSFER_ARCHIVED','This restored order is historical. Record any outstanding receipt on the original installation.',409)
 // A fresh desk session can recover a recorded receipt without reading its private reference.
 if(p.amountCents===undefined&&p.receivedOn===undefined&&p.reference===undefined) {
  if(order.payment?.source!=='staff'||order.manualPayment?.method!=='bank_transfer'||order.manualPayment.amountCents!==order.totalCents)
   fail('PAYMENT','Record the exact bank transfer receipt before retrying the reservation.',409)
  if(order.revision!==revision) fail('CHANGED','Review the current order before retrying the reservation.')
  return reservePaid(env,order,actor)
 }
 const amountCents=integer(p.amountCents,'Payment amount cents',50,99999999)
 if(amountCents!==order.totalCents) fail('PAYMENT_AMOUNT','Record exactly the reviewed order total.',400)
 const receivedOn=order.payment?text(p.receivedOn,'Received date',10):(await paymentInput(env,{...p,method:'bank_transfer'},order.totalCents)).receivedOn
 const reference=p.reference?text(p.reference,'Payment reference',500):undefined
 const matches=(original:Order)=>original.payment?.source==='staff'&&original.manualPayment?.method==='bank_transfer'&&
  original.manualPayment.amountCents===amountCents&&original.manualPayment.receivedOn===receivedOn&&original.manualPayment.reference===reference
 if(order.payment) {
  if(!matches(order)) fail('PAYMENT_RECORDED','This order already has different payment evidence.')
 } else {
  if(order.revision!==revision) fail('CHANGED','Review the current order before recording payment.')
  const at=new Date().toISOString()
  const manualPayment:ManualPayment={label:staffPaymentLabel,method:'bank_transfer',amountCents,receivedOn,...(reference?{reference}:{}),by:actorLabel(actor),at}
  try {
   order=await saveOrder(env,{...order,status:'paid',payment:{source:'staff',label:staffPaymentLabel,paidAt:at},manualPayment},'payment.staff-recorded',actor)
  } catch(error) {
   order=await readOrder(env.DB,id)
   if(order.erasedAt||!matches(order)) throw error
   return reservePaid(env,order,actor)
  }
  order=await sendConfirmation(env,order)
 }
 return reservePaid(env,order,actor)
}
/** The shop stops waiting for a transfer. The order holds nothing any more, and a late receipt can still be recorded. */
export async function closeBankTransfer(env:Bindings,actor:Actor,p:any):Promise<Order> {
 requirePerson(actor);authorize(actor,'finance')
 const order=await readOrder(env.DB,text(p.orderId,'Order'))
 if(!order.bankTransfer||order.erasedAt) fail('NOT_FOUND','Bank transfer order not found on this installation.',404)
 if(order.payment) fail('PAYMENT_RECORDED','This order is paid. Cancel it to return the money.')
 if(order.revision!==text(p.revision,'Order revision')) fail('CHANGED','Review the current order before closing it.')
 if(order.checkoutExpiredAt) return order
 return saveOrder(env,{...order,checkoutExpiredAt:new Date().toISOString()},'bank-transfer.closed',actor,undefined,{before:[],after:()=>[env.DB.prepare("DELETE FROM st_promotion_allocations WHERE order_id=? AND status='reserved'").bind(order.id)]})
}

function recipient(p:any):Recipient {
 const customerEmail=email(p.customerEmail),name=text(p.name,'Customer name',200),address=p.address
 const {city,state,postal_code,country}=placeValue(address,shipsTo,{country:`Manual orders require ${anAddress(shipsTo,'shipping address')}.`,postal:postalLabel(address?.country)})
 const shippingDetails={name,address:{line1:text(address.line1,'Address line 1',200),line2:address.line2?text(address.line2,'Address line 2',200):'',city,state,postal_code,country}}
 return {customerEmail,shippingDetails}
}

async function paymentInput(env:Bindings,p:any,total:number):Promise<PaymentInput> {
 const method=p.method
 if(method!=='cash'&&method!=='check'&&method!=='bank_transfer'&&method!=='other') fail('INPUT','Choose cash, check, bank transfer or other.',400)
 const receivedOn=text(p.receivedOn,'Received date',10)
 if(!/^\d{4}-\d{2}-\d{2}$/.test(receivedOn)||!Number.isFinite(Date.parse(receivedOn))||new Date(receivedOn+'T00:00:00Z').toISOString().slice(0,10)!==receivedOn) fail('INPUT','Enter a valid received calendar date.',400)
 const timeZone=await businessTimeZone(env.DB)
 const today=new Intl.DateTimeFormat('en-CA',{timeZone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())
 if(receivedOn>today) fail('INPUT','Payment received date cannot be after today in the shop time zone.',400)
 const amountCents=integer(p.amountCents,'Payment amount cents',50,99999999)
 if(amountCents!==total) fail('PAYMENT_AMOUNT','Record exactly the reviewed order total.',400)
 const reference=p.reference?text(p.reference,'Payment reference',500):undefined
 return {method,receivedOn,amountCents,reference}
}

async function priceManual(env:Bindings,selection:ReturnType<typeof selectLines>,expectedTotalCents:number,shipping:unknown,to:{country:string;postal_code:string}) {
 const {read,...priced}=await priceSelection(env,selection,expectedTotalCents,{...(shipping&&typeof shipping==='object'?shipping:{}),country:to.country,postalCode:to.postal_code})
 if(priced.lines.some(line=>line.digitalFile)) fail('DIGITAL_CHECKOUT','Digital files are delivered through verified Stripe checkout.',400)
 if(priced.lines.some(line=>line.personalization?.some(answer=>answer.fileId))) fail('PERSONALIZATION','A file upload can be attached only through the shop’s own checkout.',400)
 return priced
}

function paidOrder(actor:Actor,details:Recipient&Pick<DraftValue,'lines'|'shippingCents'|'totalCents'|'shipping'|'pierOrigin'|'pierCustomerId'>,payment:PaymentInput,checkoutKey:string,requestDigest:string,draftId?:string):Order {
 const at=new Date().toISOString(),included=includedTaxTo(details.shippingDetails.address.country)
 return {id:crypto.randomUUID(),revision:crypto.randomUUID(),...details,...included,...(draftId?{draftId}:{}),channel:'manual',currency:shopCurrency,status:'paid',createdAt:at,requestDigest,checkoutKey,payment:{source:'staff',label:staffPaymentLabel,paidAt:at},manualPayment:{...payment,label:staffPaymentLabel,by:actorLabel(actor),at},...(included.includedTax?{}:{taxTreatment:'no_tax_recorded' as const}),refunds:[]}
}

function insertPaid(db:D1Database,actor:Actor,order:Order) {
 return [db.prepare('INSERT INTO st_orders VALUES(?,?,?)').bind(order.id,JSON.stringify(order),order.revision),audit(db,actor,order.id,'order.manual-created'),audit(db,actor,order.id,'payment.staff-recorded')]
}

async function resumePaid(db:D1Database,id:string,requestDigest:string) {
 const order=await readOrder(db,id)
 if(order.requestDigest!==requestDigest||order.erasedAt||order.channel!=='manual') fail('IDEMPOTENCY','This key already records a different or erased sale. Review the existing order.')
 return order
}

/** An order paid in another shop and still to be sent. It keeps the money, date and number the customer has.
 * One source order can exist here once, so repeating the same facts recovers the first record. */
async function moveOrder(env:Bindings,actor:Actor,p:any):Promise<Order> {
 const from=p.movedFrom
 if(!from||typeof from!=='object'||Array.isArray(from)||Object.keys(from).some(key=>!['system','recordId','placedAt','currency','shippingCents','discountCents','taxCents','shippingName','note','giftReceipt'].includes(key))) fail('INPUT','Use only the documented fields of an order that moves.',400)
 const ref={system:text(from.system,'Source system',100),recordId:text(from.recordId,'Source order number',200)}
 requireShopCurrency(from.currency,`${ref.system} order ${ref.recordId}`)
 const placedAt=stamp(from.placedAt),selection=selectLines(p.lines),{customerEmail,shippingDetails}=recipient(p)
 if(Date.parse(placedAt)>Date.now()) fail('INPUT','The order was placed in the future.',400)
 const paid=new Map<string,number>(p.lines.map((line:any)=>[text(line.sku,'SKU',100),integer(line.unitCents,'Price paid in cents',0,99999999)]))
 const [shippingCents,discountCents]=[[from.shippingCents,'Shipping cents'],[from.discountCents,'Discount cents']].map(([value,name])=>integer(value??0,name as string,0,99999999))
 // null, or no taxCents at all, says that how much tax the old shop took is not recorded.
 const taxCents=from.taxCents==null?null:integer(from.taxCents,'Tax cents',0,99999999)
 const goods=selection.map(line=>line.quantity*paid.get(line.sku)!),goodsCents=goods.reduce((sum,cents)=>sum+cents,0)
 const totalCents=integer(p.expectedTotalCents,'Total paid in cents',50,99999999)
 if(discountCents>goodsCents||goodsCents-discountCents+shippingCents+(taxCents??0)!==totalCents) fail('TOTAL_MISMATCH',`Order ${ref.recordId}: lines, shipping and tax, less the discount on the items, must equal the total paid.`,400)
 const note=from.note?text(from.note,'Order note',2000):undefined,shippingName=from.shippingName?text(from.shippingName,'Shipping service',80):'Shipping'
 // A gift leaves the prices off its packing slip, as it does for an order placed here.
 if(from.giftReceipt!==undefined&&typeof from.giftReceipt!=='boolean') fail('INPUT','Say true or false for the gift receipt.',400)
 const gift=from.giftReceipt?{giftReceipt:true}:{}
 const receivedOn=new Intl.DateTimeFormat('en-CA',{timeZone:await businessTimeZone(env.DB),year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(placedAt))
 const payment:PaymentInput={method:'other',receivedOn,amountCents:totalCents,reference:`${ref.system} ${ref.recordId}`}
 const checkoutKey=await digest('moved:'+sourceKey(ref))
 const factsDigest=(taxCents:number|null)=>digest(JSON.stringify({ref:sourceKey(ref),placedAt,lines:selection.map(line=>[line.sku,line.quantity,paid.get(line.sku)]),customerEmail,shippingDetails,shippingCents,discountCents,taxCents,totalCents,note,shippingName,...gift}))
 const requestDigest=await factsDigest(taxCents)
 const existing=()=>env.DB.prepare("SELECT id FROM st_orders WHERE json_extract(value_json,'$.checkoutKey')=?").bind(checkoutKey).first<{id:string}>()
 const prior=await existing()
 const recorded=async(id:string)=>{
  const order=await readOrder(env.DB,id)
  // Before 0.1.18 a US dollar shop recorded an unnamed tax as 0. Sending that order again still finds it.
  const same=order.requestDigest===requestDigest||from.taxCents===undefined&&order.requestDigest===await factsDigest(0)
  if(!same||order.erasedAt) fail('ORDER_MOVED',`${ref.system} order ${ref.recordId} is already here with different details. Review that order instead of recording it again.`)
  return order
 }
 if(prior) return reservePaid(env,await recorded(prior.id),actor)
 if(await inHistory(env.DB,ref)) fail('ORDER_IN_HISTORY',`${ref.recordId} is already in the imported order history, so it would count twice. History is for orders that are finished.`)
 const lines=(await priceLines(env,selection,true)).map(({addOnCents,...line})=>({...line,unitCents:paid.get(line.sku)!}))
 if(lines.some(line=>line.digitalFile)) fail('DIGITAL_CHECKOUT','Digital files are delivered through verified Stripe checkout.',400)
 const shares=allocate(discountCents,goods),lineDiscounts=selection.map((line,index)=>({sku:line.sku,discountCents:shares[index]}))
 // The old shop's own tax record stands. This shop's tax is not read into a price it never set.
 const {taxTreatment,includedTax,...base}=paidOrder(actor,{customerEmail,shippingDetails,lines,shippingCents,totalCents,pierOrigin:pierOrigin(env),pierCustomerId:env.PIER_CUSTOMER_ID!,
  shipping:{service:{code:'moved',name:shippingName,kind:'ship'},...countryPart(shippingDetails.address.country as Country),postalCode:shippingDetails.address.postal_code.slice(0,5),quote:requestDigest,profiles:[]}},payment,checkoutKey,requestDigest)
 let order:Order={...base,createdAt:placedAt,payment:{source:'staff',label:staffPaymentLabel,paidAt:placedAt},movedFrom:{...ref,discountCents,taxCents},...(taxCents?{}:{taxTreatment:'no_tax_recorded'}),
  ...(discountCents?{promotion:{id:'moved',revision:requestDigest,kind:'discounts',originalShippingCents:shippingCents,discountCents,lineDiscounts}}:{}),
  ...(note||from.giftReceipt?{shopper:{...(note?{note}:{}),...gift,answers:{},fieldLabels:{},fieldsRevision:'moved'}}:{})}
 try {await commit(env.DB,actor,[notInHistory(env.DB,ref),...insertPaid(env.DB,actor,order)])}
 catch(error) {
  const winner=await existing()
  if(!winner) throw error
  order=await recorded(winner.id)
 }
 return reservePaid(env,order,actor)
}

/** Already-paid sales only. A retry always recovers the original order and Pier command. */
export async function createManualOrder(env:Bindings,actor:Actor,p:any):Promise<Order> {
 requireSupplier(actor);requirePerson(actor)
 if(p.movedFrom!==undefined) return moveOrder(env,actor,p)
 const key=text(p.idempotencyKey,'Manual order idempotency key',100)
 if(!new RegExp(`^${uuid}$`,'i').test(key)) fail('INPUT','Retain a fresh random UUID when retrying this sale.',400)
 const selection=selectLines(p.lines),{customerEmail,shippingDetails}=recipient(p)
 const expectedTotalCents=integer(p.expectedTotalCents,'Reviewed total cents',50,99999999)
 const payment=await paymentInput(env,p,expectedTotalCents),checkoutKey=await digest('manual:'+key)
 // Keep the original fingerprint format so existing paid sales still replay.
 const requestDigest=await digest(JSON.stringify({selection,customerEmail,shippingDetails,expectedTotalCents,...payment,...(p.shipping!==undefined?{shipping:p.shipping}:{})}))
 const existing=()=>env.DB.prepare("SELECT id FROM st_orders WHERE json_extract(value_json,'$.checkoutKey')=?").bind(checkoutKey).first<{id:string}>()
 const prior=await existing()
 if(prior) return reservePaid(env,await resumePaid(env.DB,prior.id,requestDigest),actor)
 const priced=await priceManual(env,selection,expectedTotalCents,p.shipping,shippingDetails.address)
 let order=paidOrder(actor,{customerEmail,shippingDetails,...priced,pierOrigin:pierOrigin(env),pierCustomerId:env.PIER_CUSTOMER_ID!},payment,checkoutKey,requestDigest)
 try {await commit(env.DB,actor,insertPaid(env.DB,actor,order))}
 catch(error) {
  const winner=await existing()
  if(!winner) throw error
  order=await resumePaid(env.DB,winner.id,requestDigest)
 }
 return reservePaid(env,order,actor)
}

function staffDrafts(actor:Actor) {
 requireSupplier(actor);requirePerson(actor);authorize(actor,'finance')
}

/** A draft keeps the currency it was priced in, so its amounts are never taken for another one. */
function draftInShopCurrency({currency='usd'}:Pick<DraftValue,'currency'>) {
 if(currency!==shopCurrency) fail('CURRENCY_MISMATCH',`This draft is priced in ${currencyWords[currency]} and this shop sells in ${currencyWords[shopCurrency]}. Nothing is converted. Edit and save the draft to price it again.`)
}

function draftRecord(row:DraftRow):OrderDraft {
 const {customerEmail,shippingDetails,lines,shippingCents,shipping,totalCents,paymentInstructions,currency='usd'}=JSON.parse(row.value_json) as DraftValue
 const expires=row.invoice_expires_at
 return {customerEmail,shippingDetails,lines,shippingCents,shipping,totalCents,paymentInstructions,currency,id:row.id,revision:row.revision,orderId:row.order_id,invoiceExpiresAt:expires===null?null:new Date(expires).toISOString(),
  invoiceState:row.order_id?'paid':expires===null?'unshared':expires<=Date.now()?'expired':row.invoice_opened_at?'opened':'shared'}
}

export async function orderDraftRecords(db:D1Database) {
 const drafts=await db.prepare(`SELECT ${draftColumns} FROM st_order_drafts ORDER BY rowid DESC`).all<DraftRow>()
 return drafts.results.map(draftRecord)
}

export async function orderDrafts(env:Bindings,actor:Actor) {
 staffDrafts(actor)
 return orderDraftRecords(env.DB)
}

async function saveDraft(env:Bindings,actor:Actor,p:any) {
 if(Array.isArray(p.lines)&&p.lines.some((line:unknown)=>!line||typeof line!=='object'||Object.keys(line).some(key=>key!=='sku'&&key!=='quantity'))) fail('LINES','Draft lines use catalog SKUs and quantities.',400)
 const selection=selectLines(p.lines)
 const to=recipient(p),id=p.draftId===undefined?crypto.randomUUID():text(p.draftId,'Draft ID',100)
 const expected=integer(p.expectedTotalCents,'Reviewed total cents',50,99999999)
 const paymentInstructions=p.paymentInstructions===''||p.paymentInstructions===undefined?'':text(p.paymentInstructions,'Payment instructions',2000)
 const priced=await priceManual(env,selection,expected,p.shipping,to.shippingDetails.address)
 const value:DraftValue={...to,...priced,currency:shopCurrency,paymentInstructions,pierOrigin:pierOrigin(env),pierCustomerId:env.PIER_CUSTOMER_ID!}
 const revision=crypto.randomUUID(),saved=JSON.stringify(value),editing=p.draftId!==undefined
 const write=editing
  ? env.DB.prepare('UPDATE st_order_drafts SET revision=?,value_json=?,invoice_expires_at=NULL,invoice_opened_at=NULL WHERE id=? AND revision=? AND order_id IS NULL').bind(revision,saved,id,text(p.revision,'Draft revision',100))
  : env.DB.prepare('INSERT INTO st_order_drafts (id,revision,value_json) VALUES (?,?,?)').bind(id,revision,saved)
 await commit(env.DB,actor,[write,changed(env.DB),audit(env.DB,actor,id,editing?'order-draft.edited':'order-draft.created')])
 return draftRecord({id,revision,value_json:saved,invoice_expires_at:null,invoice_opened_at:null,order_id:null})
}

const encode=(value:string)=>new TextEncoder().encode(value)
async function invoiceKey(env:Bindings) {
 if(!env.SESSION_SECRET) fail('CONFIG','A session secret is required to protect invoice links.',503)
 return crypto.subtle.importKey('raw',encode(env.SESSION_SECRET),{name:'HMAC',hash:'SHA-256'},false,['sign','verify'])
}
const invoiceIntent=(env:Bindings,data:string)=>encode(`stall-invoice-v1\n${env.AUTH_ORIGIN}\n${data}`)

async function issueInvoice(env:Bindings,actor:Actor,row:DraftRow,p:any):Promise<InvoiceLink> {
 if(row.order_id) fail('INVOICE_PAID','Payment is already recorded for this draft.')
 const value:DraftValue=JSON.parse(row.value_json)
 draftInShopCurrency(value)
 if(!value.paymentInstructions) fail('INSTRUCTIONS','Save payment instructions on the draft before creating an invoice link.',400)
 const key=await invoiceKey(env),now=Date.now(),current=row.invoice_expires_at
 const expiresIn=integer(p.expiresInSeconds??604800,'Invoice lifetime seconds',1,604800)
 const expires=current!==null&&current>now?current:now+expiresIn*1000
 if(expires!==current) {
  const update=env.DB.prepare('UPDATE st_order_drafts SET invoice_expires_at=?,invoice_opened_at=NULL WHERE id=? AND revision=? AND order_id IS NULL AND (invoice_expires_at IS NULL OR invoice_expires_at<=?)').bind(expires,row.id,row.revision,now)
  await commit(env.DB,actor,[update,changed(env.DB),audit(env.DB,actor,row.id,'order-draft.invoice-issued')])
 } else await live(env,actor)
 const data=`${row.id}.${row.revision}.${expires}`
 const signature=[...new Uint8Array(await crypto.subtle.sign('HMAC',key,invoiceIntent(env,data)))].map(n=>n.toString(16).padStart(2,'0')).join('')
 return {url:new URL('/invoice#'+data+'.'+signature,env.AUTH_ORIGIN).href,expiresAt:new Date(expires).toISOString()}
}

/** The URL fragment is supplied in a header. Signed links can read one invoice revision only. */
export async function publicInvoice(env:Bindings,token:string|null):Promise<Invoice> {
 const match=token?.match(invoiceToken)
 if(!match) fail('NOT_FOUND','This invoice link is unavailable.',404)
 const [,id,revision,deadline,signature]=match
 const bytes=Uint8Array.from(signature.match(/../g)!,hex=>Number.parseInt(hex,16))
 if(!await crypto.subtle.verify('HMAC',await invoiceKey(env),bytes,invoiceIntent(env,`${id}.${revision}.${deadline}`))) fail('NOT_FOUND','This invoice link is unavailable.',404)
 const expires=Number(deadline),now=Date.now()
 // Mark a first open only while the signed revision is still payable.
 const opened=await env.DB.prepare(`UPDATE st_order_drafts SET invoice_opened_at=? WHERE id=? AND revision=? AND order_id IS NULL
  AND invoice_expires_at=? AND invoice_expires_at>? AND invoice_opened_at IS NULL RETURNING ${draftColumns}`).bind(now,id,revision,expires,now).first<DraftRow>()
 const row=opened??await env.DB.prepare(`SELECT ${draftColumns} FROM st_order_drafts WHERE id=?`).bind(id).first<DraftRow>()
 if(!row) fail('NOT_FOUND','This invoice link is unavailable.',404)
 if(row.revision!==revision) fail('INVOICE_UPDATED','This invoice was updated. Ask the shop for a new link before paying.')
 if(row.order_id) fail('INVOICE_PAID','Payment was recorded for this invoice. No further payment is due.')
 if(expires<=Date.now()||row.invoice_expires_at!==expires) fail('INVOICE_EXPIRED','This invoice link expired. Ask the shop for a new link before paying.',410)
 const value:DraftValue=JSON.parse(row.value_json)
 if((value.currency??'usd')!==shopCurrency) fail('INVOICE_UPDATED','The shop changed its currency after sending this invoice. Ask the shop for a new link before paying.')
 return {lines:value.lines.map(({sku,name,quantity,unitCents})=>({sku,name,quantity,unitCents})),
  shippingCents:value.shippingCents,totalCents:value.totalCents,paymentInstructions:value.paymentInstructions,expiresAt:new Date(expires).toISOString()}
}

async function recordDraftPayment(env:Bindings,actor:Actor,row:DraftRow,p:any) {
 const {paymentInstructions,...details}=JSON.parse(row.value_json) as DraftValue
 if(!row.order_id) draftInShopCurrency(details)
 const payment=await paymentInput(env,p,details.totalCents)
 const requestDigest=await digest(JSON.stringify({revision:row.revision,...payment}))
 let order:Order
 if(row.order_id) order=await resumePaid(env.DB,row.order_id,requestDigest)
 else {
  order=paidOrder(actor,details,payment,await digest('draft:'+row.id),requestDigest,row.id)
  assertOriginalPier(env,order)
  const close=env.DB.prepare('UPDATE st_order_drafts SET order_id=? WHERE id=? AND revision=? AND order_id IS NULL').bind(order.id,row.id,row.revision)
  try {await commit(env.DB,actor,[...insertPaid(env.DB,actor,order),close,changed(env.DB),audit(env.DB,actor,row.id,'order-draft.paid')])}
  catch(error) {
   const winner=await env.DB.prepare('SELECT order_id FROM st_order_drafts WHERE id=? AND revision=?').bind(row.id,row.revision).first<{order_id:string|null}>()
   if(!winner?.order_id) throw error
   order=await resumePaid(env.DB,winner.order_id,requestDigest)
  }
 }
 return reserveDraftOrder(env,actor,order)
}

async function reserveDraftOrder(env:Bindings,actor:Actor,order:Order) {
 try {return await reservePaid(env,order,actor)}
 catch(error) {
  if(error instanceof Problem) throw error
  // Concurrent successful Pier replays can race on the local order revision.
  const latest=await resumePaid(env.DB,order.id,order.requestDigest)
  if(!latest.reservation||latest.revision===order.revision) throw error
  await live(env,actor)
  return latest
 }
}

export async function draftOrderCommand(env:Bindings,actor:Actor,type:string,p:any) {
 staffDrafts(actor)
 if(type==='order.draft.save') return saveDraft(env,actor,p)
 const id=text(p.draftId,'Draft ID',100),revision=text(p.revision,'Draft revision',100)
 const draft=await env.DB.prepare(`SELECT ${draftColumns} FROM st_order_drafts WHERE id=?`).bind(id).first<DraftRow>()
 if(!draft) fail('NOT_FOUND','Draft order not found.',404)
 if(draft.revision!==revision) fail('CHANGED','The draft was edited. Open the current revision before continuing.')
 if(type==='order.draft.invoice') return issueInvoice(env,actor,draft,p)
 if(type==='order.draft.reserve') {
  if(!draft.order_id) fail('PAYMENT','Record the draft payment before retrying the stock reservation.')
  const order=await readOrder(env.DB,draft.order_id)
  if(order.draftId!==draft.id||order.payment?.source!=='staff'||order.erasedAt) fail('PAYMENT','The draft is missing its recorded payment.')
  if(order.status==='paid'&&!order.reservation) return reserveDraftOrder(env,actor,order)
  await live(env,actor)
  return order
 }
 return recordDraftPayment(env,actor,draft,p)
}
