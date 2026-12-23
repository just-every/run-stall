import { netLineCents,refundedLineCents } from '../promotions/paid-values'
import { fail,type Order,type Refund } from '../model'
import type { TaxItem,TaxJurisdiction } from './commerce-provider'
import type { TaxRefundAllocation } from './transactions'

/** Cumulative rounding assigns the last cent to the final returned quantity. */
export function share(value:number,before:number,amount:number,total:number) {
 const rounded=(quantity:number)=>Number((2n*BigInt(value)*BigInt(quantity)+BigInt(total))/(2n*BigInt(total)))
 return rounded(before+amount)-rounded(before)
}
const same=(a:TaxJurisdiction,b:TaxJurisdiction)=>a.level===b.level&&a.name===b.name&&a.state===b.state&&a.ratePercent===b.ratePercent
/** Stripe's reversal names no jurisdiction, so the refund tax is split over the original sale's provider breakdown by what remains unreversed; the largest remainders take the odd cents and the last return clears every jurisdiction exactly. */
export function attribute(taxCents:number,original:TaxJurisdiction[],reversed:TaxJurisdiction[][],taxableCents:(j:TaxJurisdiction)=>number):TaxJurisdiction[] {
 const remaining=original.map(j=>j.amountCents-reversed.reduce((n,list)=>n+(list.find(r=>same(r,j))?.amountCents??0),0)),pool=remaining.reduce((n,v)=>n+v,0)
 if(!original.length||taxCents<=0||pool<taxCents)return []
 const floors=remaining.map(v=>Math.floor((taxCents*v)/pool)),order=remaining.map((v,i)=>({i,rest:taxCents*v%pool})).sort((a,b)=>b.rest-a.rest||a.i-b.i)
 for(let left=taxCents-floors.reduce((n,v)=>n+v,0),k=0;left>0;left--,k++)floors[order[k].i]++
 return original.flatMap((j,i)=>floors[i]>0?[{...j,amountCents:floors[i],taxableCents:taxableCents(j)}]:[])
}
/** The old shop's export has one tax amount for the whole order, so returned goods carry it back in proportion to their value. */
function movedTax(order:{promotion?:Order['promotion'];movedFrom?:Order['movedFrom'];lines:{sku:string;quantity:number;unitCents:number}[];refunds:Refund[]},refund:Pick<Refund,'kind'|'lines'|'amountCents'>):TaxRefundAllocation|undefined {
 const total=order.lines.reduce((sum,line)=>sum+netLineCents(order,line),0)
 if(order.movedFrom?.taxCents&&refund.kind==='cancellation')return {lines:[],shippingCents:0,shippingTaxCents:0,taxCents:order.movedFrom.taxCents,shippingJurisdictions:[]}
 if(!order.movedFrom?.taxCents||refund.kind!=='lines'||!total)return undefined
 const before=order.refunds.filter(r=>['pending','succeeded'].includes(r.status)&&r.kind==='lines').reduce((sum,r)=>sum+r.amountCents-(r.taxAllocation?.taxCents??0),0)
 return {lines:[],shippingCents:0,shippingTaxCents:0,taxCents:share(order.movedFrom.taxCents,before,refund.amountCents,total),shippingJurisdictions:[]}
}
export function refundTaxAllocation(order:{movedFrom?:Order['movedFrom'];promotion?:Order['promotion'];tax?:Order['tax'];lines:{sku:string;quantity:number;unitCents:number}[];shippingCents?:number|null;refunds:Refund[]},refund:Pick<Refund,'kind'|'lines'|'amountCents'>):TaxRefundAllocation|undefined {
 if(!order.tax)return movedTax(order,refund)
 if(refund.kind==='address_change')return undefined
 if(!order.tax.transactionId)fail('TAX_RECOVERY','Record the paid order’s original Stripe Tax transaction before preparing a refund.')
 if(refund.kind==='goodwill')return undefined
 const committed=order.refunds.filter(r=>['pending','succeeded'].includes(r.status))
 // A share that Stripe took out of an earlier refund has no goods with it, so quantities alone do not show what is left to give back.
 const shares=committed.filter(r=>r.taxTreatment==='proportional_tax_reversed')
 if(shares.some(r=>!r.taxAllocation))fail('TAX_RECOVERY','Stripe has not yet confirmed the sales tax of an earlier refund on this order. Stall keeps asking. Prepare this refund after that.')
 let shippingCents=0,shippingTaxCents=0,shippingJurisdictions:TaxJurisdiction[]=[],lines:TaxItem[]=[]
 if(refund.kind==='shipping'||(refund.kind==='cancellation'&&order.shippingCents)) {
  shippingCents=refund.kind==='shipping'?refund.amountCents:order.shippingCents!
  const before=committed.filter(r=>r.kind==='shipping').reduce((n,r)=>n+(r.taxAllocation?.shippingCents??r.amountCents),0),total=order.shippingCents??0
  if(!total||before+shippingCents>total)fail('REFUND_LIMIT','The shipping refund exceeds shipping paid.')
  shippingTaxCents=share(order.tax.shippingTaxCents,before,shippingCents,total)
  shippingJurisdictions=attribute(shippingTaxCents,order.tax.shippingJurisdictions,committed.map(r=>r.taxAllocation?.shippingJurisdictions??[]),j=>share(j.taxableCents,before,shippingCents,total))
 }
 if(refund.kind!=='shipping')lines=refund.lines.map(line=>{
  const source=order.lines.find(l=>l.sku===line.sku)!,index=order.lines.indexOf(source),tax=order.tax!.lines.find(l=>l.reference==='line-'+index)
  if(!tax?.providerLineId)fail('TAX_RECOVERY','Recover the original tax transaction’s purchased line references.')
  const before=committed.reduce((n,r)=>n+(r.lines.find(l=>l.sku===line.sku)?.quantity??0),0)
  const taxCents=share(tax.taxCents,before,line.quantity,source.quantity)
  return {...tax,amount:refundedLineCents(order,line.sku,line.quantity),quantity:line.quantity,taxCents,taxableCents:share(tax.taxableCents,before,line.quantity,source.quantity),exemptCents:share(tax.exemptCents,before,line.quantity,source.quantity),jurisdictions:attribute(taxCents,tax.jurisdictions,committed.map(r=>r.taxAllocation?.lines.find(l=>l.reference===tax.reference)?.jurisdictions??[]),j=>share(j.taxableCents,before,line.quantity,source.quantity))}
 })
 if(shares.length) {
  const spent=committed.flatMap(r=>r.taxAllocation?[r.taxAllocation]:[]),sum=(values:number[])=>values.reduce((n,v)=>n+v,0)
  const over=lines.some(line=>{
   const paid=order.tax!.lines.find(l=>l.reference===line.reference)!,before=spent.flatMap(a=>a.lines.filter(l=>l.reference===line.reference))
   return sum(before.map(l=>l.amount))+line.amount>paid.amount||sum(before.map(l=>l.taxCents))+line.taxCents>paid.taxCents
  })||sum(spent.map(a=>a.shippingCents))+shippingCents>(order.shippingCents??0)||sum(spent.map(a=>a.shippingTaxCents))+shippingTaxCents>order.tax.shippingTaxCents
  if(over)fail('REFUND_LIMIT','Part of this value and its sales tax already went back in an earlier refund. Refund what is left as goodwill that takes back its share of the tax.')
 }
 return {lines,shippingCents,shippingTaxCents,taxCents:lines.reduce((n,l)=>n+l.taxCents,shippingTaxCents),shippingJurisdictions}
}
