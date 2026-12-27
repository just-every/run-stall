import type { Bindings } from '../../auth.server'
import { email,fail,integer,Problem,text,type Line,type Order } from '../model'
import { priceSelection,selectLines } from '../order-selection'
import { promotionCode } from '../promotions/model'
import { purchasePromotion } from '../promotions/eligibility'
import { calculateTax } from './calculation'
import { readTaxConfiguration } from './configuration'
import { publicTaxCommerce,shopperTaxConsent,taxCommerceState } from './commerce'
import { taxAddress,requireTaxAccount,requireTaxMode,protectedTaxHash,taxDestinationHash,type TaxSnapshot } from './commerce-provider'
import { providerProblem,quoteAnswered,quoteFailed } from './quote-health'
import { stripeAccount,taxReadiness } from './readiness'

type QuoteRow={id:string;intent_hash:string;status:string;attempted_at:string|null;result_json:string|null;order_id:string|null;restored:number}
type Quoted=TaxSnapshot&{purchaseHash:string}
export const taxPurchaseHash=(env:Bindings,lines:Line[],shippingCents:number,customerEmail:string,shipping:unknown,promotion:unknown)=>protectedTaxHash(env,{lines,shippingCents,customerEmail,shipping,promotion:promotion??null})
/** A quote opens a payment page for an hour: a registration or rate that changes at Stripe does not change anything in Stall.
 * That page stays payable for up to 35 minutes, or a day when it sells files only, and the calculation must still hold when its payment is recorded. */
