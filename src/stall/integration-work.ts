import type { Bindings } from '../auth.server'
import { fail, type Problem } from './model'
import { changed, digest } from './access'

export type StripeWork = {
 id: string; orderId: string; kind: 'checkout' | 'refund'; intentHash: string;
 status: 'prepared' | 'uncertain' | 'response_observed'; attempts: number; attemptedAt: string;
 observedAt: string | null; providerId: string | null; errorCode: string | null;
}
const columns = 'id,order_id AS orderId,kind,intent_hash AS intentHash,status,attempts,attempted_at AS attemptedAt,observed_at AS observedAt,provider_id AS providerId,error_code AS errorCode'
export async function stripeWork(db: D1Database, limit?: number) {
 const query = `SELECT ${columns} FROM st_stripe_work ORDER BY attempted_at DESC,id${limit === undefined ? '' : ' LIMIT ?'}`
 return (await (limit === undefined ? db.prepare(query) : db.prepare(query).bind(limit)).all<StripeWork>()).results
}

export const refusedCheckoutTax = (db: D1Database, orderId: string) =>
 db.prepare(`SELECT 1 FROM st_stripe_work WHERE order_id=? AND kind='checkout'
  AND status='prepared' AND attempts=0 AND provider_id IS NULL AND error_code='TAX_CHANGED'`).bind(orderId).first()

type CheckoutRefusal = 'TAX_CHANGED' | 'CHECKOUT_EXPIRED'
export function refuseCheckout(code: CheckoutRefusal): never {
 if (code === 'TAX_CHANGED') fail(code, 'The reviewed tax quote no longer applies. Review a fresh quote before payment.')
 fail(code, 'The time to pay for this order ran out and no payment was taken. Review the basket and pay again.')
}

type StripeIntent = { id: string; orderId: string; kind: StripeWork['kind']; value: unknown; taxGuard?: { sql: string; values: unknown[] } }
const notRefused = "error_code IS NOT 'TAX_CHANGED' AND error_code IS NOT 'CHECKOUT_EXPIRED'"

/** A competing first send wins over a late refusal. Otherwise retain the first reason
 * for closing this unsent checkout, including an expiry already recorded on the order. */
function refuseUnsent(db: D1Database, id: string, code: CheckoutRefusal) {
 return db.prepare(`UPDATE st_stripe_work SET error_code=CASE
   WHEN NOT (${notRefused}) THEN error_code
   WHEN EXISTS (SELECT 1 FROM st_orders WHERE id=st_stripe_work.order_id
    AND json_extract(value_json,'$.checkoutExpiredAt') IS NOT NULL) THEN 'CHECKOUT_EXPIRED'
   ELSE ? END
  WHERE id=? AND kind='checkout' AND status='prepared' AND attempts=0 AND provider_id IS NULL
  RETURNING error_code AS code`).bind(code, id).first<{ code: CheckoutRefusal }>()
}

/** Claim the only write before crossing the network. An interrupted/unknown
 * attempt is observation-only thereafter, including on another Worker/restore.
 * A preflight that finds the operation already at Stripe answers it, and nothing is sent. */
