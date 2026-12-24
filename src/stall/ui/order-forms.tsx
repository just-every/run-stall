// The order panel's shipping and provider-recovery forms.
import { useState, type FormEvent } from 'react'
import type { Order, Run } from './types'
import { unrecordedRefunds, type Shipment, type ShipmentLine } from '../model'
import { refundedLineCents } from '../promotions/paid-values'
import { refundTaxAllocation } from '../tax/transactions-refunds'
import { money } from './api'
import { humanLabel, shortId } from './presentation'
import { SameTracking } from './same-tracking'

/** The sales tax that goes back with these goods. Nothing when Stall cannot work it out here: the server then refuses and says why. */
const taxOf = (order: Order, value: Parameters<typeof refundTaxAllocation>[1]) => { try { return refundTaxAllocation(order, value)?.taxCents ?? 0 } catch { return 0 } }
const units = 1_000_000
const lineUnits = (itemId: string, lines: ShipmentLine[]) => lines.reduce((sum, line) => line.itemId === itemId ? sum + Math.round(Number(line.quantity) * units) : sum, 0)
export const parcelQuantity = (itemId: string, lines: ShipmentLine[]) => lineUnits(itemId, lines) / units
export const remainingQuantity = (order: Order, line: Order['lines'][number]) => order.status === 'shipped' || !line.itemId ? 0 : (line.quantity * units - lineUnits(line.itemId, order.shipment?.dispatches?.flatMap(dispatch => dispatch.lines ?? []) ?? [])) / units

export function ShipForm({ order, orders, busy, run, initial, onCancel }: { order: Order; orders: Order[]; busy: boolean; run: Run; initial?: Shipment; onCancel?: () => void }) {
  const available = order.lines.filter(line => line.itemId && !line.digitalFile).map(line => ({ ...line, max: Math.floor(remainingQuantity(order, line)) })).filter(line => line.max > 0)
  const [reference, setReference] = useState(initial?.reference ?? '')
  const [code, setCode] = useState(initial?.tracking?.trackingCode ?? ''), [link, setLink] = useState(initial?.tracking?.trackingUrl ?? '')
  const tracking = code.trim() ? { trackingCode: code.trim(), ...(link.trim() ? { trackingUrl: link.trim() } : {}) } : undefined
  const [quantities, setQuantities] = useState(() => Object.fromEntries(available.map(line => [line.sku, String(initial?.lines ? parcelQuantity(line.itemId!, initial.lines) : line.max)])))
  const lines = available.map(line => ({ sku: line.sku, quantity: Number(quantities[line.sku] ?? 0) })).filter(line => line.quantity > 0)
  const valid = lines.length > 0 && available.every(line => {
    const quantity = Number(quantities[line.sku] ?? 0)
    return Number.isSafeInteger(quantity) && quantity >= 0 && quantity <= line.max
  })
  async function prepare(event: FormEvent) {
    event.preventDefault()
    if (valid && await run('shipment.prepare', { orderId: order.id, reference, revision: order.revision, lines, ...(tracking ? { tracking } : {}) })) onCancel?.()
  }
  if (!available.length) return null
  return <form className="st-stack st-ship-form" aria-label="Prepare parcel" onSubmit={event => void prepare(event)}>
    <label>Shipping reference<input autoFocus={!!initial} required maxLength={160} value={reference} disabled={busy} placeholder="Carrier or your own parcel name" onChange={event => setReference(event.target.value)} /></label>
    <label>Tracking number for the customer (optional)<input maxLength={500} value={code} required={!!link.trim()} disabled={busy} onChange={event => setCode(event.target.value)} /></label>
    <label>Tracking link (optional)<input type="url" pattern="https://.*" maxLength={1000} value={link} disabled={busy} placeholder="https://" onChange={event => setLink(event.target.value)} /></label>
    <SameTracking orders={orders} orderId={order.id} reference={reference} tracking={tracking} />
    <p className="st-small">With a tracking number, the customer gets one email when you approve the parcel. Without one, Stall sends nothing about it unless a label from Pier brings its own.</p>
    <fieldset disabled={busy}><legend>Quantities in this parcel</legend>
      {available.map(line => <label key={line.sku}>{line.name} ({line.sku})<input type="number" min={0} max={line.max} step={1} value={quantities[line.sku] ?? ''} onChange={event => setQuantities({ ...quantities, [line.sku]: event.target.value })} /></label>)}
    </fieldset>
    <div className="st-actions"><button disabled={busy || !valid}>Prepare shipping for approval</button>{onCancel && <button type="button" className="st-secondary" disabled={busy} onClick={onCancel}>Cancel</button>}</div>
  </form>
}

