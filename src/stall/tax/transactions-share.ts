import { fail,integer,type Order,type Refund } from '../model'
import type { TaxItem } from './commerce-provider'
import type { TaxRefundAllocation } from './transactions'
import { attribute,share } from './transactions-refunds'

/** Money went back for no particular item: a lost parcel, a price reduction or a refund made in Stripe. Stripe Tax takes the tax out of
 * that amount, in proportion to what is left on each line and on shipping, and Stall keeps the split Stripe answers with. */
export const shareTreatment='proportional_tax_reversed'
export function takenShare(order:Order,refund:Refund,result:any):TaxRefundAllocation {
 const tax=order.tax!,earlier=order.refunds.flatMap(r=>r.id!==refund.id&&r.taxReversalId&&!r.taxRestoredId&&r.taxAllocation?[r.taxAllocation]:[])
 const given=(value:unknown)=>integer(-Number(value??0)||0,'Reversed cents',0,99999999)
 const lines=(result.line_items.data as any[]).filter(actual=>actual.amount||actual.amount_tax).map((actual):TaxItem=>{
  const line=tax.lines.find(l=>l.providerLineId===actual.reversal?.original_line_item)
  if(!line)return fail('TAX_MISMATCH','Stripe reversed a line that this order does not have.',502)
  const amount=given(actual.amount),taxCents=given(actual.amount_tax),before=earlier.flatMap(a=>a.lines.filter(l=>l.reference===line.reference)),taken=before.reduce((n,l)=>n+l.amount,0)
  if(taken+amount>line.amount)fail('TAX_MISMATCH','Stripe reversed more than this order’s line held.',502)
  const part=(value:number)=>line.amount?share(value,taken,amount,line.amount):0
  return {...line,amount,quantity:0,taxCents,taxableCents:part(line.taxableCents),exemptCents:part(line.exemptCents),jurisdictions:attribute(taxCents,line.jurisdictions,before.map(l=>l.jurisdictions),j=>part(j.taxableCents))}
 })
 const shippingCents=given(result.shipping_cost?.amount),shippingTaxCents=given(result.shipping_cost?.amount_tax),shippingTaken=earlier.reduce((n,a)=>n+a.shippingCents,0),total=order.shippingCents??0
 if(shippingTaken+shippingCents>total)fail('TAX_MISMATCH','Stripe reversed more shipping than this order held.',502)
 return {lines,shippingCents,shippingTaxCents,taxCents:lines.reduce((n,l)=>n+l.taxCents,shippingTaxCents),shippingJurisdictions:attribute(shippingTaxCents,tax.shippingJurisdictions,earlier.map(a=>a.shippingJurisdictions),j=>total?share(j.taxableCents,shippingTaken,shippingCents,total):0)}
}
