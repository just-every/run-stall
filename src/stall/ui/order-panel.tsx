import { countryName, placeName, taxName } from '../market'
import { BankTransferReceipt } from './bank-transfer'
import { Tooltip } from './tooltip'
import { useCan } from './authority'
// Keep the next step with the customer and include parcel quantities at approval.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { Approval, Order, Run } from './types'
import { money as inCurrency } from './api'
import { Badge, RecordDetail } from './primitives'
import { humanLabel, placeLine, shortId, useBusinessTime, usePerson, When } from './presentation'
import { checkoutClosed, draftOf, needs, pendingWork, shortBy, statusLine, unresolvedRefund, wholePaymentBack, wholeRefundDue, workNeeds } from './order-status'
import { OpenOrderTax } from './tax-open'
import { CancelForm, parcelQuantity, RecoverForm, remainingQuantity, ShipForm, StripeRefundForm } from './order-forms'
import { addressUndecided } from '../address-change'
import { includedTaxLine } from '../included-tax'
import { caseRefundDraft, customerName, disputeOf, paidBack, sentByAgent, shipmentStarted, shortageDraft, unrecordedCents, type ShipmentLine } from '../model'
import { isStale } from '../order-notices'
import { orderSums } from '../order-sums'
import { RefundForm, refundDescription } from './refund-form'
import { Icon } from './icons'
import { CorrectAddress, correctable } from './order-address'
import { AddressDecision } from './order-address-decision'
import { OrderAssignment } from './order-assignment'
import { OrderNotes } from './order-notes'
import { settledInStripe,staffPaymentLabel,staffRefundLabel } from '../payment-labels'
import { OrderHistory } from './order-history'
import type { TrackingNotice } from '../model'
import { pickupLabels, pickupSummary } from '../pickup'
import { PickupPlace } from './pickup'
import { deliveryEstimateLabel } from './shipping-options'
import { ParcelClaims } from './parcel-claims'
import { RefundMail, UnclearMail, UnsentMail } from './order-mail'
import { DeskSubstitution } from './substitution'
import { SameTracking } from './same-tracking'

const moneyOf = (order: Order) => (cents: number) => inCurrency(cents, order.currency)
type Editing = 'shipment' | 'refund' | null

const pickupNotice = {
  pending: 'Ready email may have been sent. Its result is not recorded.',
  sent: 'Ready email submitted.',
  failed: 'Ready email could not be sent.',
  uncertain: 'Ready email status is uncertain.',
  off: 'Outbound mail is off.',
}

function PickupPanel({ order, busy, run, canApprove }: { order: Order; busy: boolean; run: Run; canApprove: boolean }) {
  const can = useCan(), person = usePerson(), summary = pickupSummary(order)
  const ready = order.pickup?.ready, collection = order.pickup?.collection
  const action = ready ? 'pickup.collect' : 'pickup.ready'
  return <section className="st-panel-block">
    <div className="st-row"><h3>Local pickup</h3>{summary && <Badge value={pickupLabels[summary.status]} />}</div>
    <PickupPlace place={order.shipping?.place} />
    {ready && <p className="st-small">Marked ready by {person(ready.by)} · <When at={ready.at} /> · {pickupNotice[ready.notice]}</p>}
    {collection?.completedAt && <p className="st-small">Collection recorded by {person(collection.by)} · <When at={collection.completedAt} /></p>}
    {summary && order.status === 'reserved' && canApprove && can(action) && <div className="st-actions">
      <button disabled={busy} onClick={() => void run(action, { orderId: order.id, revision: order.revision })}>
        {collection ? 'Retry pickup dispatch' : ready ? 'Mark picked up' : 'Mark ready for pickup'}
      </button>
    </div>}
  </section>
}

function ApprovalRecord({ approval }: { approval?: Approval }) { const person = usePerson(); return approval ? <p className="st-small">{approval.by.startsWith('agent:') ? 'Delegated to' : 'Approved by'} {person(approval.by)} · <When at={approval.at} /> · revision {shortId(approval.revision)}</p> : null }