const payableUntil=(tax:Pick<TaxSnapshot,'expiresAt'|'quotedAt'>)=>Math.min(tax.expiresAt-25*3600,(tax.quotedAt??0)+3600)
const readQuote=(env:Bindings,id:string)=>env.DB.prepare('SELECT * FROM st_tax_quotes WHERE id=?').bind(id).first<QuoteRow>()
/** What the buyer reads when Stripe Tax gives no usable answer. The code stays, and the owner reads the reason in Settings. */
function buyerProblem(error:unknown):never {
 if(!providerProblem(error))throw error
 throw new Problem(error.code,error.code==='TAX_UNAVAILABLE'||error.code==='TAX_RESPONSE'
  ?'Sales tax could not be worked out just now, so this order can’t be paid yet. Nothing was charged. Try again in a minute.'
  :'This shop can’t work out sales tax for this order at the moment, so it can’t be paid yet. Nothing was charged. Contact the shop.',error.status)
}
/** Shared priced purchase boundary. Extended line cents and net shipping are fixed here. */
export async function quoteTax(env:Bindings,p:any,client:string,verifiedCustomerEmail?:string) {
 const mode=await taxCommerceState(env)
 if(mode.requiresReview)fail('TAX_CONFIGURATION','The shop is reviewing its sales tax settings, so it can’t take payments at the moment. Nothing was charged. Contact the shop.',503)
 if(!mode.enabled)fail('TAX_DISABLED','Taxed sales have not been separately enabled by the shop owner.',409)
 requireTaxAccount(env)
 if(p.consent!==shopperTaxConsent)fail('TAX_CONSENT','Review and accept the shopper tax data disclosure before requesting a quote.',400)
 const id=text(p.id,'Tax quote ID',36)
 if(!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(id))fail('INPUT','Use a random UUID for this tax quote.',400)
 const destination=taxAddress(p.destination),customerEmail=email(p.customerEmail),config=await readTaxConfiguration(env)
 const code=p.promotionCode===undefined?undefined:promotionCode(p.promotionCode),priced=await priceSelection(env,selectLines(p.lines),undefined,p.shipping)
 if(priced.shipping.service.kind==='pickup')fail('TAX_DESTINATION','Taxed pickup checkout is not supported. Choose delivery.',409)
 if(priced.shipping.postalCode&&priced.shipping.postalCode!==destination.postal_code.slice(0,5))fail('TAX_ADDRESS','The tax destination must match the reviewed shipping ZIP code.',409)
 const qualified=await purchasePromotion(env,{...p,customerEmail,promotionCode:code},priced,verifiedCustomerEmail,client)
 const shippingCents=priced.shippingCents-(qualified?.snapshot.shippingDiscountCents??0)
 try {
  if(!config.shipFrom||!config.revision)fail('TAX_CONFIGURATION','The owner must configure a complete ship-from address.',503)
  const lines=priced.lines.map((line,i)=>{
   const taxCode=config.categories.find(c=>c.sku===line.sku)?.taxCode
   if(!taxCode)fail('TAX_CONFIGURATION',`Give ${line.sku} a Stripe tax code in Tax settings.`,503)
   return {reference:'line-'+i,quantity:line.quantity,amount:integer(line.quantity*line.unitCents-(qualified?.snapshot.lineDiscounts?.find(l=>l.sku===line.sku)?.discountCents??0),'Extended line cents',0,99999999),taxCode,sku:line.sku}
  })
  const evidence=verifiedCustomerEmail===customerEmail?await env.DB.prepare('SELECT id,revision FROM st_tax_exemptions WHERE customer_email=? AND state=? AND revoked=0 AND restored=0 AND expires_on>=? ORDER BY reviewed_at DESC,id LIMIT 1').bind(customerEmail,destination.state,new Date().toISOString().slice(0,10)).first<{id:string;revision:string}>():null
  const exemption=evidence?{id:evidence.id,revision:evidence.revision}:undefined
  const purchaseHash=await taxPurchaseHash(env,priced.lines,shippingCents,customerEmail,priced.shipping,qualified?.snapshot),intentHash=await protectedTaxHash(env,{purchaseHash,destination,configRevision:config.revision,commerceRevision:mode.revision,exemption:exemption??null})
  const row=await readQuote(env,id)
  if(row&&(row.intent_hash!==intentHash||row.restored))fail('TAX_RECOVERY','This quote ID belongs to another purchase or a restored shop. Ask for the quote again with a new ID.')
  if(row?.status==='observed')return publicQuote(JSON.parse(row.result_json!))
  const readiness=await taxReadiness(env)
  if(readiness.accountId!==mode.accountId)fail('TAX_ACCOUNT','The connected Stripe account is not the one approved for taxed sales. Review taxed sales again in Settings.',503)
  if(!row)await env.DB.prepare("INSERT OR IGNORE INTO st_tax_quotes(id,intent_hash,config_revision,commerce_revision,status) VALUES(?,?,?,?,'prepared')").bind(id,intentHash,config.revision,mode.revision).run()
  // A calculation moves no money. One whose answer was lost is asked for again, under a key of its own: Stripe repeats a saved failure for the same key.
  const answer=await calculateTax(env,{quoteId:id,intentHash,key:'stall-sale-quote-'+id+(row?.attempted_at?'-'+crypto.randomUUID():''),destination,shipFrom:config.shipFrom,addressSource:priced.shipping.service.kind==='digital'?'billing':'shipping',shippingCents,lines,exempt:!!exemption,collecting:readiness.states.includes(destination.state)}).catch(async error=>{
   await env.DB.prepare("UPDATE st_tax_quotes SET status='uncertain',attempted_at=? WHERE id=? AND intent_hash=? AND status<>'observed'").bind(new Date().toISOString(),id,intentHash).run()
   throw error
  })
  const result:Quoted={quoteId:id,quotedAt:Math.floor(Date.now()/1000),configRevision:config.revision,commerceRevision:mode.revision!,accountId:mode.accountId!,destination:{state:destination.state,postal_code:destination.postal_code,country:'US'},destinationHash:await taxDestinationHash(env,destination),...answer,...(exemption?{exemption}:{}),purchaseHash}
  await env.DB.prepare("UPDATE st_tax_quotes SET status='observed',provider_id=?,attempted_at=?,result_json=? WHERE id=? AND intent_hash=? AND status<>'observed' AND restored=0").bind(result.calculationId,new Date().toISOString(),JSON.stringify(result),id,intentHash).run()
  // Two requests with one ID may both have asked Stripe. The buyer reviews the answer that was saved first.
  const saved=await readQuote(env,id)
  if(saved?.status!=='observed'||saved.intent_hash!==intentHash)fail('IDEMPOTENCY','This quote ID belongs to another purchase. Ask for the quote again with a new ID.')
  await quoteAnswered(env)
  return publicQuote(JSON.parse(saved.result_json!))
 } catch(error) {
  await quoteFailed(env,error)
  return buyerProblem(error)
 }
}
function publicQuote(result:TaxSnapshot) {
 const grouped=new Map<string,{level:string;name:string;country:string;state:string;ratePercent:string;amountCents:number}>()
 for(const entry of [...result.lines.flatMap(line=>line.jurisdictions),...result.shippingJurisdictions]) {
  const key=JSON.stringify([entry.level,entry.name,entry.country,entry.state,entry.ratePercent]),current=grouped.get(key)??{...entry,amountCents:0}
  current.amountCents+=entry.amountCents;grouped.set(key,current)
 }
 const jurisdictions=[...grouped.values()]
 return {quoteId:result.quoteId,calculationId:result.calculationId,state:result.destination.state,taxCents:result.taxCents,shippingTaxCents:result.shippingTaxCents,totalCents:result.totalCents,expiresAt:payableUntil(result),exempt:!!result.exemption,...(result.notCollecting?{notCollecting:true}:{}),jurisdictions,unallocatedTaxCents:result.taxCents-jurisdictions.reduce((sum,j)=>sum+j.amountCents,0)}
}
export async function checkoutTax(env:Bindings,p:any,lines:Line[],shippingCents:number,customerEmail:string,shipping:unknown,promotion:unknown,verifiedCustomerEmail?:string):Promise<TaxSnapshot|undefined> {
 const currentMode=await publicTaxCommerce(env)
 if(currentMode.requiresReview)fail('TAX_CONFIGURATION','The owner must review taxed sales in Settings before this shop can accept payments.',503)
 if(!currentMode.enabled) {if(p.taxQuoteId)fail('TAX_CHANGED','Tax sale authority changed. Review checkout again.');return undefined}
 if(typeof p.taxQuoteId!=='string')fail('TAX_QUOTE_REQUIRED','Review an address-level tax quote before paying. This checkout cannot bypass enabled tax.',409)
 const row=await readQuote(env,p.taxQuoteId)
 if(!row||row.status!=='observed'||row.restored||row.order_id)fail('TAX_QUOTE_REQUIRED','Obtain a current, unused tax quote for this purchase.')
 const result=JSON.parse(row.result_json!) as Quoted,config=await readTaxConfiguration(env),mode=await taxCommerceState(env)
 requireTaxMode(env,result)
 if(result.configRevision!==config.revision||result.commerceRevision!==mode.revision||payableUntil(result)<=Date.now()/1000||result.purchaseHash!==await taxPurchaseHash(env,lines,shippingCents,customerEmail,shipping,promotion))fail('TAX_CHANGED','The basket, identity, shipping, promotion, tax settings or quote expiry changed. Review a fresh tax quote.')
 if(result.exemption) {if(verifiedCustomerEmail!==customerEmail)fail('TAX_IDENTITY','Sign in with the proven customer email before using reviewed exemption evidence.',403);const current=await env.DB.prepare('SELECT id FROM st_tax_exemptions WHERE id=? AND revision=? AND customer_email=? AND state=? AND restored=0 AND revoked=0 AND expires_on>=?').bind(result.exemption.id,result.exemption.revision,customerEmail,result.destination.state,new Date().toISOString().slice(0,10)).first();if(!current)fail('TAX_CHANGED','Exemption evidence changed. Review a fresh tax quote.')}
 integer(p.expectedTotalCents,'Reviewed tax-inclusive total cents',50,99999999)
 if(p.expectedTotalCents!==result.totalCents)fail('PRICE_CHANGED','Review the exact tax-inclusive total before paying.')
 const {purchaseHash,...snapshot}=result
 return snapshot
}
/** Checked again right before Stripe opens the payment page: the owner may have changed the account or settings, or ended the exemption, since the quote. */
export async function requirePayableTax(env:Bindings,tax:TaxSnapshot) {
 requireTaxMode(env,tax)
 if(tax.exemption&&!await env.DB.prepare('SELECT 1 FROM st_tax_exemptions WHERE id=? AND revision=? AND restored=0 AND revoked=0 AND expires_on>=?').bind(tax.exemption.id,tax.exemption.revision,new Date().toISOString().slice(0,10)).first())fail('TAX_CHANGED','Exemption evidence changed. Review a fresh tax quote.')
 const [accountId,mode,config]=await Promise.all([stripeAccount(env),taxCommerceState(env),readTaxConfiguration(env)])
 if(accountId!==tax.accountId||!mode.enabled||mode.revision!==tax.commerceRevision||config.revision!==tax.configRevision||payableUntil(tax)<=Date.now()/1000)fail('TAX_CHANGED','The shop’s tax settings or the quote changed. Review a fresh quote before payment.')
}
/** Settings or exemption evidence can change during the account lookup. Check the
 * claimed quote and open order in the same UPDATE that permits the first send. */
