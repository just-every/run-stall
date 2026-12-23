import { useState, type FormEvent } from 'react'
import { placeLine } from './presentation'
import type { Order, Run } from './types'

export const correctable = (order: Order) => !order.erasedAt && !order.pickup && !order.tax && ['paid', 'reserved', 'shortfall'].includes(order.status) &&
  (!order.shipping || order.shipping.service.kind === 'ship') && (!order.shipment || order.shipment.status === 'draft' && !order.shipment.dispatches?.length)

/** Mend a mistyped street before anything leaves. The server checks again what may still change. */
export function CorrectAddress({ order, busy, run }: { order: Order; busy: boolean; run: Run }) {
  const { name = '', address = {} } = order.shippingDetails ?? {}
  const [value, setValue] = useState({ name, line1: address.line1 ?? '', line2: address.line2 ?? '', city: address.city ?? '' })
  const field = (key: keyof typeof value, label: string, required = true) => <label>{label}<input required={required} maxLength={200} value={value[key]} disabled={busy} onChange={event => setValue({ ...value, [key]: event.target.value })} /></label>
  function submit(event: FormEvent) {
    event.preventDefault()
    void run('order.address.correct', { orderId: order.id, revision: order.revision, ...value })
  }
  return <details><summary>Correct the address</summary>
    <form className="st-stack" aria-label="Correct the delivery address" onSubmit={submit}>
      <p className="st-small">Anyone can write in a customer’s name. Confirm the change with {order.customerEmail ?? 'the customer'} first.</p>
      {field('name', 'Recipient')}{field('line1', 'Address line 1')}{field('line2', 'Address line 2', false)}{field('city', 'City')}
      <p className="st-small">{placeLine(address)} {address.postal_code} stays: postage was charged for it. For another state or postal code, refund the order and let the customer order again.</p>
      <div className="st-actions"><button className="st-secondary" disabled={busy}>Save corrected address</button></div>
    </form>
  </details>
}
