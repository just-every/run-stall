import type { Bindings } from '../auth.server'
import { digest } from './access'
import { sendNotices, withRefund } from './customer-notices'
import { exactRevision } from './fulfilment'
import { refusedStripeWork } from './integration-work'
import { actorLabel, approval, disputeOf, fail, Problem, refuseUnrecorded, text, type Actor, type Order, type Refund, type StripeRefund } from './model'
import { disputeLabel, stripeRefundLabel } from './payment-labels'
import { refundValue } from './refund-values'
import { taxNeverRecordable } from './refunds'
import { approvedQuantities, canRetryReturnRefund, parseInspection } from './returns/inspection'
import { fulfillmentStarted } from './returns/eligibility'
import { requireDecider } from './returns/policy'
import { acceptCancellation } from './returns/shop-cancel'
import { observeShipment } from './shipment-sync'
import { readOrder, saveOrder } from './store'
import { stripe } from './stripe'
import { ensureRefundTax } from './tax/transactions'

const page = 100, day = 86400000

const sum = (entries: { amountCents: number }[]) => entries.reduce((total, entry) => total + entry.amountCents, 0)

/** Stripe's refunds, newest first. Only fields this shop checks are read. */
async function listed(env: Bindings, intentId?: string): Promise<{ refunds: any[]; more: boolean }> {
 const answer = await stripe(env, '/refunds?' + new URLSearchParams({ ...(intentId ? { payment_intent: intentId } : {}), limit: String(page) }))
 if (answer?.object !== 'list' || !Array.isArray(answer.data)) fail('STRIPE_RESPONSE', 'Stripe did not return a readable list of refunds.', 502)
 return { refunds: answer.data, more: answer.has_more === true }
}
// An inquiry (warning_…) takes no money. A dispute that was won, or prevented, gives it back.
const disputeStates: Record<string, string> = { needs_response: 'pending', under_review: 'pending', lost: 'succeeded' }
/** Payments a customer's bank took back, newest first and in the shape of a refund. A closed one that took nothing is listed too, so its note goes. */
async function disputed(env: Bindings, intentId?: string): Promise<any[]> {
 const answer = await stripe(env, '/disputes?' + new URLSearchParams({ ...(intentId ? { payment_intent: intentId } : {}), limit: String(page) }))
 if (answer?.object !== 'list' || !Array.isArray(answer.data)) fail('STRIPE_RESPONSE', 'Stripe did not return a readable list of disputes.', 502)
 return answer.data.filter((entry: any) => entry?.object === 'dispute').map((entry: any) => ({ object: 'refund', id: entry.id, payment_intent: entry.payment_intent, currency: entry.currency, amount: entry.amount, created: entry.created, status: disputeStates[entry.status], dispute: true }))
}
/** The refunds and disputes of this order's payment that did not start on this order and are not recorded on it.
 * A draft was never sent to Stripe from here: one that Stripe has made is the work of the shop this order was restored from. */
function unrecorded(order: Order, refunds: any[]): StripeRefund[] {
 const found: StripeRefund[] = refunds.flatMap(refund => {
  if (refund?.object !== 'refund' || refund.payment_intent !== order.payment?.intentId || refund.currency !== order.currency
   || !/^(re|du|dp)_[A-Za-z0-9_]+$/.test(refund.id) || !Number.isSafeInteger(refund.amount) || refund.amount <= 0 || !['succeeded', 'pending', 'requires_action'].includes(refund.status)
   || order.refunds.some(known => known.stripeId === refund.id || known.id === refund.metadata?.stall_refund_id && known.status !== 'draft')) return []
  return [{ stripeId: refund.id as string, amountCents: refund.amount as number, at: new Date(refund.created * 1000).toISOString(), ...(refund.status === 'succeeded' ? {} : { pending: true as const }), ...(refund.dispute ? { dispute: true as const } : {}) }]
 }).sort((a, b) => a.at.localeCompare(b.at) || a.stripeId.localeCompare(b.stripeId))
 // A dispute names the whole charge, also when part of it was refunded before.
 let left = order.totalCents - sum(order.refunds.filter(refund => refund.status === 'succeeded')) - sum(found.filter(entry => !entry.dispute))
 return found.flatMap(entry => {
  if (!entry.dispute) return [entry]
  const amountCents = Math.min(entry.amountCents, left)
  left -= amountCents
  return amountCents > 0 ? [{ ...entry, amountCents }] : []
 })
}
const noted = ({ stripeRefunds: _, ...order }: Order, found: StripeRefund[]): Order => found.length ? { ...order, stripeRefunds: found } : order

/** Part of the minute's job: an order whose payment someone refunded in Stripe itself, or a customer's bank took back, says so until a person records it.
 * The order gets a new revision, so an approval or an agent's call that waits on the old amount is refused. */