const trackingNoticeLabel: Record<TrackingNotice['status'], string> = {
  queued: 'Tracking email queued',
  submitted: 'Tracking email accepted by mail provider',
  failed: 'Tracking email failed',
  uncertain: 'Tracking email send outcome unconfirmed',
  suppressed: 'Tracking email suppressed in development',
}
function ParcelContents({ order, lines }: { order: Order; lines?: ShipmentLine[] }) {
  const contents = order.lines.flatMap(line => line.itemId ? [{ ...line, quantity: lines ? parcelQuantity(line.itemId, lines) : line.quantity }] : []).filter(line => line.quantity > 0)
  return <ul className="st-small st-parcel-lines">{contents.map(line => <li key={line.sku}>{line.sku} × {line.quantity}</li>)}</ul>
}

function Dispatches({ order }: { order: Order }) {
  return <>{order.shipment?.dispatches?.map(shipment => <div key={shipment.id}>
    <p className="st-reference">{shipment.reference}</p>
    <p className="st-small">Dispatched in Pier{shipment.shippedAt && <> · <When at={shipment.shippedAt} /></>}{shipment.deliveryStatus && <> · {humanLabel(shipment.deliveryStatus)}</>}</p>
    {shipment.lines && <ParcelContents order={order} lines={shipment.lines} />}
    <ApprovalRecord approval={shipment.parcel?.approval} />
    {shipment.tracking.map((tracking, index) => <p className="st-small" key={index}>
      {tracking.carton !== undefined && <>Carton {tracking.carton} · </>}
      {tracking.trackingUrl ? <a href={tracking.trackingUrl} target="_blank" rel="noreferrer">Track {tracking.trackingCode ?? 'shipment'}</a> : tracking.trackingCode ?? 'Tracking not supplied by Pier'}
    </p>)}
    {shipment.trackingNotice && <p className="st-small">
      {shipment.trackingNotice.status === 'queued' && order.erasedAt ? 'Tracking email skipped after customer erasure'
       : shipment.trackingNotice.status === 'queued' && order.trackingMailRestored ? 'Tracking email was queued at the time of export'
       : isStale(shipment.trackingNotice) ? 'No tracking email: customer email was off'
       : shipment.trackingNotice.status === 'suppressed' && sentByAgent(shipment) ? 'No tracking email: an agent sent this parcel'
       : trackingNoticeLabel[shipment.trackingNotice.status]} · <When at={shipment.trackingNotice.at} />
    </p>}
  </div>)}</>
}

/** Why Stripe refused a refund, for the two causes an owner can act on. */
const refusalLine = (code: string) => code === 'charge_already_refunded' ? 'Stripe refused this refund because the payment was already refunded there. Open More actions and record that refund. Otherwise:'
  : code === 'resource_missing' ? 'Stripe refused this refund because the connected Stripe key cannot see this payment. A test payment needs the test key it was made with. After that:'
  : `Stripe refused this refund and no money moved${code === 'refused' ? '' : ` (${code})`}. See the payment in Stripe for the reason.`

/** Stripe names a cause when a refund that it had already reported as paid does not arrive. */
const failureLine = (code?: string) => `Stripe reported this refund as paid and it failed later${code && code !== 'unknown' ? ` (${code})` : ''}. The money is back with the shop and the customer does not have it. `