export async function stripeWrite(env: Bindings, intent: StripeIntent, send: () => Promise<any>, recover: (id?: string) => Promise<any>, allowCreate: boolean, preflight: () => unknown) {
 const hash = await digest(JSON.stringify(intent.value)), at = new Date().toISOString()
 if (allowCreate) await env.DB.prepare("INSERT OR IGNORE INTO st_stripe_work(id,order_id,kind,intent_hash,status,attempts,attempted_at) VALUES(?,?,?,?,?,0,?)").bind(intent.id, intent.orderId, intent.kind, hash, 'prepared', at).run()
 const read = () => env.DB.prepare(`SELECT ${columns} FROM st_stripe_work WHERE id=?`).bind(intent.id).first<StripeWork>()
 let work = await read()
 // A duplicate must not claim an unknown legacy row before its original
 // creator has prepared the journal. It can only observe, never insert a block.
 if (!work) return recover()
 if (work.intentHash !== hash || work.orderId !== intent.orderId || work.kind !== intent.kind) fail('IDEMPOTENCY', 'This provider operation belongs to a different commercial intent.')
 const observe = async (result: any) => {
  if (typeof result?.id !== 'string' || !(intent.kind === 'checkout' ? /^cs_[A-Za-z0-9_]+$/ : /^re_[A-Za-z0-9_]+$/).test(result.id)) fail('STRIPE_RESPONSE', 'Stripe did not return an operation reference. Reconcile the original operation.', 502)
  await env.DB.prepare("UPDATE st_stripe_work SET status='response_observed',provider_id=?,observed_at=?,error_code=NULL WHERE id=?").bind(result.id, new Date().toISOString(), intent.id).run()
  return result
 }
 const { taxGuard } = intent
 try {
  let claimed = false, found: unknown
  if (work.status === 'prepared') {
   // Only a row never claimed for the network may make its first request.
   // Configuration/age refusals leave it demonstrably unsent and recoverable.
   found = await preflight()
   if (!found) {
    const claim = await env.DB.prepare(`UPDATE st_stripe_work SET status='uncertain',attempts=1,attempted_at=?,error_code=NULL
     WHERE id=? AND status='prepared' AND attempts=0${taxGuard ? ` AND ${notRefused} AND (${taxGuard.sql})` : ''}`)
     .bind(at, intent.id, ...(taxGuard?.values ?? [])).run()
    claimed = claim.meta.changes === 1
    if (!claimed) {
     work = await read()
     // A competing claim can only be observed. An unchanged, unsent row failed the guard.
     if (taxGuard && work?.status === 'prepared' && work.attempts === 0) refuseCheckout('TAX_CHANGED')
    }
   }
  }
  return await observe(found ?? (claimed ? await send() : await recover(work?.providerId ?? undefined)))
 } catch (error) {
  const code = (error as Problem)?.code
  if (taxGuard && (code === 'TAX_CHANGED' || code === 'CHECKOUT_EXPIRED')) {
   const refusal = await refuseUnsent(env.DB, intent.id, code)
   if (!refusal) return observe(await recover((await read())?.providerId ?? undefined))
   if (refusal.code !== code) refuseCheckout(refusal.code)
   throw error
  }
  // Never retain provider bodies, credentials, addresses or arbitrary error text.
  await env.DB.prepare(`UPDATE st_stripe_work SET error_code=? WHERE id=?${taxGuard ? ` AND ${notRefused}` : ''}`).bind(typeof code === 'string' && /^[A-Z][A-Z0-9_]{0,79}$/.test(code) ? code : 'STRIPE_UNAVAILABLE', intent.id).run()
  throw error
 }
}

/** Written together with the order that learned the answer. */
export const settledStripeWork = (db: D1Database, id: string, providerId: string) =>
 db.prepare("UPDATE st_stripe_work SET status='response_observed',provider_id=?,observed_at=?,error_code=NULL WHERE id=? AND (provider_id IS NULL OR provider_id=?)").bind(providerId, new Date().toISOString(), id, providerId)
export async function observedStripeWork(db: D1Database, id: string, providerId: string) {
 await settledStripeWork(db, id, providerId).run()
}
/** Nothing was sent for this row. It goes in the same write that takes the approval back, and a send in flight stops that write. */
export const unsentStripeWork = (db: D1Database, id: string) => [db.prepare("DELETE FROM st_stripe_work WHERE id=? AND status='prepared' AND attempts=0").bind(id), changed(db)]

/** Stripe never made this refund, so its request is no longer an open question. The order keeps the failed attempt. */
export const refusedStripeWork = (db: D1Database, id: string) => db.prepare('DELETE FROM st_stripe_work WHERE id=? AND provider_id IS NULL').bind(id)

/** Public commercial fields only; intent fingerprints remain internal. */
export function workRecord(work: StripeWork) {
 const { intentHash, ...record } = work
 return record
}
