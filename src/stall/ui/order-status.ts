// How the desk sorts orders into its tabs and pills. Every label is the order's
// recorded state (src/stall/model.ts); nothing here changes an order.
import type { Order } from './types'
import { humanLabel } from './presentation'
import { addressUndecided } from '../address-change'
import { asksPierAgain, canceledOrder, customerName, disputeOf, refundedCents, unrecordedCents } from '../model'
import { money } from '../market'
import { mailNames, openNotices } from '../order-notices'
import { settledInStripe } from '../payment-labels'
import { pickupLabels, pickupSummary } from '../pickup'

export function unresolvedRefund(order: Order) {
  // A refund made in Stripe and recorded since settles the attempts before it. If that one failed later, it is the open one.
  const settled = order.refunds.findLastIndex(settledInStripe)
  return order.refunds.find(refund => refund.status === 'draft' || refund.status === 'pending')
    ?? order.refunds.slice(Math.max(0, settled)).find(refund => refund.returnCaseId
      ? (refund.status === 'failed' || refund.status === 'canceled') && refund === order.refunds.findLast(attempt => attempt.returnCaseId === refund.returnCaseId)
      : refund.status === 'failed' && !order.refunds.slice(order.refunds.indexOf(refund) + 1).some(later => !later.returnCaseId && later.status === 'succeeded'
        && later.kind === refund.kind && later.amountCents === refund.amountCents && JSON.stringify(later.lines) === JSON.stringify(refund.lines)))
}

const digitalOnly = (order: Order) => !order.lines.some(line => !line.digitalFile)
/** Its tax could not be recorded, so the whole payment went back. Nothing is left to do or send. */
export const wholePaymentBack = (order: Order) => order.refunds.some(refund => refund.kind === 'address_change' && refund.status === 'succeeded')
/** The sales tax Stripe does not hold yet, for the sale or for one of its refunds. */
export const openTax = (order: Order) => wholePaymentBack(order) ? undefined : order.taxOpen
/** Stripe can never record this sale's tax: only returning the whole payment settles the order. */
export const wholeRefundDue = (order: Order) => ['TAX_DESTINATION_CHANGED', 'TAX_NOT_RECORDED'].includes(openTax(order)?.code ?? '')
/** The owner names the transaction that Stripe holds. Stall asks again by itself for every other open tax. */
export const taxTransactionDue = (order: Order) => ['TAX_RECOVERY', 'TAX_MISMATCH'].includes(openTax(order)?.code ?? '')
const saleTaxPending = (order: Order) => order.status === 'paid' && !!order.tax && !order.tax.transactionId && !wholePaymentBack(order) && (digitalOnly(order) || !!openTax(order))

const addressToDecide = (order: Order) => ['paid', 'reserved', 'shortfall'].includes(order.status) && addressUndecided(order)
/** The buyer left or the time to pay ran out, so nothing more happens to this order. */
export const checkoutClosed = (order: Order) => !order.payment && !!order.checkoutExpiredAt
const atPayment = (order: Order) => ['awaiting_payment', 'checkout_pending'].includes(order.status) && !checkoutClosed(order)

/** What a person must do next with the money or the goods, or null. */
export function workNeeds(order: Order): string | null {
  if (disputeOf(order)) return disputeOf(order) === 'open' ? 'Bank dispute open' : 'Bank dispute lost'
  if (unrecordedCents(order)) return 'Refunded in Stripe'
  if (wholePaymentBack(order)) return null
  if (canceledOrder(order)) return taxTransactionDue(order) ? 'Sales tax pending' : null
  if (order.bankTransfer && !order.payment) return order.bankTransferArchived || checkoutClosed(order) ? null : 'Awaiting bank transfer'
  if (order.shipment?.status === 'partial') return 'Partly shipped'
  if (order.substitution?.status === 'accepted' && !order.shipment) return 'Replacement draft'
  if (order.substitution?.status === 'proposed') return 'Review replacement'
  if (order.status === 'shortfall') return 'Shortfall'
  if (order.shipment?.status === 'draft' && order.shipping?.service.kind !== 'pickup') return 'Shipping draft'
  if (order.shipment?.status === 'pending') return 'Shipping pending'
  if (order.pickup?.collection && !order.pickup.collection.completedAt) return 'Pickup dispatch pending'
  const refund = unresolvedRefund(order)
  if (refund) return `Refund ${refund.status}`
  if (saleTaxPending(order) || taxTransactionDue(order)) return 'Sales tax pending'
  if (addressToDecide(order)) return 'Check address'
  if (order.stripeRefunds?.length) return 'Refund failed'
  if (order.status === 'paid' && !digitalOnly(order)) return 'Not reserved'
  return null
}

/** The mail a person must look at: its result is not known, or it certainly did not go. */
export function mailNeeds(order: Order): string | null {
  const [entry] = openNotices(order), name = entry && mailNames[entry.notice]
  return entry ? `${name[0].toUpperCase()}${name.slice(1)} ${entry.status === 'unconfirmed' ? 'may not have arrived' : 'not sent'}` : null
}
/** What a person must do next, or null when the order needs nobody. */
export const needs = (order: Order) => workNeeds(order) ?? mailNeeds(order)