export async function noteStripeRefunds(env: Bindings) {
 if (!env.STRIPE_SECRET_KEY || !await env.DB.prepare("SELECT 1 FROM st_orders WHERE json_extract(value_json,'$.payment.intentId') IS NOT NULL LIMIT 1").first()) return
 let recent: any[]
 // Stripe did not answer. The next minute asks again.
 try { recent = (await listed(env)).refunds } catch (error) { if (error instanceof Problem) return; throw error }
 // A restricted key may not read disputes. What was noted stays, and refunds are still seen.
 try { recent.push(...await disputed(env)) } catch (error) { if (!(error instanceof Problem)) throw error }
 const intents = [...new Set(recent.map(refund => refund?.payment_intent).filter(intent => typeof intent === 'string'))]
 const { results } = await env.DB.prepare("SELECT id FROM st_orders WHERE json_extract(value_json,'$.payment.intentId') IN (SELECT value FROM json_each(?))").bind(JSON.stringify(intents)).all<{ id: string }>()
 for (const { id } of results) {
  const order = await readOrder(env.DB, id), found = unrecorded(order, recent)
  // One already noted stays when newer refunds have pushed it off this page.
  const kept = (order.stripeRefunds ?? []).filter(entry => !recent.some(refund => refund?.id === entry.stripeId))
  const next = [...kept, ...found]
  if (JSON.stringify(next) === JSON.stringify(order.stripeRefunds ?? [])) continue
  try { await saveOrder(env, noted(order, next), [...next, ...order.stripeRefunds ?? []].some(entry => entry.dispute) ? 'dispute.seen-in-stripe' : 'refund.seen-in-stripe') }
  // Another write came first. The next minute reads the order again.
  catch (error) { if ((await readOrder(env.DB, id)).revision === order.revision) throw error }
 }
}

/** Before the first refund of an order from an archive: the shop it was copied from may have paid one since, which the minute's job has not seen yet. */
export async function refuseRefundedSince(env: Bindings, order: Order) {
 if (!order.trackingMailRestored || !order.payment?.intentId) return
 const found = unrecorded(order, (await listed(env, order.payment.intentId)).refunds)
 if (found.length) refuseUnrecorded(await saveOrder(env, noted(order, found), 'refund.seen-in-stripe'))
}

