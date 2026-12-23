import { currencyCode,shopCurrency } from '../market'
import type { Order } from '../model'
import type { Bindings } from '../../auth.server'
import { fail,integer,Problem,text } from '../model'
import { taxStates,type TaxAddress } from './configuration'

/** Stripe keeps live and test records apart. Only a live key charges real buyers. */
export const taxLive=(env:Bindings)=>/^(?:sk|rk)_live_/.test(env.STRIPE_SECRET_KEY??'')
export function requireTaxAccount(env:Bindings) {
 if(shopCurrency!=='usd')fail('TAX_CURRENCY',`Stripe Tax calculates US sales tax in US dollars. This shop sells in ${currencyCode}; keep taxed sales off.`,409)
 if(!env.STRIPE_SECRET_KEY)fail('TAX_CONFIGURATION','Connect Stripe in Settings → Provider connections before using Stripe Tax.',503)
}
/** An order's tax stays on the side of Stripe where it was calculated. */
export function requireTaxMode(env:Bindings,tax:Pick<TaxSnapshot,'live'>) {
 requireTaxAccount(env)
 if(!!tax.live!==taxLive(env))fail('TAX_MODE',`Stripe holds this order’s sales tax in ${tax.live?'live':'test'} mode, and the connected key is for ${tax.live?'test':'live'} mode. Reconnect the original key first.`,503)
}
/** Stripe answered and did not do this. `answered` is its HTTP status: with a refusal this request recorded nothing. Without any answer the result is unknown. */
export class TaxFailure extends Problem {
 constructor(code:string,message:string,public answered:number,public refusal?:string,status=503) { super(code,message,status) }
 get refused() { return this.answered>=400&&this.answered<500&&this.answered!==409 }
}
async function refused(response:Response):Promise<never> {
 const error=(await response.json().catch(()=>null) as {error?:{code?:unknown}}|null)?.error,refusal=typeof error?.code==='string'?error.code:undefined
 const failure=(code:string,message:string,status?:number)=>new TaxFailure(code,message,response.status,refusal,status)
 if(refusal==='customer_tax_location_invalid')throw failure('TAX_ADDRESS','Stripe Tax cannot place this delivery address. Check the street, city, state and ZIP code.',400)
 if([400,404].includes(response.status))throw failure('TAX_CONFIGURATION','Stripe Tax refused this request. Check the ship-from address, tax codes, head office and registrations at Stripe. No tax rate is assumed.')
 if([401,403].includes(response.status))throw failure('TAX_CREDENTIAL','Stripe refused Tax access. Check the connected account and that its key may read and write Tax.')
 throw failure('TAX_UNAVAILABLE','Stripe Tax could not confirm this request. No tax rate is assumed. Try again in a moment.')
}
export async function commerceCall(env:Bindings,path:string,form?:URLSearchParams,key?:string):Promise<any> {
 requireTaxAccount(env)
 let response:Response
 try {response=await fetch('https://api.stripe.com/v1'+path,{method:form?'POST':'GET',redirect:'manual',signal:AbortSignal.timeout(15000),headers:{authorization:`Bearer ${env.STRIPE_SECRET_KEY}`,'Stripe-Version':'2025-06-30.basil',...(form?{'content-type':'application/x-www-form-urlencoded'}:{}),...(key?{'Idempotency-Key':key}:{})},...(form?{body:form.toString()}:{})})}
 catch {return fail('TAX_UNAVAILABLE','Stripe Tax did not answer. No tax rate is assumed. Try again in a moment.',503)}
 if(!response.ok)return refused(response)
 try {return await response.json()}catch {return fail('TAX_RESPONSE','Stripe Tax returned an unreadable answer. No tax rate is assumed.',502)}
}
export function taxAddress(input:any):TaxAddress {
 if(input?.country!=='US')fail('TAX_ADDRESS','Tax checkout requires a complete US address.',400)
 const value={line1:text(input.line1,'Street address',200),...(input.line2?{line2:text(input.line2,'Address line 2',200)}:{}),city:text(input.city,'City',100),state:text(input.state,'State',2).toUpperCase(),postal_code:text(input.postal_code,'ZIP code',10),country:'US' as const}
 if(!taxStates.includes(value.state)||!/^\d{5}(?:-\d{4})?$/.test(value.postal_code))fail('TAX_ADDRESS','Use a US state and full ZIP code.',400)
 return value
}
export type TaxJurisdiction={level:'state'|'county'|'city'|'district';name:string;country:'US';state:string;ratePercent:string;amountCents:number;taxableCents:number}
export type TaxItem={reference:string;sku?:string;amount:number;taxCents:number;quantity:number;taxCode:string;taxableCents:number;exemptCents:number;providerLineId?:string;jurisdictions:TaxJurisdiction[]}
/** `live` is absent on an order whose tax was calculated in test mode. `notCollecting`: Stripe holds no active sales tax registration of this shop in the state. */
export type TaxSnapshot={quoteId:string;quotedAt?:number;calculationId:string;live?:true;notCollecting?:true;configRevision:string;commerceRevision:string;accountId:string;destination:Pick<TaxAddress,'state'|'postal_code'|'country'>;destinationHash:string;taxCents:number;shippingTaxCents:number;totalCents:number;expiresAt:number;lines:TaxItem[];shippingJurisdictions:TaxJurisdiction[];exemption?:{id:string;revision:string};transactionId?:string}
export function jurisdictions(entries:any[],sign=1):TaxJurisdiction[] {
 return entries.flatMap(entry=>{
  const j=entry.jurisdiction,rate=entry.tax_rate_details?.percentage_decimal
  if(entry.taxability_reason==='not_collecting'||!j||!['state','county','city','district'].includes(j.level)||typeof j.display_name!=='string'||!j.display_name.trim()||j.country!=='US'||!taxStates.includes(j.state)||typeof rate!=='string'||!/^\d+(?:\.\d+)?$/.test(rate))return []
  return [{level:j.level,name:j.display_name,country:'US' as const,state:j.state,ratePercent:rate,amountCents:sign*integer(Math.abs(entry.amount),'Jurisdiction tax cents',0,99999999),taxableCents:sign*integer(Math.abs(entry.taxable_amount),'Jurisdiction taxable cents',0,99999999)}]
 })
}
export const nontaxableCode='txcd_00000000'
/** Stripe labels a deliberately nontaxable line not_collecting with no taxable amount inside a registered state; any other unpriced obligation stays a refusal. */
export function unpricedObligation(entry:any,nontaxableLine:boolean) {
 return ['not_collecting','not_supported'].includes(entry?.taxability_reason)&&!(entry.taxability_reason==='not_collecting'&&nontaxableLine&&entry.amount===0&&entry.taxable_amount===0)
}

export async function protectedTaxHash(env:Bindings,value:unknown) {
 if(!env.SESSION_SECRET)fail('CONFIG','A session secret is required to protect tax intent.',503)
 const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(env.SESSION_SECRET),{name:'HMAC',hash:'SHA-256'},false,['sign'])
 return [...new Uint8Array(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(JSON.stringify(value))))].map(x=>x.toString(16).padStart(2,'0')).join('')
}
export function taxDestinationHash(env:Bindings,address:any) {return protectedTaxHash(env,['line1','line2','city','state','postal_code','country'].map(key=>String(address?.[key]??'').trim().toLowerCase()))}
export const paidTaxAddress=(order:Order)=>order.shipping?.service.kind==='digital'?order.taxBillingAddress:order.shippingDetails?.address
export const sameTaxDestination=async(env:Bindings,tax:TaxSnapshot,address:any)=>tax.destinationHash===await taxDestinationHash(env,address)
export function destinationChanged():never {return fail('TAX_DESTINATION_CHANGED','The address paid in Stripe differs from the one whose sales tax the buyer reviewed, and its tax is not known to be the same. Do not send this order. Refund the whole payment; the buyer checks out again for the new address.',409)}