export function taxPaymentGuard(order:Order) {
 const tax=order.tax
 if(!tax)return
 const exemption=tax.exemption
 return {
  sql:`?>unixepoch() AND EXISTS(
   SELECT 1 FROM st_tax_quotes q JOIN st_orders o ON o.id=q.order_id
   JOIN st_tax_commerce m ON m.id=1 AND m.revision=q.commerce_revision
   JOIN st_tax_configuration c ON c.id=1 AND c.revision=q.config_revision
   WHERE q.id=? AND q.order_id=? AND q.status='observed' AND q.restored=0 AND m.enabled=1 AND m.restored=0
    AND json_extract(o.value_json,'$.checkoutExpiredAt') IS NULL AND json_extract(o.value_json,'$.payment') IS NULL
  ) AND (? IS NULL OR EXISTS(
   SELECT 1 FROM st_tax_exemptions WHERE id=? AND revision=? AND customer_email=? AND state=?
    AND restored=0 AND revoked=0 AND expires_on>=date('now')
  ))`,
  values:[payableUntil(tax),tax.quoteId,order.id,exemption?.id??null,exemption?.id??null,exemption?.revision??null,order.customerEmail,tax.destination.state],
 }
}
/** Added to the order INSERT batch so a calculation can fund only one payment. */
export function claimTaxQuote(env:Bindings,order:Order) {
 const credit=order.payment?.source==='store_credit',tax=order.tax,db=env.DB
 if(!tax)return credit?[db.prepare(`INSERT INTO st_guard(value) SELECT CASE WHEN NOT EXISTS(
  SELECT 1 FROM st_tax_commerce WHERE id=1 AND (enabled=1 OR restored=1)
 ) THEN 1 ELSE 0 END`)]:[]
 const claim=db.prepare('UPDATE st_tax_quotes SET order_id=? WHERE id=? AND order_id IS NULL AND restored=0 AND EXISTS(SELECT 1 FROM st_tax_commerce WHERE id=1 AND enabled=1 AND restored=0 AND revision=st_tax_quotes.commerce_revision) AND EXISTS(SELECT 1 FROM st_tax_configuration WHERE id=1 AND revision=st_tax_quotes.config_revision)').bind(order.id,tax.quoteId)
 const statements=[claim,db.prepare('INSERT INTO st_guard(value) VALUES(changes())')]
 if(credit) {
  // Credit settles in this batch, so its final tax checks happen at this boundary.
  statements.push(db.prepare('INSERT INTO st_guard(value) SELECT CASE WHEN ?>unixepoch() THEN 1 ELSE 0 END').bind(payableUntil(tax)))
  if(tax.exemption)statements.push(db.prepare(`INSERT INTO st_guard(value) SELECT CASE WHEN EXISTS(
   SELECT 1 FROM st_tax_exemptions WHERE id=? AND revision=? AND customer_email=? AND state=?
   AND restored=0 AND revoked=0 AND expires_on>=date('now')
  ) THEN 1 ELSE 0 END`).bind(tax.exemption.id,tax.exemption.revision,order.customerEmail,tax.destination.state))
 }
 return statements
}
