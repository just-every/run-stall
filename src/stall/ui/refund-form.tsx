import { taxName } from '../market'
import { refundedLineCents } from '../promotions/paid-values'
import { refundTaxAllocation } from '../tax/transactions-refunds'
import { Notice } from './primitives'
import { useState, type FormEvent } from 'react'
import { canceledPartly, type Refund, type RefundKind } from '../model'
import type { Order, Run } from './types'
import { money as inCurrency } from './api'
import { openTax, wholeRefundDue } from './order-status'

export function refundDescription(refund: Refund, order: Order) {
 return refund.kind === 'shipping' ? 'Shipping only · no items returned' : refund.kind === 'goodwill' ? `${refund.cause === 'lost_parcel' ? 'Lost parcel' : 'Goodwill'} · no items returned${refund.taxTreatment !== 'proportional_tax_reversed' ? '' : refund.taxAllocation ? ` · includes ${inCurrency(refund.taxAllocation.taxCents, order.currency)} sales tax` : ' · includes its share of the sales tax, set when the refund is sent'}`
  : refund.kind === 'cancellation' ? `${refund.amountCents === order.totalCents ? 'Whole payment' : 'Rest of the payment'} · canceled before anything was sent`
  : refund.kind === 'address_change' ? order.taxOpen?.code === 'TAX_NOT_RECORDED' ? 'Whole payment · sales tax could not be recorded, never fulfilled' : 'Whole payment · paid to a different address, never fulfilled'
  : refund.lines.map(line => `${order.lines.find(item => item.sku === line.sku)?.name ?? line.sku} × ${line.quantity}`).join(', ')
}
function cents(value: string): number {
 return /^\d+(\.\d{1,2})?$/.test(value) ? Number(value.split('.')[0]) * 100 + Number((value.split('.')[1] ?? '').padEnd(2, '0')) : NaN
}
export function RefundForm({ order, busy, run, initial, onCancel }: { order: Order; busy: boolean; run: Run; initial?: Refund; onCancel?: () => void }) {
 const currencyCode = order.currency.toUpperCase(), money = (cents: number) => inCurrency(cents, order.currency)
 const shipped = order.shipment?.status === 'shipped' || order.status === 'picked_up' || canceledPartly(order)
 const refundableLines = shipped ? order.lines : order.lines.filter(line => line.digitalFile)
 const [chosen, setKind] = useState(initial?.kind)
 const [lost, setLost] = useState(initial?.cause === 'lost_parcel')
 const [selectedSku, setSku] = useState(initial?.lines[0]?.sku ?? refundableLines[0]?.sku)
 const sku = selectedSku ?? refundableLines[0]?.sku ?? ''
 const [quantity, setQuantity] = useState(String(initial?.lines[0]?.quantity ?? 1))
 const [amount, setAmount] = useState(initial && initial.kind !== 'lines' ? (initial.amountCents / 100).toFixed(2) : '')
 const [reason, setReason] = useState(initial?.reason ?? '')
 const [goodwillTax, setGoodwillTax] = useState<'share' | 'unchanged' | null>(initial?.taxTreatment === 'goodwill_tax_unchanged' ? 'unchanged' : initial?.taxTreatment === 'proportional_tax_reversed' ? 'share' : null)
 const committed = order.refunds.filter(refund => ['pending', 'succeeded'].includes(refund.status))
 const remaining = order.totalCents - committed.reduce((sum, refund) => sum + refund.amountCents, 0)
 const shippingRemaining = (order.shippingCents ?? 0) - committed.filter(refund => refund.kind === 'shipping').reduce((sum, refund) => sum + (refund.taxAllocation?.shippingCents??refund.amountCents), 0)
 const line = refundableLines.find(item => item.sku === sku)
 const quantityLeft = (line?.quantity ?? 0) - committed.reduce((sum, refund) => sum + (refund.lines.find(item => item.sku === sku)?.quantity ?? 0), 0)
 const neverRecorded = order.taxOpen?.code === 'TAX_NOT_RECORDED'
 const addressRemedy = !!order.tax && !order.tax.transactionId && !!order.payment && !order.reservation && order.shipment?.status !== 'shipped' && remaining > 0 && (!openTax(order) || wholeRefundDue(order))
 const kind: RefundKind = chosen ?? (addressRemedy && wholeRefundDue(order) ? 'address_change' : 'lines')
 const asksTax = kind === 'goodwill' && !lost && !!order.tax
 const baseTotal = kind === 'lines' ? line ? refundedLineCents(order, sku, Number(quantity)) : 0 : kind === 'address_change' ? remaining : cents(amount)
 let taxCents=0,taxProblem=''
 const taxed=!!order.tax||!!order.movedFrom?.taxCents&&kind==='lines'
 if(taxed&&kind!=='address_change'&&Number.isSafeInteger(baseTotal)&&baseTotal>0)try {taxCents=refundTaxAllocation(order,{kind,lines:kind==='lines'?[{sku,quantity:Number(quantity)}]:[],amountCents:baseTotal})?.taxCents??0}catch(error){taxProblem=error instanceof Error?error.message:'The original tax allocation needs reconciliation.'}
 const refundTotal=baseTotal+taxCents
 const valid = !taxProblem && (!asksTax || !!goodwillTax) && (kind !== 'address_change' || addressRemedy) && Number.isSafeInteger(refundTotal) && refundTotal > 0 && refundTotal <= remaining && !committed.some(refund => refund.status === 'pending')
  && (kind !== 'lines' || (Number.isSafeInteger(Number(quantity)) && Number(quantity) > 0 && Number(quantity) <= quantityLeft))
  && (kind !== 'shipping' || baseTotal <= shippingRemaining)
 function choose(value: string) {
  // A lost parcel usually costs the whole order, so that amount is offered first.
  const parcel = value === 'lost_parcel'
  setKind(parcel ? 'goodwill' : value as RefundKind)
  if (parcel !== lost) setAmount(parcel ? (remaining / 100).toFixed(2) : '')
  setLost(parcel)
 }
 async function prepare(event: FormEvent) {
  event.preventDefault()
  if (valid && await run('refund.prepare', { orderId: order.id, revision: order.revision, kind, reason,
   ...(kind === 'lines' ? { lines: [{ sku, quantity: Number(quantity) }] } : kind === 'address_change' ? {} : { amountCents: baseTotal, ...(lost ? { cause: 'lost_parcel' } : {}), ...(asksTax ? goodwillTax === 'share' ? { taxShare: true } : { taxUnchanged: true } : {}) }) })) onCancel?.()
 }
 return <form className="st-stack" onSubmit={event => void prepare(event)}>
  <p className="st-small">{order.movedFrom?`The customer paid in ${order.movedFrom.system}. Refund ${order.movedFrom.recordId} there: Stall records the refund and moves no money.`:order.payment?.source==='staff'?'A person approves the saved amount and reason. Refund recorded by staff; Stall moved no money.':order.payment?.source==='store_credit'?'A person approves returning the saved amount to the original store credit balance.':'A person approves the saved amount and reason before Stripe is called.'} A refund does not record returned stock or restock items.</p>
  <label>Refund type<select value={lost ? 'lost_parcel' : kind} disabled={busy} onChange={event => choose(event.target.value)}><option value="lines">Purchased items</option>{shipped&&<><option value="shipping">Shipping only</option><option value="goodwill">Goodwill</option></>}{(lost || order.shipment?.status === 'shipped' && !!order.shipment.dispatches?.length) && <option value="lost_parcel">Lost parcel</option>}{(addressRemedy || kind === 'address_change') && <option value="address_change">{neverRecorded ? 'Whole payment · sales tax not recorded' : 'Paid to a different address'}</option>}</select></label>
  {kind === 'address_change' ? <p>{neverRecorded ? 'Stripe can no longer record this order’s sales tax, so the order was never fulfilled.' : 'The customer paid for a different full address than the one whose tax was reviewed, so no sales tax was recorded and the order was never fulfilled.'} This refunds {committed.length ? 'the rest of' : 'the whole'} payment, tax included, and cannot be undone; the customer can start a new checkout.</p> : kind === 'lines' ? <div className="st-refund-grid"><label>Order line<select value={sku} disabled={busy} onChange={event => setSku(event.target.value)}>{refundableLines.map(item => <option value={item.sku} key={item.sku}>{item.name} ({item.sku})</option>)}</select></label><label>Refund quantity<input required type="number" min="1" max={quantityLeft} step="1" value={quantity} disabled={busy} onChange={event => setQuantity(event.target.value)} /></label></div>
   : <label>Refund amount · {currencyCode}<input required type="text" inputMode="decimal" value={amount} disabled={busy} placeholder="5.00" onChange={event => setAmount(event.target.value)} /></label>}
  {kind === 'lines' && line?.digitalFile && <p className="st-small">A successful refund revokes all downloads for this order line.</p>}
  <p className="st-small">Refundable value: {money(remaining)}{kind === 'shipping' && <> · Shipping remaining: {money(shippingRemaining)}</>}. Pending refunds count against these limits.</p>
  <label>Reason<input required maxLength={500} value={reason} disabled={busy} onChange={event => setReason(event.target.value)} /></label>
  {asksTax && <fieldset className="st-stack" disabled={busy}><legend>Sales tax · choose one</legend>
   <label className="st-checkbox"><input type="checkbox" checked={goodwillTax === 'share'} onChange={event => setGoodwillTax(event.target.checked ? 'share' : null)} /> The amount includes its share of the sales tax, as for a lower price. Stripe takes that share back.</label>
   <label className="st-checkbox"><input type="checkbox" checked={goodwillTax === 'unchanged'} onChange={event => setGoodwillTax(event.target.checked ? 'unchanged' : null)} /> This goodwill does not change the sales tax already recorded. Refund purchased items or shipping to reverse tax.</label>
  </fieldset>}
  {!!order.tax && kind === 'goodwill' && (lost || goodwillTax === 'share') && <p>{lost && 'The amount includes its share of the sales tax. '}The share is set when the refund is sent. The order then shows it.</p>}
  {taxProblem&&<Notice error>{taxProblem}</Notice>}{taxed&&!taxProblem&&baseTotal>0&&(kind==='lines'||kind==='shipping')&&<p>Includes {money(taxCents)} {taxName.toLowerCase()} from the original purchase.</p>}
  <div className="st-row"><strong>Refund · {money(Number.isFinite(refundTotal) ? refundTotal : 0)}</strong><div className="st-actions"><button disabled={busy || !valid}>Prepare refund</button>{onCancel && <button type="button" className="st-secondary" disabled={busy} onClick={onCancel}>Cancel</button>}</div></div>
 </form>
}
