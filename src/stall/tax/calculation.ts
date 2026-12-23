import type { Bindings } from '../../auth.server'
import { fail,integer } from '../model'
import { commerceCall,jurisdictions,nontaxableCode,taxLive,unpricedObligation,type TaxItem,type TaxSnapshot } from './commerce-provider'
import type { TaxAddress } from './configuration'

export type TaxLine=Pick<TaxItem,'reference'|'amount'|'quantity'|'taxCode'>&{sku?:string}
/** `collecting`: Stripe holds an active sales tax registration for the destination state. `at`: the moment whose tax rules apply, in seconds. */
export type TaxRequest={quoteId:string;intentHash:string;key:string;destination:TaxAddress;shipFrom:TaxAddress;addressSource:'billing'|'shipping';shippingCents:number;lines:TaxLine[];exempt:boolean;collecting:boolean;at?:number}
export type TaxAnswer=Pick<TaxSnapshot,'calculationId'|'live'|'notCollecting'|'taxCents'|'shippingTaxCents'|'totalCents'|'expiresAt'|'lines'|'shippingJurisdictions'>

const sameAddress=(actual:any,expected:any)=>['line1','line2','city','state','postal_code','country'].every(key=>(actual?.[key]??'')===(expected[key]??''))
/** Without a registration in the state Stripe answers not_collecting and no tax. With one, that answer means a gap in the setup. */
const unpriced=(entry:any,nontaxable:boolean,collecting:boolean)=>!collecting&&entry?.taxability_reason==='not_collecting'?entry.amount!==0:unpricedObligation(entry,nontaxable)

function calculatedLine(item:any,expected:TaxLine,{exempt,collecting}:TaxRequest):TaxItem {
 const entries=item.tax_breakdown
 if(item.amount!==expected.amount||item.quantity!==expected.quantity||item.tax_code!==expected.taxCode||item.tax_behavior!=='exclusive'||!Array.isArray(entries)||(collecting&&!entries.length))fail('TAX_MISMATCH','Stripe line evidence differs from the reviewed purchase.',502)
 if(entries.some((entry:any)=>unpriced(entry,expected.taxCode===nontaxableCode,collecting)))fail('TAX_CONFIGURATION','Stripe Tax does not cover one of these products in this state with the current registrations.',503)
 const taxCents=integer(item.amount_tax,'Line tax cents',0,99999999)
 if(entries.reduce((sum:number,entry:any)=>sum+integer(entry.amount,'Jurisdiction tax cents',0,99999999),0)!==taxCents)fail('TAX_RESPONSE','Stripe line tax breakdown does not reconcile.',502)
 const taxableCents=exempt?0:Math.max(0,...entries.map((entry:any)=>integer(entry.taxable_amount,'Taxable line cents',0,expected.amount)))
 return {...expected,taxCents,taxableCents,exemptCents:exempt?expected.amount:0,jurisdictions:jurisdictions(entries)}
}
function body(request:TaxRequest) {
 const {quoteId,intentHash,destination,shipFrom,addressSource,shippingCents,lines,exempt,at}=request
 const form=new URLSearchParams({currency:'usd','customer_details[address_source]':addressSource,'shipping_cost[amount]':String(shippingCents),'shipping_cost[tax_behavior]':'exclusive','expand[]':'line_items.data.tax_breakdown'})
 form.append('expand[]','shipping_cost.tax_breakdown')
 if(exempt)form.set('customer_details[taxability_override]','customer_exempt')
 if(at)form.set('tax_date',String(at))
 for(const [key,value] of Object.entries(destination))form.set(`customer_details[address][${key}]`,value)
 for(const [key,value] of Object.entries(shipFrom))form.set(`ship_from_details[address][${key}]`,value)
 lines.forEach((line,i)=>{
  for(const [key,value] of Object.entries({reference:line.reference,quantity:line.quantity,amount:line.amount,tax_code:line.taxCode,tax_behavior:'exclusive','metadata][stall_quote_id':quoteId,'metadata][stall_intent':intentHash}))form.set(`line_items[${i}][${key}]`,String(value))
 })
 return form
}
/** Asks Stripe Tax what a purchase owes. It moves no money, so an answer that was lost is simply asked for again. Every total is checked against the purchase. */
export async function calculateTax(env:Bindings,request:TaxRequest):Promise<TaxAnswer> {
 const {quoteId,intentHash,destination,shipFrom,addressSource,shippingCents,exempt,collecting}=request,live=taxLive(env)
 const value=await commerceCall(env,'/tax/calculations',body(request),request.key)
 if(typeof value.id!=='string'||!/^taxcalc_[A-Za-z0-9]+$/.test(value.id))fail('TAX_RESPONSE','Stripe omitted its calculation reference.',502)
 const returned=await commerceCall(env,'/tax/calculations/'+encodeURIComponent(value.id)+'/line_items?limit=100&expand[]=data.tax_breakdown')
 if(value.object!=='tax.calculation'||value.currency!=='usd'||value.livemode!==live||value.tax_amount_inclusive!==0||!Array.isArray(value.tax_breakdown)||!Array.isArray(returned.data)||returned.has_more!==false||returned.data.length!==request.lines.length)fail('TAX_RESPONSE','Stripe returned incomplete calculation evidence.',502)
 const shipping=value.shipping_cost,shippingEntries:any[]=shipping?.tax_breakdown??[]
 if(!sameAddress(value.customer_details?.address,destination)||!sameAddress(value.ship_from_details?.address,shipFrom)||value.customer_details?.address_source!==addressSource||shipping?.amount!==shippingCents||shipping?.tax_behavior!=='exclusive'||(value.customer_details?.taxability_override==='customer_exempt')!==exempt)fail('TAX_MISMATCH','Stripe calculated a different destination, exemption or shipping intent.',502)
 const lines=request.lines.map(line=>{
  const matches=returned.data.filter((item:any)=>item.reference===line.reference)
  if(matches.length!==1||matches[0].metadata?.stall_quote_id!==quoteId||matches[0].metadata?.stall_intent!==intentHash)fail('TAX_MISMATCH','Calculation lines belong to another tax intent.',502)
  return calculatedLine(matches[0],line,request)
 })
 const nontaxable=request.lines.some(line=>line.taxCode===nontaxableCode)
 if([...value.tax_breakdown,...shippingEntries].some((entry:any)=>unpriced(entry,nontaxable,collecting)))fail('TAX_CONFIGURATION','Stripe Tax cannot confirm complete coverage for this purchase in this state.',503)
 const shippingTaxCents=integer(shipping?.amount_tax,'Shipping tax cents',0,99999999),taxCents=integer(value.tax_amount_exclusive,'Tax cents',0,99999999)
 const net=request.lines.reduce((sum,line)=>sum+line.amount,shippingCents)
 if(lines.reduce((sum,line)=>sum+line.taxCents,shippingTaxCents)!==taxCents||value.amount_total!==net+taxCents)fail('TAX_RESPONSE','Stripe tax does not reconcile to exact merchandise and shipping.',502)
 return {calculationId:value.id,...(live?{live:true as const}:{}),...(!collecting&&!taxCents?{notCollecting:true as const}:{}),taxCents,shippingTaxCents,totalCents:value.amount_total,expiresAt:integer(value.expires_at,'Calculation expiry',1,Number.MAX_SAFE_INTEGER),lines,shippingJurisdictions:jurisdictions(shippingEntries)}
}
