import { usesLocalDelivery } from '../model'
import { Tooltip } from './tooltip'
import { useCan } from './authority'
// The selected order's panel (the owner's pick): customer, lines with any
// stock shortfall, totals and payment, delivery address, shipping, then the
// next step: the Agent note above the approve pill when the shop agent prepared
// the draft. The approve pill is the panel's one tangerine fill; reconcile is
// an outline button and only shows while it has work to retry.
import { useState, type FormEvent, type ReactNode } from 'react'
import type { Approval, Order, Run } from './types'
import { money } from './api'
import { Badge, RecordDetail } from './primitives'
import { countryName, humanLabel, placeLine, shortId, useBusinessTime, usePerson, When } from './presentation'
import { deliveryEventLabels, deliveryLabels, draftOf, needs, pendingWork, shortBy, statusLine } from './order-status'
import { RecoverForm, ShipForm } from './order-forms'
import { RefundForm, refundDescription } from './refund-form'
import { Icon } from './icons'
import { OrderAssignment } from './order-assignment'
import { OrderNotes } from './order-notes'
import { staffPaymentLabel,staffRefundLabel } from '../payment-labels'
import { OrderHistory } from './order-history'

type Editing = 'shipment' | 'refund' | null

function ApprovalRecord({ approval }: { approval?: Approval }) { const person = usePerson(); return approval ? <p className="st-small">Approved by {person(approval.by)} · <When at={approval.at} /> · revision {shortId(approval.revision)}</p> : null }

function Dispatches({ order }: { order: Order }) {
  return <>{order.shipment?.dispatches?.map(shipment => <div key={shipment.id}>
    <p className="st-reference">{shipment.reference}</p>
    <p className="st-small">Dispatched in Pier{shipment.shippedAt && <> · <When at={shipment.shippedAt} /></>}{shipment.deliveryStatus && <> · {humanLabel(shipment.deliveryStatus)}</>}</p>
    {shipment.tracking.map((tracking, index) => <p className="st-small" key={index}>
      {tracking.carton !== undefined && <>Carton {tracking.carton} · </>}
      {tracking.trackingUrl ? <a href={tracking.trackingUrl} target="_blank" rel="noreferrer">Track {tracking.trackingCode ?? 'shipment'}</a> : tracking.trackingCode ?? 'Tracking not supplied by Pier'}
    </p>)}
  </div>)}</>
}

function NextStep({ order, busy, run, canApprove, editing, edit }: { order: Order; busy: boolean; run: Run; canApprove: boolean; editing: Editing; edit: (to: Editing) => void }) {
  const can=useCan()
  const local = usesLocalDelivery(order)
  const person = usePerson(), need = needs(order), draft = draftOf(order)
  const shipment = draft?.kind === 'shipment' ? order.shipment : undefined, refund = draft?.kind === 'refund' ? draft.refund : undefined
  const approve = editing ? null : shipment && canApprove && can('shipment.approve') ? <button disabled={busy} onClick={() => void run('shipment.approve', { orderId: order.id, revision: order.revision })}>Approve shipping · revision {shortId(order.revision)}</button>
    : refund && canApprove && can('refund.approve') ? <button disabled={busy} onClick={() => void run('refund.approve', { orderId: order.id, revision: order.revision })}>Approve {money(refund.amountCents)} refund · revision {shortId(order.revision)}</button> : null
  const failed = order.refunds.some(refund => refund.status === 'failed')
  return <>
    {need && (!local || refund || failed || order.refunds.some(item => item.status === 'pending')) && <div className="st-note"><Icon name="spark" /><div>
      <h3>{draft?.by.startsWith('agent:') ? 'Agent note' : 'Needs you'}</h3>
      {shipment ? <p>Shipping prepared by {person(shipment.preparedBy)}: {shipment.reference}. Approving tells Pier to ship the reserved stock.</p>
        : refund ? <p>Refund {money(refund.amountCents)} prepared by {person(refund.preparedBy)}: {refundDescription(refund, order)}. {refund.reason}</p>
        : <p>{statusLine(order)}</p>}
      {order.shipment?.status === 'pending' && <p>Approval recorded; Pier confirmation is pending. Reconcile to retry safely.</p>}
      {order.refunds.some(refund => refund.status === 'pending') && <p>Reconcile this order to retrieve Stripe’s latest refund result.</p>}
      {failed && <p>Stripe did not complete a refund. Prepare a new refund if one is still owed.</p>}
    </div></div>}
    {!need && !local && <p className="st-next">{statusLine(order)}</p>}
    {editing === 'refund' && refund && <div className="st-panel-edit"><RefundForm order={order} busy={busy} run={run} initial={refund} onCancel={() => edit(null)} /></div>}
    {(approve || draft || pendingWork(order)) && <div className="st-actions st-panel-actions">
      {approve}
      {draft && !editing && can(draft.kind==='refund'?'refund.prepare':'shipment.prepare') && <button className="st-secondary" disabled={busy} onClick={() => edit(draft.kind)}>Edit<span className="st-sr-only"> {draft.kind === 'refund' ? 'refund' : 'shipping'}</span></button>}
      {pendingWork(order) && can('order.reconcile') && <button className="st-secondary" disabled={busy} onClick={() => void run('order.reconcile', { orderId: order.id })}>Reconcile</button>}
    </div>}
  </>
}