/** The draft a person can approve now (shipping or a refund), with who prepared it. */
export function draftOf(order: Order) {
  const shipment = order.shipment?.status === 'draft' && order.shipping?.service.kind !== 'pickup' ? order.shipment : undefined
  const refund = order.refunds.find(refund => refund.status === 'draft')
  return shipment ? { kind: 'shipment' as const, by: shipment.preparedBy } : refund ? { kind: 'refund' as const, by: refund.preparedBy, refund } : null
}
export const agentDrafted = (order: Order) => !!draftOf(order)?.by.startsWith('agent:') || (order.substitution?.status==='proposed'&&order.substitution.proposedBy.startsWith('agent:'))

/** True when reconcile has work to retry: payment, stock or sales tax not settled, or a provider result still pending. */
export const pendingWork = (order: Order) => order.substitution?.status !== 'accepted' && !(order.bankTransfer && !order.payment) && (atPayment(order) || order.status === 'shortfall' || (order.status === 'paid' && !digitalOnly(order) && !wholePaymentBack(order) && !wholeRefundDue(order)) || (order.status === 'reserved' && order.shipping?.service.kind !== 'pickup'))
  || (saleTaxPending(order) || !!openTax(order)) && !wholeRefundDue(order) || order.shipment?.status === 'pending' || order.refunds.some(refund => refund.status === 'pending')

export const orderTabs = [
  { id: 'needs', label: 'Needs action', counted: true, keep: (order: Order) => needs(order) !== null },
  { id: 'unfulfilled', label: 'Unfulfilled', counted: true, keep: (order: Order) => !canceledOrder(order) && !wholePaymentBack(order) && ['paid', 'reserved', 'shortfall'].includes(order.status) && !digitalOnly(order) },
  { id: 'pickup', label: 'Pickup queue', counted: true, keep: (order: Order) => !canceledOrder(order) && order.shipping?.service.kind === 'pickup' && ['paid', 'reserved', 'shortfall'].includes(order.status) && !['pending', 'partial', 'shipped'].includes(order.shipment?.status ?? '') },
  { id: 'shipped', label: 'Shipped', counted: false, keep: (order: Order) => order.status === 'shipped' },
  { id: 'refunds', label: 'Refunds', counted: false, keep: (order: Order) => order.refunds.length > 0 },
  { id: 'checkout', label: 'Awaiting payment', counted: false, keep: atPayment },
  { id: 'all', label: 'All', counted: false, keep: () => true },
] as const
export type OrderTab = typeof orderTabs[number]['id']

export type Tone = 'good' | 'need' | 'bad' | undefined
export function paymentPill(order: Order): [string, Tone] {
  if (!order.payment) return [checkoutClosed(order) ? 'Closed unpaid' : 'Unpaid', undefined]
  const refunded = refundedCents(order)
  return refunded >= order.totalCents ? ['Refunded', undefined] : refunded > 0 ? ['Partly refunded', undefined] : ['Paid', 'good']
}
export function fulfilmentPill(order: Order): [string, Tone] {
  if (canceledOrder(order)) return ['Canceled', undefined]
  if (wholePaymentBack(order)) return ['Not sent', undefined]
  const need = workNeeds(order)
  if (need) return [need, ['Refund failed', 'Refund canceled'].includes(need) ? 'bad' : 'need']
  const pickup = pickupSummary(order)
  if (pickup && order.payment) return [pickupLabels[pickup.status], pickup.status === 'picked_up' ? 'good' : undefined]
  return [order.payment ? humanLabel(order.status) : '—', undefined]
}
/** The carrier or service of a shipping reference ("USPS Ground Advantage 9400 …" gives "USPS Ground Advantage"). */
export const carrierOf = (reference: string) => reference.match(/^(.*?[A-Za-z])\s+[A-Z]{0,4}\d[\d\s-]*$/)?.[1] ?? reference
export const itemCount = (order: Order) => { const count = order.lines.reduce((sum, line) => sum + line.quantity, 0); return `${count} item${count === 1 ? '' : 's'}` }
/** Units Pier could not hold for each order line (by Pier item id). */
export function shortBy(order: Order): Record<string, { reserved: number; quantity: number }> {
  if (order.status !== 'shortfall' || !Array.isArray(order.reservation?.lines)) return {}
  return Object.fromEntries((order.reservation.lines as { itemId?: string; quantity?: string; reserved?: string }[])
    .filter(line => line.itemId && Number(line.reserved) < Number(line.quantity))
    .map(line => [line.itemId!, { reserved: Number(line.reserved), quantity: Number(line.quantity) }]))
}
export function matches(order: Order, query: string) {
  const q = query.trim().toLowerCase()
  if (!q) return true
  const address = order.shippingDetails?.address
  // The customer's mail gives the first eight characters, the desk shows four, Pier shows the whole ID.
  return [order.id.slice(0, 8), ...(order.id === q ? [order.id] : []), order.movedFrom?.recordId, order.customerEmail, customerName(order), address?.city, address?.state, order.shipment?.reference, ...order.lines.flatMap(line => [line.name, line.sku])]
    .some(value => value?.toLowerCase().includes(q))
}
/** Where the goods of a canceled order are, in Pier's own words when it refused. */
export const stockBack = (order: Order) => order.stockReturn?.status === 'returned' ? ' Pier has its stock back.'
  : order.stockReturn?.status === 'due' ? ' Pier has not answered yet. The shop asks it for the stock again every minute.'
  : order.stockReturn?.status === 'sent' ? ' Goods on this order have already left Pier, so Pier canceled nothing. A person in Pier cancels what is still waiting and records what comes back.'
  : order.reservation ? ' Release the stock Pier still holds for this order.' : ''