function NextStep({ order, orders, busy, run, canApprove, editing, edit }: { order: Order; orders: Order[]; busy: boolean; run: Run; canApprove: boolean; editing: Editing; edit: (to: Editing) => void }) {
  const can=useCan()
  const editButton = useRef<HTMLButtonElement>(null)
  const openedHere = useRef(false)
  useEffect(() => {
    if (!editing && openedHere.current) {
      openedHere.current = false
      editButton.current?.focus()
    }
  }, [editing])
  const money = moneyOf(order), person = usePerson(), need = workNeeds(order), outside = !!unrecordedCents(order), draft = outside ? null : draftOf(order)
  const shipment = draft?.kind === 'shipment' ? order.shipment : undefined, refund = draft?.kind === 'refund' ? draft.refund : undefined
  const approve = editing ? null : shipment && canApprove && can('shipment.approve') ? <button disabled={busy} onClick={() => void run('shipment.approve', { orderId: order.id, revision: order.revision })}>Approve shipping · revision {shortId(order.revision)}</button>
    : refund && canApprove && can('refund.approve') ? <button disabled={busy} onClick={() => void run('refund.approve', { orderId: order.id, revision: order.revision, refundId: refund.id })}>Approve {money(refund.amountCents)} refund · revision {shortId(order.revision)}</button> : null
  const unresolved = unresolvedRefund(order)
  const retry = unresolved?.status === 'failed' || unresolved?.status === 'canceled', lost = outside ? 0 : (order.stripeRefunds ?? []).reduce((sum, refund) => sum + refund.amountCents, 0)
  return <>
    {need && <div className="st-note"><Icon name="spark" /><div>
      <h3>{draft?.by.startsWith('agent:') ? 'Agent note' : 'Needs you'}</h3>
      {shipment ? <><p>Shipping prepared by {person(shipment.preparedBy)}: {shipment.reference}. Approving tells Pier to dispatch the quantities shown for this parcel.</p><ParcelContents order={order} lines={shipment.lines} />{!editing && <SameTracking orders={orders} orderId={order.id} reference={shipment.reference} tracking={shipment.tracking} />}</>
        : refund ? <p>Refund {money(refund.amountCents)} prepared by {person(refund.preparedBy)}: {refundDescription(refund, order)}. {refund.reason}{refund.returnCaseId&&<> · <a href="#requests">{refund.kind==='cancellation'?'From an accepted cancellation':'From a return inspection'}</a></>}{order.movedFrom&&<> <strong>Refund {order.movedFrom.recordId} in {order.movedFrom.system} first. Approving here only records it.</strong></>}{shortageDraft(refund)&&<> If you can still get the goods, enter them in Pier, choose Reserve newly available stock on its order there, and reconcile here instead: that removes this draft.</>}</p>
        : (outside || !retry && order.shipment?.status !== 'pending') && <p>{statusLine(order)}</p>}
      {!!lost && <p>Someone refunded {money(lost)} in Stripe itself and Stripe says it failed, so the customer does not have it. Prepare a refund if it is still owed. Then clear this note.</p>}
      {(outside && disputeOf(order) !== 'open' || !!lost) && canApprove && can('refund.record') && <StripeRefundForm order={order} busy={busy} run={run} />}
      {order.shipment?.status === 'pending' && <p>{order.shipment.approval?.by.startsWith('agent:') ? 'Delegated dispatch awaiting Pier confirmation. Check the original parcel before resuming under current authority.' : 'Approval recorded. Pier confirmation is pending. Reconcile to retry safely.'}</p>}
      {order.refunds.some(refund => refund.status === 'pending') && <p>{order.payment?.source==='store_credit'?'Reconcile this order to complete the approved store credit refund.':'Reconcile this order to retrieve Stripe’s latest refund result.'}</p>}
      {retry && !outside && <p>{unresolved.failedAt ? failureLine(unresolved.refusal) : unresolved.stripeId ? 'Stripe could not complete the refund and the customer does not have the money. ' : unresolved.refusal ? <>{refusalLine(unresolved.refusal)} </> : 'Stripe did not complete the refund. '}{unresolved.returnCaseId ? <a href="#requests">Prepare a replacement on the request</a> : 'Prepare a new refund under More actions if one is still owed.'}</p>}
    </div></div>}
    {order.bankTransfer && !order.bankTransferArchived && !order.erasedAt && !order.payment && canApprove && can('order.bank-transfer.receive') && <BankTransferReceipt order={order} busy={busy} run={run} />}
    {!need && <p className="st-next">{statusLine(order)}</p>}
    {order.hold && !order.payment && !checkoutClosed(order) && <p className="st-small">{order.hold.bank ? 'The customer finished at Stripe and the bank is still paying. Its items stay set aside until' : 'Its items are set aside for this customer until'} <When at={order.hold.until} />. Then Stall asks Stripe and, if nothing was paid, offers them again.</p>}
    {editing === 'refund' && refund && <div className="st-panel-edit"><RefundForm order={order} busy={busy} run={run} initial={refund} onCancel={() => edit(null)} /></div>}
    {(approve || draft || pendingWork(order)) && <div className="st-actions st-panel-actions">
      {approve}
      {draft && !refund?.returnCaseId && !editing && can(draft.kind==='refund'?'refund.prepare':'shipment.prepare') && <button ref={editButton} className="st-secondary" disabled={busy} onClick={() => { openedHere.current = true; edit(draft.kind) }}>Edit<span className="st-sr-only"> {draft.kind === 'refund' ? 'refund' : 'shipping'}</span></button>}
      {order.bankTransfer && !order.erasedAt && order.payment && ['paid','shortfall'].includes(order.status) && canApprove && can('order.bank-transfer.receive')
        ? <button className="st-secondary" disabled={busy} onClick={() => void run('order.bank-transfer.receive', { orderId: order.id, revision: order.revision })}>Retry bank transfer reservation</button>
        : pendingWork(order) && can('order.reconcile') && <button className="st-secondary" disabled={busy} onClick={() => void run('order.reconcile', { orderId: order.id })}>Reconcile</button>}
    </div>}
  </>
}