function LocalDeliveryPanel({ order, busy, run, canApprove }: { order: Order; busy: boolean; run: Run; canApprove: boolean }) {
  const can = useCan(), person = usePerson()
  const [recordingFailure, setRecordingFailure] = useState(false), [reason, setReason] = useState('')
  const delivery = order.localDelivery, stage = delivery?.status
  const address = order.shippingDetails?.address
  const paidAndReserved = order.status === 'reserved' && !!order.payment && !!order.reservation && !!address?.line1
    && !order.refunds.some(refund => ['pending', 'succeeded'].includes(refund.status))
  const payload = { orderId: order.id, revision: order.revision }
  const startLabel = stage === 'dispatch_pending' ? 'Reconcile stock dispatch'
    : stage === 'ready_for_retry' ? 'Send out for retry'
    : !stage && paidAndReserved ? 'Mark out for delivery' : null
  async function recordFailure(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (await run('delivery.fail', { ...payload, reason: reason.trim() })) {
      setReason('')
      setRecordingFailure(false)
    }
  }
  return <section className="st-panel-block st-stack" aria-label="Local delivery progress">
    <div className="st-row"><h3>Local delivery</h3>{stage && <Badge value={stage} tone={stage === 'delivered' ? 'good' : stage === 'ready_for_retry' ? 'need' : undefined}>{deliveryLabels[stage]}</Badge>}</div>
    {address?.line1 && <address aria-label="Delivery address">{address.line1}{address.line2 && <><br />{address.line2}</>}<br />{[placeLine(address), address.postal_code].filter(Boolean).join(' ')}</address>}
    {order.shipping?.place?.instructions && <p>Delivery instructions · {order.shipping.place.instructions}</p>}
    {!stage && <p className="st-small">{paidAndReserved ? 'Stock is reserved. Mark this order out for delivery when it leaves with the driver.' : 'Local delivery opens when payment, reserved stock and a delivery address are recorded.'}</p>}
    {stage === 'dispatch_pending' && <p className="st-small">Check the original stock dispatch before sending this order out.</p>}
    {delivery?.events.length ? <ol className="st-history">{delivery.events.map(event => <li key={event.revision}>
      {deliveryEventLabels[event.kind]} · {person(event.by)} · <When at={event.at} />
      {event.reason && <p>{event.reason}</p>}
    </li>)}</ol> : null}
    {canApprove && startLabel && can('delivery.start') && <div className="st-actions"><button disabled={busy} onClick={() => void run('delivery.start', payload)}>{startLabel}</button></div>}
    {canApprove && stage === 'out_for_delivery' && <div className="st-actions">
      {can('delivery.deliver') && <button disabled={busy} onClick={() => void run('delivery.deliver', payload)}>Confirm delivery</button>}
      {can('delivery.fail') && !recordingFailure && <button className="st-secondary" disabled={busy} onClick={() => setRecordingFailure(true)}>Record failed attempt</button>}
    </div>}
    {canApprove && stage === 'out_for_delivery' && recordingFailure && can('delivery.fail') && <form className="st-stack" onSubmit={event => void recordFailure(event)}>
      <label>Reason for the failed attempt<textarea required maxLength={500} value={reason} onChange={event => setReason(event.target.value)} /></label>
      <div className="st-actions"><button disabled={busy || !reason.trim()}>Save failed attempt</button><button type="button" className="st-secondary" disabled={busy} onClick={() => { setRecordingFailure(false); setReason('') }}>Cancel</button></div>
    </form>}
  </section>
}

