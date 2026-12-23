import type { Bindings } from '../auth.server'
import { Problem } from './model'
import { stripe } from './stripe'

const perRun = 5, days = 60

/** What Stripe kept of one payment: null when it took the fee in another currency, undefined while Stripe has not booked it yet. */
async function chargedFee(env: Bindings, intentId: string, currency: string): Promise<number | null | undefined> {
 const intent = await stripe(env, `/payment_intents/${encodeURIComponent(intentId)}?expand[]=latest_charge.balance_transaction`)
 const booked = intent?.latest_charge?.balance_transaction
 if (!booked || typeof booked !== 'object') return undefined
 return booked.currency === currency && Number.isSafeInteger(booked.fee) && booked.fee >= 0 ? booked.fee : null
}

/** Part of the minute's job: note Stripe's fee beside each payment it confirmed.
 * The order's revision stays, so an approval or an agent's call waiting on it still holds.
 * If another write replaces the order meanwhile, the next run notes the fee again. */
export async function recordPaymentFees(env: Bindings) {
 if (!env.STRIPE_SECRET_KEY) return
 const since = new Date(Date.now() - days * 86400000).toISOString()
 // In no fixed order, so payments Stripe cannot answer for never hold up the rest.
 const { results } = await env.DB.prepare(`SELECT id,json_extract(value_json,'$.payment.intentId') AS intentId,json_extract(value_json,'$.currency') AS currency FROM st_orders
  WHERE json_extract(value_json,'$.payment.intentId') IS NOT NULL AND json_type(value_json,'$.payment.feeCents') IS NULL AND json_extract(value_json,'$.payment.paidAt')>?
  ORDER BY random() LIMIT ${perRun}`).bind(since).all<{ id: string; intentId: string; currency: string }>()
 await Promise.all(results.map(async ({ id, intentId, currency }) => {
  let fee: number | null | undefined
  try { fee = await chargedFee(env, intentId, currency) }
  // Stripe did not answer. The fee stays unknown, and reports say so, until a later run reads it.
  catch (error) { if (error instanceof Problem) return; throw error }
  if (fee === undefined) return
  await env.DB.prepare("UPDATE st_orders SET value_json=json_set(value_json,'$.payment.feeCents',?) WHERE id=? AND json_extract(value_json,'$.payment.intentId')=?").bind(fee, id, intentId).run()
 }))
}