type OrderDetailsProps = {
  order: Order
  orders: Order[]
  staff: Record<string, string>
  busy: boolean
  run: Run
  canApprove: boolean
  owner: boolean
  agentMail?: boolean
  footer: ReactNode
}

// Keep the pressed arrow focused even at the end of the list. An unavailable
// direction has no handler and is skipped when tabbing into the panel.
function OrderStep({ label, icon, move }: { label: string; icon: 'left' | 'right'; move?: () => void }) {
  return <Tooltip label={label}>
    <button type="button" className="st-secondary" aria-label={label} aria-disabled={!move} tabIndex={move ? 0 : -1} onClick={move}>
      <Icon name={icon} />
    </button>
  </Tooltip>
}

export function OrderPanel({ previous, next, ...details }: OrderDetailsProps & { previous?: () => void; next?: () => void }) {
  const { order } = details
  return <div className="st-panel-body">
    <div className="st-panel-head">
      <h2 aria-live="polite" aria-atomic="true">Order {shortId(order.id)}{needs(order) && <span className="st-flag" title="Needs a person" aria-hidden="true" />}</h2>
      <div className="st-step-buttons">
        <OrderStep label="Previous order" icon="left" move={previous} />
        <OrderStep label="Next order" icon="right" move={next} />
      </div>
    </div>
    <OrderDetails key={order.id} {...details} />
  </div>
}