export function OrderPanel({ order, staff, busy, run, canApprove, owner, previous, next, footer }: { order: Order; staff: Record<string,string>; busy: boolean; run: Run; canApprove: boolean; owner:boolean; footer: ReactNode; previous?: () => void; next?: () => void }) {
  const can=useCan()
  const { shortTime } = useBusinessTime()
  const person = usePerson(), short = shortBy(order), details = order.shippingDetails, address = details?.address
  const [editing, setEditing] = useState<Editing>(null)
  const refunded = order.refunds.filter(refund => refund.status === 'succeeded').reduce((sum, refund) => sum + refund.amountCents, 0)
  const shipmentDraft = order.shipment?.status === 'draft'
  return <div className="st-panel-body">
    <div className="st-panel-head"><h2>Order {shortId(order.id)}{needs(order) && <span className="st-flag" title="Needs a person" aria-hidden="true" />}</h2><div className="st-step-buttons"><Tooltip label="Previous order"><button className="st-secondary" aria-label="Previous order" disabled={!previous} onClick={previous}><Icon name="left" /></button></Tooltip><Tooltip label="Next order"><button className="st-secondary" aria-label="Next order" disabled={!next} onClick={next}><Icon name="right" /></button></Tooltip></div></div>
    <div className="st-panel-customer"><div><h3>{details?.name ?? order.customerEmail ?? 'Customer details erased'}</h3><p>{placeLine(address) || (order.customerEmail ?? 'Customer details erased')}</p></div><div className="st-ordered"><span>Ordered {shortTime(order.createdAt)}</span><small>{details?.name && order.customerEmail ? order.customerEmail : `revision ${shortId(order.revision)}`}</small></div></div>
    <section className="st-panel-block"><h3>Items ({order.lines.reduce((sum, line) => sum + line.quantity, 0)})</h3>
      <ul className="st-items">{order.lines.map(line => { const gap = short[line.itemId]; return <li key={line.sku}><div><span>{line.name}</span><small>{line.sku}</small>{line.description && <small>{line.description}</small>}{line.variant && <small>{Object.entries(line.variant).map(([name, value]) => `${name}: ${value}`).join(', ')}</small>}{line.personalization?.map(answer => <small key={answer.key}>{answer.label}: {answer.fileId ? <a href={`/api/stall/uploads/${answer.fileId}`} target="_blank" rel="noreferrer">{answer.value}</a> : answer.value}{answer.addOnCents ? ` (+${money(answer.addOnCents)} each)` : ''}</small>)}</div><span className="st-num">{money(line.unitCents)}</span><span className="st-qty">× {line.quantity}</span><span className="st-num">{money(line.quantity * line.unitCents)}</span>{gap && <p className="st-short">Short in Pier ({gap.reserved} of {gap.quantity} reserved)</p>}</li> })}</ul>
    </section>
    <p className="st-small">{order.payment && order.confirmation && (order.confirmation.status === 'sent' ? `Confirmation email sent ${shortTime(order.confirmation.at)}. ` : order.confirmation.code === 'mail_off' ? `Confirmation email was not sent: outbound mail is off (mail_off). ` : `Confirmation email was not sent (${shortTime(order.confirmation.at)}); check Settings → mail. `)}{can('shipment.prepare')&&<a href={`/api/stall/packing-slip?orderId=${encodeURIComponent(order.id)}`} target="_blank" rel="noreferrer">Open packing slip<span className="st-sr-only"> for order {shortId(order.id)} (new tab)</span></a>}</p>
    <section className="st-panel-block st-sums">
      <p><span>Shipping charged{order.shipping ? ` · ${order.shipping.service.name}` : ''}</span><span className="st-money">{money(order.shippingCents ?? 0)}</span></p>
      {order.shipping && <p className="st-small">{[order.shipping.postalCode && `Quoted for ZIP ${order.shipping.postalCode}`, `Profiles: ${order.shipping.profiles.map(profile => `${profile.name} (revision ${shortId(profile.revision)})`).join(', ')}`, order.shipping.place?.address && `Pickup: ${order.shipping.place.name}, ${order.shipping.place.address}`].filter(Boolean).join(' · ')}</p>}
      {order.tax&&<><p><span>Sales tax</span><span className="st-money">{money(order.tax.taxCents)}</span></p><details><summary>Tax calculation and transaction</summary><dl className="st-definition"><div><dt>Calculation</dt><dd>{order.tax.calculationId}</dd></div><div><dt>Tax transaction</dt><dd>{order.tax.transactionId??'Awaiting original transaction evidence'}</dd></div></dl></details></>}
      <p><span>Order total · USD</span><strong>{money(order.totalCents)}</strong></p>
      <p><span>Payment</span><span>{order.payment?.source==='staff' ? `Recorded ${shortTime(order.payment.paidAt)}` : order.payment ? `Paid ${shortTime(order.payment.paidAt)} · Stripe` : humanLabel(order.status)}</span></p>
      {order.payment?.source==='staff'&&<p className="st-small">{staffPaymentLabel}</p>}
      {order.manualPayment&&<p><span>{order.manualPayment.method.replace('_',' ')} · received {order.manualPayment.receivedOn}</span><span>{order.manualPayment.reference}</span></p>}
      {order.taxTreatment&&<p>No tax recorded</p>}
      {!!refunded && <p><span>Refunded</span><span>−{money(refunded)}</span></p>}
    </section>
    {details && <section className="st-panel-block"><h3>Delivery address</h3><address>{details.name}<br />{address?.line1}{address?.line2 && <><br />{address.line2}</>}<br />{[placeLine(address), address?.postal_code].filter(Boolean).join(' ')}<br />{countryName(address?.country)}</address></section>}
    {usesLocalDelivery(order) ? <LocalDeliveryPanel key={order.localDelivery?.status} order={order} busy={busy} run={run} canApprove={canApprove} /> : <section className="st-panel-block"><div className="st-row"><h3>Shipping</h3>{shipmentDraft && editing !== 'shipment' ? <button className="st-link st-edit-link" disabled={busy} onClick={() => setEditing('shipment')}>Edit<span className="st-sr-only"> shipping reference</span></button> : order.shipment && <Badge value={order.shipment.status} />}</div>
      <p className="st-small">Pier handles stock and warehouse dispatch. Ship in Pier and refresh Stall to see the result. If you arrange delivery yourself, approve shipping here to record the dispatch in Pier.</p>
      {order.shipment && editing === 'shipment' ? <ShipForm order={order} busy={busy} run={run} initial={order.shipment.reference} onCancel={() => setEditing(null)} />
        : order.shipment ? <>{order.shipment.dispatches?.length ? <Dispatches order={order} /> : <p className="st-reference">{order.shipment.reference}</p>}{order.shipment.preparedBy !== 'pier' && <p className="st-small">Prepared by {person(order.shipment.preparedBy)}{shipmentDraft ? ' · awaiting approval' : ''}</p>}<ApprovalRecord approval={order.shipment.approval} /></>
        : order.status === 'reserved' && can('shipment.prepare') ? <><p className="st-small">No dispatch recorded yet. To ship from Stall, add the carrier’s reference for a person to approve.</p><ShipForm order={order} busy={busy} run={run} /></>
        : <p className="st-small">{order.status==='reserved'?'Your shop role does not include shipment preparation.':'Shipping opens once payment is confirmed and Pier holds the stock.'}</p>}
    </section>}
    {order.refunds.filter(refund => refund.status !== 'draft').map(refund => <section key={refund.id} className="st-panel-block"><div className="st-row"><h3>Refund · {money(refund.amountCents)}</h3><Badge value={refund.status} /></div><p className="st-small">{refund.source==='staff'&&<>{staffRefundLabel}. </>}{refundDescription(refund, order)} · {refund.reason}</p>{refund.taxAllocation&&<p>Tax refunded: {money(refund.taxAllocation.taxCents)} · {refund.taxReversalId??'Original Tax reversal awaiting reconciliation'}</p>}<p className="st-small">Prepared by {person(refund.preparedBy)}</p><ApprovalRecord approval={refund.approval} /></section>)}
    <NextStep order={order} busy={busy} run={run} canApprove={canApprove} editing={editing} edit={setEditing} />
    {canApprove && can('order.note.add') && <OrderNotes order={order} busy={busy} run={run} owner={owner} />}
    {canApprove && can('order.assign') && <OrderAssignment order={order} staff={staff} busy={busy} run={run} />}
    {canApprove && <OrderHistory orderId={order.id} revision={order.revision} />}
    {footer}
    <details className="st-more"><summary>More actions</summary>
      {!!order.payment && can('refund.prepare') && <details><summary>Prepare a refund</summary><RefundForm order={order} busy={busy} run={run} /></details>}
      {can('order.reconcile')&&<details><summary>Recover an existing provider operation</summary><RecoverForm order={order} busy={busy} run={run} /></details>}
      <RecordDetail label="Payment, stock reservation & provider details" value={{ payment: order.payment?.source==='staff'?{...order.payment,label:staffPaymentLabel}:order.payment, manualPayment:order.manualPayment, reservation: order.reservation, shipment: order.shipment, ...(order.localDelivery?.pierShipmentId ? { stockDispatch: order.localDelivery.pierShipmentId } : {}), refunds: order.refunds }} />
    </details>
  </div>
}
