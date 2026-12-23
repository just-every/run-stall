// Gives the whole payment back when the shop cannot send a paid order.
import { useState, type FormEvent } from 'react'
import { canceledOrder, shipmentStarted } from '../model'
import { money } from './api'
import type { Order, Run } from './types'

/** Paid, nothing sent or collected, and no money on its way back yet. */
export const cancelable = (order: Order) => !!order.payment && !order.erasedAt && !canceledOrder(order) && !shipmentStarted(order.shipment)
  && !order.pickup?.collection && order.status !== 'picked_up' && order.lines.some(line => !line.digitalFile) && !order.refunds.some(refund => ['pending', 'succeeded'].includes(refund.status))

export function CancelOrder({ order, busy, run }: { order: Order; busy: boolean; run: Run }) {
  const [explanation, setExplanation] = useState('')
  function cancel(event: FormEvent) {
    event.preventDefault()
    void run('order.cancel', { orderId: order.id, revision: order.revision, explanation })
  }
  return <form className="st-stack" aria-label="Cancel this order" onSubmit={cancel}>
    <p className="st-small">For an order you cannot send. It stops shipping and prepares a refund of the whole payment, {money(order.totalCents, order.currency)}, shipping included. You approve the money in the next step.</p>
    {order.reservation && <p className="st-small">Pier still holds these items for the order. Once you cancel the order there too, they are for sale again. If an item is broken, take its product off sale here first, then write it off in Pier.</p>}
    <label>Explanation the customer will read<textarea required maxLength={500} value={explanation} disabled={busy} onChange={event => setExplanation(event.target.value)} /></label>
    <p className="st-small">The customer sees it on their order page. Stall sends no email about it, so write to them yourself.</p>
    <button disabled={busy || !explanation.trim()}>Cancel order and prepare refund</button>
  </form>
}