function OrderDetails({ order, orders, staff, busy, run, canApprove, owner, agentMail, footer }: OrderDetailsProps) {
  const can=useCan(), money = moneyOf(order)
  const { shortTime } = useBusinessTime()
  const person = usePerson(), short = shortBy(order), details = order.shippingDetails, name = customerName(order), address = details?.address
  const [editing, setEditing] = useState<Editing>(null)
  const refunded = order.refunds.filter(refund => refund.status === 'succeeded').reduce((sum, refund) => sum + refund.amountCents, 0)
  const hasPhysical = order.lines.some(line => !line.digitalFile)
  const shipmentDraft = order.shipment?.status === 'draft'
  const activeParcel = shipmentDraft || order.shipment?.status === 'pending'
  const outside = unrecordedCents(order)
  // Stall refuses to ship any of these, so the desk does not offer it.
  const cancellations = shipmentStarted(order.shipment) ? [] : order.refunds.filter(refund => refund.kind === 'cancellation')
  const stopped = disputeOf(order) ? 'Nothing is sent, because the customer’s bank took this payment back.'
    : outside ? 'Shipping waits until the refund made in Stripe is recorded.'
    : cancellations.some(refund => refund.status !== 'draft') ? 'Shipping is stopped because this order was canceled.'
    : cancellations.length ? 'Shipping is stopped while the refund waits for approval.'
    : wholePaymentBack(order) || paidBack(order) ? 'Nothing is sent, because the whole payment was returned.'
    : wholeRefundDue(order) ? 'Nothing is sent: this payment has to be returned.'
    : addressUndecided(order) ? 'Shipping waits for your decision on the delivery address.' : ''
  const canPrepare = can('shipment.prepare') && !stopped, sums = orderSums(order)
  return <>
    <div className="st-panel-customer"><div><h3>{name ?? order.customerEmail ?? 'Customer details erased'}</h3><p>{placeLine(address) || (order.customerEmail ?? 'Customer details erased')}</p></div><div className="st-ordered"><span>Ordered {shortTime(order.createdAt)}</span><small>{name && order.customerEmail ? order.customerEmail : `revision ${shortId(order.revision)}`}</small></div></div>
    <NextStep order={order} orders={orders} busy={busy} run={run} canApprove={canApprove} editing={editing} edit={setEditing} />
    <UnclearMail order={order} busy={busy} run={run} canApprove={canApprove} />
    <OpenOrderTax order={order} run={run} owner={owner} />
    <section className="st-panel-block"><h3>Items ({order.lines.reduce((sum, line) => sum + line.quantity, 0)})</h3>
      <ul className="st-items">{order.lines.map(line => { const gap = line.itemId ? short[line.itemId] : undefined; return <li key={line.sku}><div><span>{line.name}</span><small>{line.sku}{line.digitalFile && ' · Digital download'}</small>{line.description && <small>{line.description}</small>}{line.variant && <small>{Object.entries(line.variant).map(([name, value]) => `${name}: ${value}`).join(', ')}</small>}{line.personalization?.map(answer => <small key={answer.key}>{answer.label}: {answer.fileId ? <a href={`/api/stall/uploads/${answer.fileId}`} target="_blank" rel="noreferrer">{answer.value}</a> : answer.value}{answer.addOnCents ? ` (+${money(answer.addOnCents)} each)` : ''}</small>)}</div><span className="st-num">{money(line.unitCents)}</span><span className="st-qty">× {line.quantity}</span><span className="st-num">{money(line.quantity * line.unitCents)}</span>{gap && <p className="st-short">Short in Pier ({gap.reserved} of {gap.quantity} reserved)</p>}</li> })}</ul>
    </section>
    <p className="st-small">{order.payment && order.confirmation && (order.confirmation.status === 'sent' ? `Confirmation email sent ${shortTime(order.confirmation.at)}. ` : order.confirmation.code === 'mail_off' ? `Confirmation email was not sent: outbound mail is off (mail_off). ` : order.confirmation.refusal ? '' : order.confirmation.code ? `Confirmation email was not sent (${shortTime(order.confirmation.at)}); check Settings → mail. ` : `Confirmation email may have been sent (${shortTime(order.confirmation.at)}). `)}{hasPhysical&&can('shipment.prepare')&&<a href={`/api/stall/packing-slip?orderId=${encodeURIComponent(order.id)}`} target="_blank" rel="noreferrer">Open packing slip<span className="st-sr-only"> for order {shortId(order.id)} (new tab)</span></a>}</p>
    <UnsentMail order={order} busy={busy} run={run} canApprove={canApprove} agentMail={!!agentMail} />
    <section className="st-panel-block st-sums">
      <p><span>Shipping charged{order.shipping && order.shipping.service.name !== 'Shipping' ? ` · ${order.shipping.service.name}` : ''}</span><span className="st-money">{money(sums.shippingCents)}</span></p>
      {!!sums.discountCents && <p><span>Discount</span><span className="st-money">−{money(sums.discountCents)}</span></p>}
      {order.shipping?.estimate && <p className="st-small">Estimated delivery at checkout {deliveryEstimateLabel(order.shipping.estimate)}</p>}
      {order.shipping && <p className="st-small">{[order.shipping.postalCode && `Quoted for ${placeName(order.shipping.country ?? 'US', order.shipping.postalCode)}`, !!order.shipping.profiles.length && `Profiles: ${order.shipping.profiles.map(profile => `${profile.name} (revision ${shortId(profile.revision)})`).join(', ')}`, order.shipping.place?.address && `Pickup: ${order.shipping.place.name}, ${order.shipping.place.address}`].filter(Boolean).join(' · ')}</p>}
      {order.tax&&<><p><span>Sales tax</span><span className="st-money">{money(order.tax.taxCents)}</span></p>{order.tax.notCollecting&&<p className="st-small">This shop did not collect sales tax in {order.tax.destination.state} when the customer paid.</p>}<details><summary>Tax calculation and transaction</summary><dl className="st-definition"><div><dt>Calculation</dt><dd>{order.tax.calculationId}</dd></div><div><dt>Tax transaction</dt><dd>{order.tax.transactionId??'Not recorded at Stripe yet'}</dd></div></dl></details></>}
      {order.movedFrom&&<>{!!order.movedFrom.taxCents&&<p><span>{taxName} collected in {order.movedFrom.system}</span><span className="st-money">{money(order.movedFrom.taxCents)}</span></p>}<p className="st-small">Moved from {order.movedFrom.system}{order.movedFrom.recordId&&` order ${order.movedFrom.recordId}`}. The payment is there, so refund it there and record the refund here.</p></>}
      <p><span>Order total · {order.currency.toUpperCase()}</span><strong>{money(order.totalCents)}</strong></p>
      {order.includedTax && <p className="st-small">{includedTaxLine(order.includedTax, order.totalCents, money)}</p>}
      {!!order.payment?.sessionId && typeof order.payment.feeCents === 'number' && <p><span>Stripe’s fee</span><span className="st-money">−{money(order.payment.feeCents)}</span></p>}
      <p><span>Payment</span><span>{order.payment?.source==='staff' ? `Recorded ${shortTime(order.payment.paidAt)}` : order.payment ? `Paid ${shortTime(order.payment.paidAt)} · ${order.payment.source==='store_credit'?'Store credit':'Stripe'}` : order.bankTransferArchived ? 'Historical unpaid bank transfer' : order.bankTransfer ? 'Awaiting bank transfer' : humanLabel(order.status)}</span></p>
      {order.payment?.source==='staff'&&<p className="st-small">{staffPaymentLabel}</p>}
      {order.manualPayment&&<p><span>{order.manualPayment.method.replace('_',' ')} · received {order.manualPayment.receivedOn}</span><span>{order.manualPayment.reference}</span></p>}
      {order.taxTreatment&&<p>No tax recorded</p>}
      {!!refunded && <p><span>Refunded</span><span>−{money(refunded)}</span></p>}
      {!!outside && <p><span>{disputeOf(order) ? 'Taken back by the customer’s bank' : 'Refunded in Stripe'}</span><span>−{money(outside)}</span></p>}
    </section>
    {details && <section className="st-panel-block"><h3>Delivery address</h3><address>{details.name}<br />{address?.line1}{address?.line2 && <><br />{address.line2}</>}<br />{[placeLine(address), address?.postal_code].filter(Boolean).join(' ')}<br />{countryName(address?.country)}</address>
      <AddressDecision order={order} busy={busy} run={run} canApprove={canApprove} />
      {canApprove && can('order.address.correct') && correctable(order) && <CorrectAddress key={order.revision} order={order} busy={busy} run={run} />}</section>}
    {(order.shopper?.note || order.shopper?.giftMessage || order.shopper?.giftReceipt) && <section className="st-panel-block"><h3>From the customer</h3>
      {order.shopper.note && <p>Order note: {order.shopper.note}</p>}
      {order.shopper.giftMessage && <p>Gift message: {order.shopper.giftMessage}</p>}
      {order.shopper.giftReceipt && <p>Gift receipt requested. The packing slip shows no prices.</p>}
    </section>}
    {!wholeRefundDue(order) && <DeskSubstitution order={order} busy={busy} run={run} />}
    {order.substitution?.status !== 'accepted' && (order.shipping?.service.kind === 'pickup' && (!order.shipment || shipmentDraft) ? <PickupPanel order={order} busy={busy} run={run} canApprove={canApprove} /> : hasPhysical && <section className="st-panel-block"><div className="st-row"><h3>Shipping</h3>{shipmentDraft && editing !== 'shipment' && canPrepare ? <button className="st-link st-edit-link" disabled={busy} onClick={() => setEditing('shipment')}>Edit<span className="st-sr-only"> parcel</span></button> : order.shipment && <Badge value={order.shipment.status} />}</div>
      {(order.status === 'reserved' || order.shipment) && <><h4>Remaining to ship</h4><ul className="st-small st-parcel-lines">{order.lines.filter(line => !line.digitalFile).map(line => <li key={line.sku}>{line.sku} · {remainingQuantity(order, line)} remaining</li>)}</ul></>}
      <Dispatches order={order} />
      {shipmentDraft && editing === 'shipment' && canPrepare ? <ShipForm key={order.revision} order={order} orders={orders} busy={busy} run={run} initial={order.shipment} onCancel={() => setEditing(null)} />
        : activeParcel && order.shipment ? <><h4>{shipmentDraft ? 'Parcel for approval' : order.shipment.approval?.by.startsWith('agent:') ? 'Delegated parcel' : 'Approved parcel'}</h4><p className="st-reference">{order.shipment.reference}</p>{order.shipment.tracking && <p className="st-small">Tracking for the customer: {order.shipment.tracking.trackingCode}{order.shipment.tracking.trackingUrl && ` · ${order.shipment.tracking.trackingUrl}`}</p>}<ParcelContents order={order} lines={order.shipment.lines} /><p className="st-small">Prepared by {person(order.shipment.preparedBy)}</p><ApprovalRecord approval={order.shipment.approval} /></>
        : order.status === 'reserved' && canPrepare ? <ShipForm key={order.revision} order={order} orders={orders} busy={busy} run={run} />
        : !order.shipment && <p className="st-small">{stopped || (order.status === 'reserved' ? 'Your shop role does not include shipment preparation.' : 'Shipping opens once payment is confirmed and Pier holds the stock.')}</p>}
      {!activeParcel && order.shipment && !order.shipment.dispatches?.length && <><p className="st-reference">{order.shipment.reference}</p><ApprovalRecord approval={order.shipment.approval} /></>}
    </section>)}
    {order.refunds.filter(refund => refund.status !== 'draft').map(refund => <section key={refund.id} className="st-panel-block"><div className="st-row"><h3>Refund · {money(refund.amountCents)}</h3><Badge value={refund.status} /></div><p className="st-small">{refund.source==='staff'&&<>{staffRefundLabel}. </>}{settledInStripe(refund)&&<>{refund.label}. </>}{refundDescription(refund, order)} · {refund.reason}</p>{refund.failedAt && <p className="st-small">Failed in Stripe <When at={refund.failedAt} />. The customer does not have this money.</p>}<RefundMail order={order} refundId={refund.id} />{refund.taxAllocation&&<p>{refund.failedAt?refund.taxRestoredId?'Tax counted again':'Tax taken back at first':'Tax refunded'}: {money(refund.taxAllocation.taxCents)} · {refund.taxRestoredId??refund.taxReversalId??(refund.status==='succeeded'?'Not recorded at Stripe yet':'Recorded at Stripe once the refund succeeds')}</p>}<p className="st-small">Prepared by {person(refund.preparedBy)}</p><ApprovalRecord approval={refund.approval} /></section>)}
    {canApprove && can('order.note.add') && <OrderNotes order={order} busy={busy} run={run} owner={owner} />}
    {canApprove && can('order.assign') && <OrderAssignment order={order} staff={staff} busy={busy} run={run} />}
    {canApprove && can('order.claim.open') && !order.erasedAt && (!order.shipping || order.shipping.service.kind === 'ship') &&
      (order.shipment?.status === 'shipped' || order.shipment?.status === 'partial') &&
      <ParcelClaims order={order} busy={busy} run={run} />}
    {canApprove && <OrderHistory orderId={order.id} revision={order.revision} busy={busy} />}
    {footer}
    <details className="st-more"><summary>More actions</summary>
      {!!order.payment && can('refund.prepare') && !outside && !caseRefundDraft(order) && !wholePaymentBack(order) && <details><summary>Prepare a refund</summary><RefundForm order={order} busy={busy} run={run} /></details>}
      {!!order.payment && can('order.cancel') && !order.erasedAt && !outside && !wholeRefundDue(order) && !shipmentStarted(order.shipment) && !order.pickup?.collection && !order.refunds.some(refund => ['draft', 'pending', 'succeeded'].includes(refund.status) && !shortageDraft(refund)) && <details><summary>Cancel this order</summary><CancelForm order={order} busy={busy} run={run} /></details>}
      {!!order.payment?.intentId && can('refund.record') && !outside && <details><summary>Record a refund made in Stripe</summary><StripeRefundForm order={order} busy={busy} run={run} /></details>}
      {!order.bankTransfer&&can('order.reconcile')&&<details><summary>Recover an existing provider operation</summary><RecoverForm order={order} busy={busy} run={run} /></details>}
      <RecordDetail label="Payment, stock reservation & provider details" value={{ payment: order.payment?.source==='staff'?{...order.payment,label:staffPaymentLabel}:order.payment, manualPayment:order.manualPayment, reservation: order.reservation, shipment: order.shipment, refunds: order.refunds }} />
    </details>
  </>
}