/** The order's next step, in one sentence. */
export function statusLine(order: Order) {
  if (disputeOf(order)) return `The customer’s bank took ${money(unrecordedCents(order), order.currency)} of this payment back. ${disputeOf(order) === 'open' ? 'Answer the dispute in Stripe before the date it names. Nothing can be sent or refunded from this order until it is closed.' : 'The dispute is lost. An owner or administrator records it here. Until then nothing can be sent or refunded from this order.'}`
  if (unrecordedCents(order)) return `Stripe shows ${money(unrecordedCents(order), order.currency)} refunded on this payment that this order does not have. Someone refunded it in Stripe itself. The reports already subtract it. An owner or administrator records here what it was for. Until then nothing can be sent or refunded from this order.`
  if (wholePaymentBack(order)) return 'The whole payment was returned because its sales tax could not be recorded. Nothing is left to send.'
  if (wholeRefundDue(order)) return 'Payment received, but its sales tax cannot be recorded. Do not send this order. Return the whole payment.'
  if (saleTaxPending(order)) return digitalOnly(order) ? 'Payment received. The buyer can download the files once Stripe holds this order’s sales tax.' : 'Payment received. Nothing can be sent until Stripe holds this order’s sales tax.'
  if (needs(order) === 'Sales tax pending') return 'Stripe does not hold the sales tax of a refund on this order yet.'
  if (!canceledOrder(order) && order.stockReturn?.status === 'sent' && order.shipment?.status === 'partial') return `The shop canceled this order.${stockBack(order)} Nothing was refunded. Use a return, or refund the items on the order.`
  return canceledOrder(order) ? `Canceled and refunded.${stockBack(order)}`
    : order.shipment?.status === 'partial' ? 'Part of this order has shipped. Prepare the next parcel here, or dispatch it in Pier and refresh Stall.'
    : order.substitution?.status === 'accepted' && !order.shipment ? 'The shopper accepted replacement goods. Review the replacement shipment draft.'
    : order.bankTransferArchived ? 'This restored order is historical. Record any outstanding receipt on the original installation.'
    : order.bankTransfer && !order.payment && order.checkoutExpiredAt ? 'Closed without a payment. If the transfer still arrives, record its receipt here.'
    : order.bankTransfer && !order.payment ? 'Awaiting bank transfer. Record receipt of the exact total before reserving stock.'
    : order.bankTransfer && order.status === 'paid' ? 'Receipt recorded. Retry the bank transfer reservation to confirm stock with Pier.'
    : order.bankTransfer && order.status === 'shortfall' ? 'Receipt recorded. When the goods are in Pier, open this order there under Sales orders and choose Reserve newly available stock. Then retry the bank transfer reservation.'
    : checkoutClosed(order) ? 'The payment page closed and no payment was taken. Its items are for sale again.'
    : order.status === 'awaiting_payment' || order.status === 'checkout_pending' ? 'Payment is not yet confirmed. Reconcile to check Stripe and stock reservation.'
    : order.status === 'shortfall' ? 'Payment received, but stock reservation has a shortfall. When the goods are in Pier, open this order there under Sales orders and choose Reserve newly available stock, then reconcile it here. Until then the shop offers them to everybody. If you cannot fill it, open More actions and cancel it to refund the customer.'
    : order.status === 'paid' && digitalOnly(order) ? 'Payment received. Downloads are delivered through the buyer’s order page.'
    : order.status === 'paid' && asksPierAgain(order) ?'Payment received. Pier has not set the stock aside yet. The shop sells these pieces to nobody else and asks Pier again every minute. Reconcile to ask now.'
    : order.status === 'paid' ? 'Payment received. Reconcile to complete or check the stock reservation.'
    : order.pickup?.collection?.completedAt ? 'The order has been collected.'
    : order.pickup?.collection ? 'Collection recorded. Retry the dispatch if Pier has not confirmed it.'
    : order.pickup ? 'The order is ready for the customer to collect.'
    : order.shipping?.service.kind === 'pickup' && order.status === 'reserved' ? 'Stock reserved. Set the items aside and mark the order ready for pickup.'
    : order.status === 'reserved' && addressUndecided(order) ? 'Stock reserved. The customer paid with another address than postage was worked out for. Decide under Delivery address before you send it.'
    : order.status === 'reserved' ? 'Stock reserved. Pick, pack and dispatch in Pier, or arrange delivery and prepare shipping here for a person to review.'
    : order.status === 'shipped' ? 'Shipping has been confirmed by Pier.' : 'Review the recorded provider state below.'
}
