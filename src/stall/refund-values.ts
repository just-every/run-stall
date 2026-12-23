import { refundedLineCents } from './promotions/paid-values'
import { refundTaxAllocation } from './tax/transactions-refunds'
import { fail, integer, text, type Order, type Refund, type RefundKind } from './model'

/** Pending money is already committed; failed/canceled attempts free its budget. */
export function refundValue(order: Order, input: any): Pick<Refund, 'kind'|'lines'|'amountCents'|'taxTreatment'|'accountingCategory'|'taxAllocation'> {
 const kind: RefundKind = input.kind ?? 'lines'
 if (!['lines', 'shipping', 'goodwill', 'address_change', 'cancellation'].includes(kind)) fail('REFUND_KIND', 'Choose purchased items, shipping, goodwill or a payment to a different address.', 400)
 const committed = order.refunds.filter(refund => ['pending', 'succeeded'].includes(refund.status))
 let lines: Refund['lines'] = [], amountCents: number
 if (kind === 'lines') {
  if (!Array.isArray(input.lines) || !input.lines.length || input.lines.length > order.lines.length) fail('LINES', 'Choose the items to refund.', 400)
  if (input.amountCents !== undefined) fail('INPUT', 'Item refunds are computed from purchased quantities.', 400)
  const seen = new Set<string>()
  lines = input.lines.map((line: any) => {
   const sku = text(line.sku, 'SKU', 100), quantity = integer(line.quantity, 'Refund quantity', 1, 1000)
   const source = order.lines.find(item => item.sku === sku)
   if (!source || seen.has(sku)) fail('LINES', 'Choose distinct products from this order.', 400)
   seen.add(sku)
   const refunded = committed.reduce((sum, refund) => sum + (refund.lines.find(item => item.sku === sku)?.quantity ?? 0), 0)
   if (refunded + quantity > source.quantity) fail('REFUND_LIMIT', 'The requested quantity exceeds the unrefunded purchase.')
   return { sku, quantity }
  })
  amountCents = lines.reduce((sum, line) => sum + refundedLineCents(order,line.sku,line.quantity), 0)
 } else if (kind === 'cancellation') {
  if (input.lines !== undefined || input.amountCents !== undefined) fail('INPUT', 'Refunding a cancellation returns the whole payment.', 400)
  if (committed.length) fail('REFUND_LIMIT', 'Part of this payment was already refunded. Settle the rest of this cancellation with a person.')
  lines = order.lines.map(({ sku, quantity }) => ({ sku, quantity }))
  amountCents = order.totalCents - (order.tax?.taxCents ?? order.movedFrom?.taxCents ?? 0)
 } else if (kind === 'address_change') {
  if ((input.lines !== undefined && (!Array.isArray(input.lines) || input.lines.length)) || input.amountCents !== undefined) fail('INPUT', 'Refunding a payment to a different address returns the whole payment.', 400)
  // Part of it may already be back with the buyer through Stripe itself.
  amountCents = order.totalCents - committed.reduce((sum, refund) => sum + refund.amountCents, 0)
  if (!order.tax || !order.payment || order.tax.transactionId || order.reservation || !amountCents || committed.some(refund => refund.status === 'pending')) fail('REFUND_KIND', 'Only an unfulfilled taxed payment with no recorded tax transaction can be refunded for a different address.', 409)
 } else {
  if (input.lines !== undefined && (!Array.isArray(input.lines) || input.lines.length)) fail('LINES', 'Shipping and goodwill refunds do not return purchased items.', 400)
  amountCents = integer(input.amountCents, 'Refund amount cents', 1, order.totalCents)
  if (kind === 'shipping') {
   const used = committed.filter(refund => refund.kind === 'shipping').reduce((sum, refund) => sum + (refund.taxAllocation?.shippingCents??refund.amountCents), 0)
   if (used + amountCents > (order.shippingCents ?? 0)) fail('REFUND_LIMIT', 'The shipping refund exceeds the unrefunded shipping paid.')
  }
 }
 // A lost parcel undoes the sale, so its sales tax always goes back with it.
 const takesShare = kind === 'goodwill' && !!order.tax && (input.taxShare === true || input.cause === 'lost_parcel')
 if (kind === 'goodwill' && order.tax && (input.taxUnchanged === true) === takesShare) fail('TAX_GOODWILL', 'Choose what happens to the recorded sales tax. taxShare: the amount includes its share of the tax and Stripe takes that share back, as for a lower price. taxUnchanged: the amount is a gift and the recorded tax stays. A lost parcel always takes its share back.', 400)
 const taxAllocation=refundTaxAllocation(order,{kind,lines,amountCents})
 amountCents+=taxAllocation?.taxCents??0
 if(amountCents===0)fail('NO_PAID_VALUE','These reward items have no refundable paid value. Record their return separately; no payment refund is needed.',409)
 if (committed.reduce((sum, refund) => sum + refund.amountCents, 0) + amountCents > order.totalCents) fail('REFUND_LIMIT', 'Refunds cannot exceed the paid amount.')
 const taxTreatment = taxAllocation ? 'original_tax_allocated' : kind === 'address_change' ? 'sale_never_recorded' : takesShare ? 'proportional_tax_reversed' : kind === 'goodwill' && order.tax ? 'goodwill_tax_unchanged' : 'no_tax_recorded'
 return { kind, lines, amountCents, taxTreatment,...(taxAllocation?{taxAllocation}:{}), accountingCategory: kind === 'lines' ? 'merchandise' : kind }
}
