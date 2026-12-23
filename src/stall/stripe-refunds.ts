import type { Bindings } from '../auth.server'
import { sendNotices, withRefund } from './customer-notices'
import { exactRevision } from './fulfilment'
import { refusedStripeWork } from './integration-work'
import { money } from './market'
import { actorLabel, approval, fail, Problem, text, unrecordedRefunds, type Actor, type Order, type Refund } from './model'
import { stripeRefundLabel } from './payment-labels'
import { refundValue } from './refund-values'
import { approvedQuantities, canRetryReturnRefund, parseInspection } from './returns/inspection'
import { fulfillmentStarted } from './returns/eligibility'
import { requireDecider } from './returns/policy'
import { acceptCancellation } from './returns/shop-cancel'
import { observeShipment } from './shipment-sync'
import { readOrder, saveOrder } from './store'
import { followStripe, listed, page } from './stripe-refund-state'
import { ensureRefundTax } from './tax/transactions'

const day = 86400000
// Stripe can fail a refund weeks after it reported it paid.
const watched = 90 * day, sweep = 'stripe-refund-sweep'

/** One older page each minute, from the newest page back through the watched days and then around again. A shop whose
 * refunds all fit on the newest page never needs it. */
async function olderPage(env: Bindings, newest: Awaited<ReturnType<typeof listed>>) {
 const goesOn = ({ refunds, more }: typeof newest) => more && refunds.at(-1)?.created * 1000 > Date.now() - watched
 const forget = () => env.DB.prepare('DELETE FROM st_operations WHERE key=?').bind(sweep).run()
 const saved = await env.DB.prepare('SELECT value_json FROM st_operations WHERE key=?').bind(sweep).first<{ value_json: string }>()
 if (!goesOn(newest)) { if (saved) await forget(); return [] }
 let older: typeof newest
 // A place another Stripe account does not know, or no answer: start again from the newest page.
 try { older = await listed(env, { after: saved ? JSON.parse(saved.value_json).after : newest.refunds.at(-1).id }) }
 catch (error) { if (!(error instanceof Problem)) throw error; await forget(); return [] }
 if (goesOn(older)) await env.DB.prepare('INSERT INTO st_operations(key,value_json) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json').bind(sweep, JSON.stringify({ after: older.refunds.at(-1).id })).run()
 else await forget()
 return older.refunds
}

/** Part of the minute's job: every order follows what Stripe did with its payment. One refunded in Stripe itself says so
 * until a person records it, one whose answer was lost is settled, and one that failed after it was paid stands open again.
 * Webhooks are not needed for this, so one that is late, repeated or missing changes nothing. */
