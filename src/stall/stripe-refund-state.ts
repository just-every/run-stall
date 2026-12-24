import type { Bindings } from '../auth.server'
import { withFailure, withRefund } from './customer-notices'
import { settledStripeWork } from './integration-work'
import { money } from './market'
import { disputeOf, fail, Problem, unrecordedCents, type Order, type Refund, type StripeRefund } from './model'
import { saveOrder } from './store'
import { stripe } from './stripe'

export const page = 100
const minute = 60_000
const live = ['succeeded', 'pending', 'requires_action'], over = ['failed', 'canceled']

/** Stripe's refunds, newest first: those of one payment, or the whole account's after a given one. Only fields this shop checks are read. */
export async function listed(env: Bindings, { intentId, after }: { intentId?: string; after?: string } = {}): Promise<{ refunds: any[]; more: boolean }> {
 const answer = await stripe(env, '/refunds?' + new URLSearchParams({ ...(intentId ? { payment_intent: intentId } : {}), ...(after ? { starting_after: after } : {}), limit: String(page) }))
 if (answer?.object !== 'list' || !Array.isArray(answer.data)) fail('STRIPE_RESPONSE', 'Stripe did not return a readable list of refunds.', 502)
 return { refunds: answer.data, more: answer.has_more === true }
}

// An inquiry (warning_…) takes no money. A dispute that was won, or prevented, gives it back.
const disputeStates: Record<string, string> = { needs_response: 'pending', under_review: 'pending', lost: 'succeeded' }
/** Payments a customer's bank took back, newest first and in the shape of a refund. A closed one that took nothing is listed too, so its note goes. */
export async function disputed(env: Bindings, intentId?: string): Promise<any[]> {
 const answer = await stripe(env, '/disputes?' + new URLSearchParams({ ...(intentId ? { payment_intent: intentId } : {}), limit: String(page) }))
 if (answer?.object !== 'list' || !Array.isArray(answer.data)) fail('STRIPE_RESPONSE', 'Stripe did not return a readable list of disputes.', 502)
 return answer.data.filter((entry: any) => entry?.object === 'dispute').map((entry: any) => ({ object: 'refund', id: entry.id, payment_intent: entry.payment_intent, currency: entry.currency, amount: entry.amount, created: entry.created, status: Object.hasOwn(disputeStates, entry.status) ? disputeStates[entry.status] : undefined, dispute: true }))
}

/** Stripe's own word for why a refund failed, such as `expired_or_canceled_card`. */
export const failureReason = (refund: any): string => typeof refund?.failure_reason === 'string' && /^[a-z_]{1,60}$/.test(refund.failure_reason) ? refund.failure_reason : 'unknown'

const ofPayment = (order: Order, refund: any) => refund?.object === 'refund' && refund.payment_intent === order.payment?.intentId && refund.currency === order.currency
 && /^(re|du|dp)_[A-Za-z0-9_]+$/.test(refund.id) && Number.isSafeInteger(refund.amount) && refund.amount > 0
/** The order's own record of a refund in Stripe. The id Stall sent along finds one whose answer was lost. */
const recorded = (order: Order, refund: any) => order.refunds.find(entry => entry.stripeId === refund.id
 || !entry.stripeId && entry.id === refund.metadata?.stall_refund_id && entry.amountCents === refund.amount)
/** Its own approval is still finishing this one. */
const underway = (entry: Refund) => entry.status === 'pending' && Date.parse(entry.startedAt ?? '') > Date.now() - minute

export const sum = (entries: { amountCents: number }[]) => entries.reduce((total, entry) => total + entry.amountCents, 0)
/** A dispute names the whole charge, also when part of it was refunded before. Only what was still with the shop can go back. */
function withinPayment(order: Order, noted: StripeRefund[]) {
 let left = order.totalCents - sum(order.refunds.filter(refund => refund.status === 'succeeded')) - sum(noted.filter(entry => !entry.dispute && !entry.failed))
 return noted.flatMap(entry => {
  if (!entry.dispute) return [entry]
  const amountCents = Math.min(entry.amountCents, left)
  left -= amountCents
  return amountCents > 0 ? [{ ...entry, amountCents }] : []
 })
}

export type Seen = { order: Order; after: () => D1PreparedStatement[]; action: string }
/** The order as Stripe shows its payment now. No money moves here. A refund only goes forward, from sent to paid to
 * failed, so a list that is late or read twice changes nothing. What the order does not have waits in `stripeRefunds`. */
