import type { Bindings } from '../../auth.server'
import type { TaxRefundAllocation } from './transactions'
import { fail,integer,type Order,type Refund } from '../model'
import { jurisdictions,type TaxItem,type TaxJurisdiction } from './commerce-provider'

export async function postTaxTransaction(env:Bindings,order:Order,result:any,kind:'sale'|'refund',lines:TaxItem[],shippingCents:number,shippingTaxCents:number,shippingJurisdictions:TaxJurisdiction[]) {
 const sign=kind==='sale'?1:-1,gross=lines.reduce((n,l)=>n+l.amount,0),taxable=lines.reduce((n,l)=>n+l.taxableCents,0),exempt=lines.reduce((n,l)=>n+l.exemptCents,0),tax=lines.reduce((n,l)=>n+l.taxCents,shippingTaxCents)
 if(gross<taxable+exempt||gross+shippingCents+tax!==Math.abs(result.observedTotalCents))fail('TAX_MISMATCH','The observed Tax posting does not reconcile.',502)
 const postedAt=integer(result.posted_at,'Provider tax posting timestamp',1,253402300799)
 const allocated=[...lines.flatMap(line=>line.jurisdictions),...shippingJurisdictions]
 const named=kind==='sale'?[]:jurisdictions([...result.line_items.data.flatMap((line:any)=>Array.isArray(line.tax_breakdown)?line.tax_breakdown:[]),...(Array.isArray(result.shipping_cost?.tax_breakdown)?result.shipping_cost.tax_breakdown:[])])
 // Stripe normally omits reversal jurisdiction detail: then the reviewed pro rata split of the original provider breakdown stands in and sums to the reversed tax.
 const observedJurisdictions=named.length&&named.reduce((n,j)=>n+j.amountCents,0)===tax?named:allocated
 const postingJurisdictions=observedJurisdictions.map(j=>({...j,amountCents:sign*j.amountCents,taxableCents:sign*j.taxableCents}))
 await env.DB.prepare('INSERT OR IGNORE INTO st_tax_postings(id,order_id,kind,occurred_at,destination_state,channel,gross_cents,taxable_cents,nontaxable_cents,exempt_cents,shipping_cents,tax_cents,amount_cents,calculation_id,original_transaction_id,jurisdictions_json) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').bind(result.id,order.id,kind,new Date(postedAt*1000).toISOString(),order.tax!.destination.state,'online',sign*gross,sign*taxable,sign*(gross-taxable-exempt),sign*exempt,sign*shippingCents,sign*tax,sign*(gross+shippingCents+tax),order.tax!.calculationId,kind==='refund'?order.tax!.transactionId:null,JSON.stringify(postingJurisdictions)).run()
}
/** A refund failed after its tax was taken back. What the sale counts again is an adjustment on the day Stripe recorded it. */
export async function postRestoredTax(env:Bindings,order:Order,result:any,{lines,shippingCents,shippingTaxCents,taxCents,shippingJurisdictions}:TaxRefundAllocation) {
 const sum=(key:'amount'|'taxableCents'|'exemptCents')=>lines.reduce((n,l)=>n+l[key],0),gross=sum('amount'),taxable=sum('taxableCents'),exempt=sum('exemptCents')
 const at=integer(result.posted_at,'Provider tax posting timestamp',1,253402300799)
 await env.DB.prepare("INSERT OR IGNORE INTO st_tax_postings(id,order_id,kind,occurred_at,destination_state,channel,gross_cents,taxable_cents,nontaxable_cents,exempt_cents,shipping_cents,tax_cents,amount_cents,calculation_id,original_transaction_id,jurisdictions_json) VALUES(?,?,'adjustment',?,?,'online',?,?,?,?,?,?,?,?,?,?)").bind(result.id,order.id,new Date(at*1000).toISOString(),order.tax!.destination.state,gross,taxable,gross-taxable-exempt,exempt,shippingCents,taxCents,gross+shippingCents+taxCents,order.tax!.calculationId,order.tax!.transactionId,JSON.stringify([...lines.flatMap(line=>line.jurisdictions),...shippingJurisdictions])).run()
 if(lines.reduce((n,l)=>n+l.taxCents,shippingTaxCents)!==taxCents)fail('TAX_MISMATCH','The restored tax does not reconcile.',502)
}
/** The gift did not arrive: its adjustment is taken back. Answers nothing when none was posted. */
export async function undoGoodwillAdjustment(env:Bindings,refund:Refund) {
 const id='stall-goodwill-'+refund.id,undo=id+'-undo'
 await env.DB.prepare("INSERT OR IGNORE INTO st_tax_postings(id,order_id,kind,occurred_at,destination_state,channel,gross_cents,taxable_cents,nontaxable_cents,exempt_cents,shipping_cents,tax_cents,amount_cents,calculation_id,original_transaction_id,jurisdictions_json) SELECT ?,order_id,'adjustment',?,destination_state,channel,-gross_cents,0,-nontaxable_cents,0,0,0,-amount_cents,calculation_id,original_transaction_id,'[]' FROM st_tax_postings WHERE id=?").bind(undo,new Date(refund.failedAt!).toISOString(),id).run()
 return await env.DB.prepare('SELECT 1 FROM st_tax_postings WHERE id=?').bind(undo).first()?undo:undefined
}
/** Goodwill is money returned with no sales-tax effect: a zero-tax adjustment keeps the filing period's cash and tax columns reconciled. */
export async function postGoodwillAdjustment(env:Bindings,order:Order,refund:Refund) {
 if(!order.tax?.transactionId||!refund.startedAt)fail('TAX_RECOVERY','A goodwill adjustment needs the original recorded tax transaction and its approval time.')
 const amount=refund.amountCents
 await env.DB.prepare("INSERT OR IGNORE INTO st_tax_postings(id,order_id,kind,occurred_at,destination_state,channel,gross_cents,taxable_cents,nontaxable_cents,exempt_cents,shipping_cents,tax_cents,amount_cents,calculation_id,original_transaction_id,jurisdictions_json) VALUES(?,?,'adjustment',?,?,'online',?,0,?,0,0,0,?,?,?,'[]')").bind('stall-goodwill-'+refund.id,order.id,new Date(refund.startedAt).toISOString(),order.tax.destination.state,-amount,-amount,-amount,order.tax.calculationId,order.tax.transactionId).run()
}