export async function noteStripeRefunds(env: Bindings) {
 if (!env.STRIPE_SECRET_KEY || !await env.DB.prepare("SELECT 1 FROM st_orders WHERE json_extract(value_json,'$.payment.intentId') IS NOT NULL LIMIT 1").first()) return
 let newest: Awaited<ReturnType<typeof listed>>
 // Stripe did not answer. The next minute asks again.
 try { newest = await listed(env) } catch (error) { if (error instanceof Problem) return; throw error }
 const refunds = [...newest.refunds, ...await olderPage(env, newest)]
 const intents = [...new Set(refunds.map(refund => refund?.payment_intent).filter(intent => typeof intent === 'string'))]
 const { results } = await env.DB.prepare("SELECT value_json,revision FROM st_orders WHERE json_extract(value_json,'$.payment.intentId') IN (SELECT value FROM json_each(?))").bind(JSON.stringify(intents)).all<{ value_json: string; revision: string }>()
 for (const { value_json, revision } of results) {
  const order: Order = { ...JSON.parse(value_json), revision }
  try { await followStripe(env, order, refunds) }
  // Another write came first. The next minute reads the order again.
  catch (error) { if ((await readOrder(env.DB, order.id)).revision === revision) throw error }
 }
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

/** The goods a person says the refund in Stripe was for. Their price has to be what Stripe paid back, so sold units and money agree. */
function refundedGoods(order: Order, lines: unknown, found: { amountCents: number }[]) {
 if (found.length !== 1) fail('LINES', `Stripe shows ${found.length} refunds to record here. Name the goods only when there is one.`, 400)
 if (order.tax) fail('LINES', 'This order has sales tax, which only a refund made in Stall can reverse for its goods. Record it without goods.', 400)
 const value = refundValue(order, { kind: 'lines', lines }), [{ amountCents }] = found
 if (value.amountCents !== amountCents) fail('LINES', `These goods cost ${money(value.amountCents, order.currency)} and Stripe paid back ${money(amountCents, order.currency)}. Choose the goods it was for, or record it without goods.`, 400)
 return value
}

/** A person records what was refunded in Stripe itself. Stripe is only read, so no money moves here. When nothing was sent
 * and the whole payment is back with the customer, the order closes as canceled. */
export async function recordStripeRefunds(env: Bindings, actor: Actor, p: Record<string, unknown>) {
 requireDecider(actor)
 if (Object.keys(p).some(key => !['orderId', 'revision', 'reason', 'lines'].includes(key))) fail('INPUT', 'Supply the order, its reviewed revision, the reason for the refund and, if you know them, the goods it was for.', 400)
 let order = await readOrder(env.DB, text(p.orderId, 'Order'))
 exactRevision(order, p)
 if (!order.payment?.intentId) fail('PAYMENT', 'Only a payment that Stripe confirmed can have a refund in Stripe.')
 const { refunds, more } = await listed(env, { intentId: order.payment.intentId })
 if (more) fail('STRIPE_RECOVERY', `Stripe holds more than ${page} refunds of this payment. Settle this order in Stripe.`)
 const { revision } = order
 order = await followStripe(env, order, refunds)
 // An approval that Stripe never received cannot finish. A day later no request is still on its way.
 const lost = order.refunds.filter(refund => refund.status === 'pending' && !refund.stripeId && Date.parse(refund.startedAt ?? '') < Date.now() - day
  && !refunds.some(entry => entry?.metadata?.stall_refund_id === refund.id))
 const found = unrecordedRefunds(order)
 // Clearing one that failed records nothing, so it needs no reason.
 const reason = found.length ? text(p.reason, 'Refund reason', 500) : ''
 // An unapproved draft goes once Stripe's refund is recorded: what it offered may be what Stripe already paid.
 const known = order.refunds.filter(refund => !found.length || refund.status !== 'draft').map(refund => lost.includes(refund) ? { ...refund, status: 'failed' as const } : refund)
 if (known.some(refund => refund.status === 'pending')) fail('REFUND_PENDING', 'Reconcile the open refund on this order first.')
 if (found.some(refund => refund.pending)) fail('REFUND_PENDING', 'Stripe is still working on this refund. Record it when Stripe shows that it succeeded.')
 // Looking was enough: what Stripe shows is on the order now.
 if (!found.length && !lost.length && !order.stripeRefunds && order.revision !== revision) return sendNotices(env, order)
 if (!found.length && !lost.length && !order.stripeRefunds) fail('STRIPE_REFUND', 'Stripe shows no refund of this payment that this order does not already have.')
 const sum = (entries: { amountCents: number }[]) => entries.reduce((total, entry) => total + entry.amountCents, 0)
 const before = sum(known.filter(refund => refund.status === 'succeeded'))
 if (before + sum(found) > order.totalCents) fail('REFUND_LIMIT', 'The refunds on this order and in Stripe add up to more than was paid. Compare them in Stripe.')
 const goods = p.lines === undefined ? undefined : refundedGoods({ ...order, refunds: known }, p.lines, found)

 if (found.length) order = await observeShipment(env, actor, order)
 // Sales tax that Stripe Tax recorded is reversed only by a refund made here, so a taxed order never closes this way.
 const closes = found.length > 0 && before + sum(found) === order.totalCents && !fulfillmentStarted(order) && !order.tax && !!order.customerEmail
 const caseId = closes ? await acceptCancellation(env, actor, order, reason) : undefined
 if (closes) order = await readOrder(env.DB, order.id)
 const { stripeRefunds: _, ...cleared } = order
 let next: Order = { ...cleared, refunds: known, ...(closes ? { shipment: undefined } : {}) }
 const events: (() => D1PreparedStatement[])[] = []
 for (const [index, { stripeId, amountCents, at }] of found.entries()) {
  const closing = closes && index === found.length - 1
  const left = order.lines.map(({ sku, quantity }) => ({ sku, quantity: quantity - next.refunds.filter(refund => refund.status === 'succeeded').reduce((n, refund) => n + (refund.lines.find(line => line.sku === sku)?.quantity ?? 0), 0) }))
  const value: Pick<Refund, 'kind' | 'lines' | 'taxTreatment' | 'accountingCategory' | 'returnCaseId'> =
   closing ? { kind: 'cancellation', lines: left.filter(line => line.quantity > 0), taxTreatment: 'no_tax_recorded', accountingCategory: 'cancellation', returnCaseId: caseId }
   : (!order.tax && await returnOf(env, next, amountCents)) || goods
    || { kind: 'goodwill', lines: [], taxTreatment: order.tax ? 'goodwill_tax_unchanged' : 'no_tax_recorded', accountingCategory: 'goodwill' }
  const paid = withRefund(env, next, { id: crypto.randomUUID(), ...value, amountCents, reason, status: 'succeeded', preparedBy: actorLabel(actor), approval: approval(actor, order.revision), startedAt: at, stripeId, label: stripeRefundLabel })
  next = paid.order
  events.push(paid.after)
 }
 let saved = await saveOrder(env, next, found.length ? 'refund.recorded-from-stripe' : 'refund.checked-in-stripe', actor, 'stripe',
  { before: [], after: () => [...lost.map(refund => refusedStripeWork(env.DB, `stall-refund-${refund.id}`)), ...events.flatMap(event => event())] })
 for (const refund of next.refunds.slice(known.length)) saved = await ensureRefundTax(env, saved, refund)
 return sendNotices(env, saved)
}