/** The same refund at Stripe always gets the same ID here. */
async function idFor(stripeId: string) {
 const hash = await digest(`stripe-refund:${stripeId}`)
 return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-8${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`
}
/** The one inspected return whose refund is exactly this amount. */
async function returnOf(env: Bindings, order: Order, amountCents: number) {
 const { results } = await env.DB.prepare(`SELECT c.id,r.inspection_json AS inspection FROM st_return_cases c JOIN st_return_receipts r ON r.request_id=c.id AND r.order_id=c.order_id
  WHERE c.order_id=? AND c.kind='return' AND c.state='accepted'`).bind(order.id).all<{ id: string; inspection: string | null }>()
 const matches = results.flatMap(row => {
  const inspection = parseInspection(row.inspection), lines = inspection ? approvedQuantities(inspection) : []
  if (!lines.length || order.refunds.some(refund => refund.returnCaseId === row.id && !canRetryReturnRefund(refund.status))) return []
  try { const value = refundValue(order, { kind: 'lines', lines }); return value.amountCents === amountCents ? [{ ...value, returnCaseId: row.id }] : [] }
  catch (error) { if (error instanceof Problem) return []; throw error }
 })
 return matches.length === 1 ? matches[0] : undefined
}

/** A person records what was refunded in Stripe itself, or lost in a dispute. Stripe is only read, so no money moves here. When nothing was sent
 * and the whole payment is back with the customer, the order closes as canceled. */
export async function recordStripeRefunds(env: Bindings, actor: Actor, p: Record<string, unknown>) {
 requireDecider(actor)
 if (Object.keys(p).some(key => !['orderId', 'revision', 'reason'].includes(key))) fail('INPUT', 'Supply the order, its reviewed revision and the reason for the refund.', 400)
 const reason = text(p.reason, 'Refund reason', 500)
 let order = await readOrder(env.DB, text(p.orderId, 'Order'))
 exactRevision(order, p)
 if (!order.payment?.intentId) fail('PAYMENT', 'Only a payment that Stripe confirmed can have a refund in Stripe.')
 const { refunds, more } = await listed(env, order.payment.intentId)
 try { refunds.push(...await disputed(env, order.payment.intentId)) } catch (error) { if (!(error instanceof Problem) || disputeOf(order)) throw error }
 if (more) fail('STRIPE_RECOVERY', `Stripe holds more than ${page} refunds of this payment. Settle this order in Stripe.`)
 // An approval that Stripe never received cannot finish. A day later no request is still on its way.
 const lost = order.refunds.filter(refund => refund.status === 'pending' && !refund.stripeId && Date.parse(refund.startedAt ?? '') < Date.now() - day
  && !refunds.some(entry => entry?.metadata?.stall_refund_id === refund.id))
 const found = unrecorded(order, refunds)
 // An unapproved draft goes once Stripe's refund is recorded: what it offered may be what Stripe already paid.
 const known = order.refunds.filter(refund => !found.length || refund.status !== 'draft').map(refund => lost.includes(refund) ? { ...refund, status: 'failed' as const } : refund)
 if (known.some(refund => refund.status === 'pending')) fail('REFUND_PENDING', 'Reconcile the open refund on this order first.')
 if (found.some(refund => refund.pending && refund.dispute)) refuseUnrecorded({ stripeRefunds: found })
 if (found.some(refund => refund.pending)) fail('REFUND_PENDING', 'Stripe is still working on this refund. Record it when Stripe shows that it succeeded.')
 if (!found.length && !lost.length && !order.stripeRefunds) fail('STRIPE_REFUND', 'Stripe shows no refund of this payment that this order does not already have.')
 const before = sum(known.filter(refund => refund.status === 'succeeded'))
 if (before + sum(found) > order.totalCents) fail('REFUND_LIMIT', 'The refunds on this order and in Stripe add up to more than was paid. Compare them in Stripe.')

 if (found.length) order = await observeShipment(env, actor, order)
 // Sales tax that can never be recorded has no share to take back. When the whole payment is back, nothing is left to do.
 const neverRecorded = found.length > 0 && !order.reservation && !fulfillmentStarted(order) && await taxNeverRecordable(env, order)
 const returned = found.length > 0 && before + sum(found) === order.totalCents
 const closes = returned && !neverRecorded && !fulfillmentStarted(order) && !!order.customerEmail
 const caseId = closes ? await acceptCancellation(env, actor, order, reason) : undefined
 if (closes) order = await readOrder(env.DB, order.id)
 let next: Order = { ...noted(order, []), refunds: known, ...(closes ? { shipment: undefined } : {}) }
 const events: (() => D1PreparedStatement[])[] = []
 for (const [index, { stripeId, amountCents, at, dispute }] of found.entries()) {
  const last = index === found.length - 1, closing = closes && last
  const left = order.lines.map(({ sku, quantity }) => ({ sku, quantity: quantity - next.refunds.filter(refund => refund.status === 'succeeded').reduce((n, refund) => n + (refund.lines.find(line => line.sku === sku)?.quantity ?? 0), 0) }))
  // Stripe refunds money without touching the tax it recorded. The refund names no goods, so its share of the tax goes back.
  const taxTreatment = order.tax ? 'proportional_tax_reversed' : 'no_tax_recorded'
  const value: Pick<Refund, 'kind' | 'lines' | 'taxTreatment' | 'taxAllocation' | 'accountingCategory' | 'returnCaseId'> =
   neverRecorded && returned && last ? { kind: 'address_change', lines: [], taxTreatment: 'sale_never_recorded', accountingCategory: 'address_change' }
   : closing ? { kind: 'cancellation', lines: left.filter(line => line.quantity > 0), taxTreatment, accountingCategory: 'cancellation', returnCaseId: caseId }
   : await returnOf(env, next, amountCents) ?? { kind: 'goodwill', lines: [], taxTreatment, accountingCategory: 'goodwill' }
  // The ID names this refund's tax at Stripe. It stays the same when the shop is restored from an archive and records the refund again.
  const { stall_order_id: madeFor, stall_refund_id: madeAs } = refunds.find(refund => refund.id === stripeId).metadata ?? {}
  const id = madeFor === order.id && typeof madeAs === 'string' && /^[a-f0-9-]{36}$/.test(madeAs) && !next.refunds.some(refund => refund.id === madeAs) ? madeAs : await idFor(stripeId)
  const paid = withRefund(env, next, { id, ...value, amountCents, reason, status: 'succeeded', preparedBy: actorLabel(actor), approval: approval(actor, order.revision), startedAt: at, stripeId, label: dispute ? disputeLabel : stripeRefundLabel })
  next = paid.order
  events.push(paid.after)
 }
 let saved = await saveOrder(env, next, found.length ? 'refund.recorded-from-stripe' : 'refund.checked-in-stripe', actor, 'stripe',
  { before: [], after: () => [...lost.map(refund => refusedStripeWork(env.DB, `stall-refund-${refund.id}`)), ...events.flatMap(event => event())] })
 if (!neverRecorded) for (const refund of next.refunds.slice(known.length)) saved = await ensureRefundTax(env, saved, refund)
 return sendNotices(env, saved)
}