/** Someone refunded the payment in Stripe itself, or a dispute was lost. Recording it moves no money: Stall reads the refund from Stripe. */
export function StripeRefundForm({ order, busy, run }: { order: Order; busy: boolean; run: Run }) {
  const [reason, setReason] = useState(''), [quantities, setQuantities] = useState<Record<string, number>>({})
  const found = unrecordedRefunds(order), currency = order.currency
  const goods = found.length === 1 && (!order.tax || order.tax.transactionId) ? order.lines : []
  const lines = goods.flatMap(({ sku }) => quantities[sku] ? [{ sku, quantity: quantities[sku] }] : [])
  const net = lines.reduce((sum, { sku, quantity }) => sum + refundedLineCents(order, sku, quantity), 0)
  const chosen = net + (lines.length ? taxOf(order, { kind: 'lines', lines, amountCents: net }) : 0), fits = !lines.length || chosen === found[0].amountCents
  const record = (value: Record<string, unknown>) => run('refund.record', { orderId: order.id, revision: order.revision, ...value })
  if (!found.length && order.stripeRefunds?.length) return <div><button disabled={busy} onClick={() => void record({})}>Clear the failed refund</button></div>
  return <form className="st-stack" onSubmit={event => { event.preventDefault(); void record({ reason, ...(lines.length ? { lines } : {}) }) }}>
    <p className="st-small">Stall reads this payment’s refunds from Stripe and records the ones this order does not have. No money moves. If nothing was sent and the whole payment was refunded, the order closes as canceled and the customer reads your reason.{order.refunds.some(refund => refund.status === 'draft') ? ' The refund that waits for approval on this order is dropped, because Stripe may already have paid it. Prepare it again if it is still owed.' : ''}</p>
    {!!goods.length && <fieldset disabled={busy}><legend>What was the {money(found[0].amountCents, currency)} for?</legend>
      <p className="st-small">Name the goods the customer got their money back for. Leave them at 0 for goodwill, postage or part of a price. No stock moves here: goods that come back need a return, or a count in Pier.</p>
      {goods.map(line => <label key={line.sku}>{line.name} ({line.sku})<input type="number" min={0} max={line.quantity} step={1} value={quantities[line.sku] ?? 0} onChange={event => setQuantities({ ...quantities, [line.sku]: Number(event.target.value) })} /></label>)}
      {!fits && <p className="st-small" role="status">These goods cost {money(chosen, currency)}{chosen > net ? ' with their sales tax' : ''}. Stripe paid back {money(found[0].amountCents, currency)}.</p>}
    </fieldset>}
    <label>Reason for the refund<input required maxLength={500} value={reason} disabled={busy} onChange={event => setReason(event.target.value)} /></label>
    <div><button disabled={busy || !reason.trim() || !fits}>Record the refund from Stripe</button></div>
  </form>
}

/** The shop cancels an order it cannot send: one reason for the customer, then the whole refund waits for approval. */
export function CancelForm({ order, busy, run }: { order: Order; busy: boolean; run: Run }) {
  const [reason, setReason] = useState('')
  return <form className="st-stack" onSubmit={event => { event.preventDefault(); void run('order.cancel', { orderId: order.id, revision: order.revision, reason }) }}>
    <p className="st-small">Use this when you cannot send the order. It stops shipping and prepares a refund of the whole payment, {money(order.totalCents, order.currency)} with postage. {order.movedFrom ? `The customer paid in ${order.movedFrom.system}. Refund ${order.movedFrom.recordId} there first: approving the refund here only records it and tells the customer.` : order.payment?.source === 'staff' ? 'Stall did not take this payment, so give the money back yourself. Approving the refund only records it.' : order.payment?.source === 'store_credit' ? 'The store credit goes back once a person approves that refund.' : 'No money moves until a person approves that refund.'}</p>
    <label>Reason the customer will read<input required maxLength={500} value={reason} disabled={busy} onChange={event => setReason(event.target.value)} /></label>
    <div><button disabled={busy || !reason.trim()}>Cancel order and prepare refund</button></div>
  </form>
}

export function RecoverForm({ order, busy, run }: { order: Order; busy: boolean; run: Run }) {
  const [sessionId, setSessionId] = useState(''), [refundId, setRefundId] = useState(''), [stripeRefundId, setStripeRefundId] = useState('')
  return <form className="st-stack" onSubmit={event => { event.preventDefault(); void run('order.reconcile', { orderId: order.id, ...(sessionId.trim() ? { checkoutSessionId: sessionId.trim() } : {}), ...(refundId ? { refundId } : {}), ...(stripeRefundId.trim() ? { stripeRefundId: stripeRefundId.trim() } : {}) }) }}>
    <p className="st-small">Reconcile first looks up an uncertain Stripe operation without sending a replacement. If it cannot find one, inspect the original account in Stripe and supply its existing ID here. Keep the same operation; verify the recorded amount and order in Stripe first.</p>
    <label>Existing Stripe checkout session ID<input value={sessionId} disabled={busy} placeholder="cs_…" onChange={event => setSessionId(event.target.value)} /></label>
    <label>Refund being recovered<select value={refundId} disabled={busy} onChange={event => setRefundId(event.target.value)}><option value="">No refund selected</option>{order.refunds.map(refund => <option value={refund.id} key={refund.id}>Refund {shortId(refund.id)} · {money(refund.amountCents)} · {humanLabel(refund.status)}</option>)}</select></label>
    <label>Existing Stripe refund ID<input value={stripeRefundId} disabled={busy} placeholder="re_…" onChange={event => setStripeRefundId(event.target.value)} /></label>
    <div><button className="st-secondary" disabled={busy || (!sessionId.trim() && !(refundId && stripeRefundId.trim()))}>Reconcile existing provider IDs</button></div>
  </form>
}