export function asInStripe(env: Bindings, order: Order, refunds: any[]): Seen {
 const after: (() => D1PreparedStatement[])[] = [], waiting: StripeRefund[] = []
 let next = order, action = 'refund.seen-in-stripe'
 const oldest = refunds.filter(refund => ofPayment(order, refund)).sort((a, b) => a.created - b.created || a.id.localeCompare(b.id))
 for (const refund of oldest) {
  const entry = recorded(next, refund), failed = over.includes(refund.status)
  if (!entry) {
   const noted = order.stripeRefunds?.find(known => known.stripeId === refund.id)
   // One that fails before anyone recorded it stays in sight only if the shop had already been told about it.
   if (noted?.failed || failed && noted) waiting.push({ stripeId: noted.stripeId, amountCents: noted.amountCents, at: noted.at, failed: noted.failed ?? failureReason(refund) })
   else if (live.includes(refund.status)) waiting.push({ stripeId: refund.id, amountCents: refund.amount, at: new Date(refund.created * 1000).toISOString(), ...(refund.status === 'succeeded' ? {} : { pending: true as const }), ...(refund.dispute ? { dispute: true as const } : {}) })
   continue
  }
  if (underway(entry) || failed && ['failed', 'canceled'].includes(entry.status) || !failed && !live.includes(refund.status)) continue
  if (failed && entry.status === 'succeeded') {
   const back = withFailure(env, next, entry, failureReason(refund))
   next = back.order; after.push(back.after); action = 'refund.failed-in-stripe'
   continue
  }
  const status: Refund['status'] = failed ? 'failed' : refund.status === 'succeeded' ? 'succeeded' : 'pending'
  // Paid stays paid, and an attempt Stripe itself ended stays ended. The minute's job then takes the tax back.
  if (entry.status === 'succeeded' || entry.stripeId && [status, 'failed', 'canceled'].includes(entry.status)) continue
  const { refusal: _, ...kept } = entry
  const told = withRefund(env, next, { ...kept, stripeId: refund.id, status, startedAt: entry.startedAt ?? new Date(refund.created * 1000).toISOString(), ...(failed ? { refusal: failureReason(refund) } : {}) })
  next = told.order; after.push(told.after, () => [settledStripeWork(env.DB, `stall-refund-${entry.id}`, refund.id)]); action = 'refund.settled-in-stripe'
 }
 // One already noted stays when newer refunds have pushed it off the page that was read.
 const kept = (order.stripeRefunds ?? []).filter(known => !refunds.some(refund => refund?.id === known.stripeId) && !next.refunds.some(entry => entry.stripeId === known.stripeId))
 const { stripeRefunds: before = [], ...rest } = next, all = withinPayment(next, [...kept, ...waiting])
 if (JSON.stringify(before) !== JSON.stringify(all)) {
  next = all.length ? { ...rest, stripeRefunds: all } : rest
  if (action === 'refund.seen-in-stripe' && [...before, ...all].some(entry => entry.dispute)) action = 'dispute.seen-in-stripe'
 }
 return { order: next, after: () => after.flatMap(statements => statements()), action }
}
/** Saves what Stripe shows, when that differs from the order. A new revision refuses whatever waits on the old amount. */
export async function followStripe(env: Bindings, order: Order, refunds: any[]) {
 const seen = asInStripe(env, order, refunds)
 return seen.order === order ? order : saveOrder(env, seen.order, seen.action, undefined, 'stripe', { before: [], after: seen.after })
}

/** Stripe already gave money back that this order does not have, so the approved refund was not sent. */
export class GivenBack extends Problem {
 constructor(public seen: Seen) {
  super(disputeOf(seen.order) ? 'STRIPE_DISPUTE' : 'STRIPE_REFUND', disputeOf(seen.order)
   ? `Nothing was sent. The customer’s bank took ${money(unrecordedCents(seen.order), seen.order.currency)} of this payment back. Settle the dispute in Stripe first.`
   : `Nothing was sent. Stripe already shows ${money(unrecordedCents(seen.order), seen.order.currency)} refunded on this payment that this order does not have. Record that refund on the order first. Then decide what is still owed.`)
 }
}
/** The last look before money leaves: what has Stripe given back for this payment? Answers this same refund when Stripe already has it. */
export async function beforeRefund(env: Bindings, order: Order, refund: Refund) {
 const unsent = 'Nothing was sent, and the approval is kept.'
 const { refunds, more } = await listed(env, { intentId: order.payment!.intentId }).catch(error => {
  if (error instanceof Problem) fail(error.code, `Stripe did not say what was already refunded on this payment. ${unsent} Reconcile the order once Stripe answers.`, 503)
  throw error
 })
 if (more) fail('STRIPE_RECOVERY', `Stripe holds more than ${page} refunds of this payment. ${unsent} Settle this order in Stripe.`)
 const same = refunds.find(entry => entry?.metadata?.stall_refund_id === refund.id)
 if (same) return same
 // A restricted key may not read disputes. What the minute's job noted still counts.
 try { refunds.push(...await disputed(env, order.payment!.intentId)) } catch (error) { if (!(error instanceof Problem)) throw error }
 const seen = asInStripe(env, order, refunds)
 if (unrecordedCents(seen.order)) throw new GivenBack(seen)
}
