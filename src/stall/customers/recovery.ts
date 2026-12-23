import type { Bindings } from '../../auth.server'
import { operatorMail } from '../../mail.server.mjs'
import { changed, digest, systemAudit } from '../access'
import { fail, Problem, type Line } from '../model'
import { priceLine, priceLines, type Selected } from '../order-selection'
import { catalogueForPricing, decimal } from '../pier'
import { readOrder } from '../store'
import { checkoutSession, validateSession } from '../stripe'
import { cartCreate, cartPublic, type CartContext, type NativeCart } from './cart'
import { customerCommit } from './account'
import { canWait, isStop, type MailRefusal } from '../order-notices'
import { askRelay, learnRefusal, policy, stopOf } from './stops'

const day = 24 * 60 * 60 * 1000
const linkLifetime = 7 * day
const allowed = `r.policy_version=${policy} AND NOT EXISTS (
 SELECT 1 FROM st_customer_suppressions WHERE email_hash=r.email_hash AND channel='email'
)`
const source = `st_cart_recovery r JOIN st_shop_carts c ON c.id=r.cart_id AND c.owner_email IS NOT NULL`
const unavailable = () => fail('RECOVERY_UNAVAILABLE', 'This basket link expired, was already used, or the reminder was canceled.', 404)
type Snapshot = Pick<Line, 'sku' | 'unitCents' | 'quantity'>[]
type Recovery = { cart_id: string; email_hash: string; snapshot_json: string; owner_email: string; revision: string; checkout_key: string | null; order_id: string | null; value_json: string; expires_at: number }

export function reminderMailEnabled(env: Bindings) {
 return !!env.MAIL_FROM && env.AUTH_LOCAL !== 'true' && env.RER_DEMO !== '1' && !!operatorMail(env)
}

export async function reminderOptions(env: Bindings, ctx: CartContext) {
 if (!ctx.actor || !reminderMailEnabled(env)) return null
 const address = ctx.actor.email.toLowerCase(), hash = await digest(address)
 const row = await env.DB.prepare(`SELECT ${policy} AS policyVersion, EXISTS (
  SELECT 1 FROM ${source} WHERE r.email_hash=? AND r.cart_revision=c.revision AND r.token_hash IS NULL AND r.expires_at>? AND ${allowed}
 ) AS pending WHERE NOT EXISTS (SELECT 1 FROM st_customer_suppressions WHERE email_hash=? AND channel='email')`)
  .bind(hash, Date.now(), hash).first<{ policyVersion: string; pending: number }>()
 return row ? { policyVersion: row.policyVersion, pending: !!row.pending, email: address } : null
}

/** A returning shopper reviewing the same merchandise should continue its enrolled cart. */
export function findReminderCart(env: Bindings, address: string, lines: Selected[]) {
 return env.DB.prepare(`SELECT c.* FROM ${source}
  WHERE c.owner_email=? AND c.checkout_key IS NULL AND r.cart_revision=c.revision
  AND json_extract(c.value_json,'$.lines')=? AND r.expires_at>? AND ${allowed}
  ORDER BY r.due_at DESC LIMIT 1`)
  .bind(address, JSON.stringify(lines), Date.now()).first<NativeCart>()
}

export async function prepareReminder(env: Bindings, ctx: CartContext, address: string, version: unknown, lines: Selected[]) {
 const options = await reminderOptions(env, ctx)
 const stop = !options && ctx.actor?.email.toLowerCase() === address ? await stopOf(env.DB, address) : null
 if (stop) fail('RECOVERY_CONSENT', `You asked on ${stop.at.slice(0, 10)} not to be written to (${stop.said_to}). No reminder will be sent. To get one, first allow email in your privacy preferences.`, 403)
 if (!options || address !== options.email) fail('RECOVERY_CONSENT', 'Use your verified sign-in email and allow email in your privacy preferences to request a reminder.', 403)
 if (version !== options.policyVersion) fail('REVIEW_CHANGED', 'Reload the shop to review the current reminder policy.')
 const snapshot = (await priceLines(env, lines)).map(({ sku, unitCents, quantity }) => ({ sku, unitCents, quantity }))
 const now = Date.now(), hash = await digest(address)
 return (cartId: string, revision: string) => [
  env.DB.prepare('DELETE FROM st_cart_recovery WHERE email_hash=? AND cart_id<>? AND token_hash IS NULL').bind(hash, cartId),
  env.DB.prepare(`INSERT INTO st_cart_recovery (cart_id,cart_revision,email_hash,policy_version,snapshot_json,due_at,expires_at)
   SELECT ?,?,?,?,?,?,? WHERE ?=${policy}
   AND NOT EXISTS (SELECT 1 FROM st_customer_suppressions WHERE email_hash=? AND channel='email')
   ON CONFLICT(cart_id) DO UPDATE SET cart_revision=excluded.cart_revision, snapshot_json=excluded.snapshot_json, policy_version=excluded.policy_version,
   due_at=excluded.due_at, expires_at=excluded.expires_at WHERE st_cart_recovery.token_hash IS NULL`)
   .bind(cartId, revision, hash, version, JSON.stringify(snapshot), now + day, now + linkLifetime, version, hash),
  changed(env.DB),
 ]
}

export function cancelReminders(db: D1Database, emailHash: string) {
 return db.prepare('DELETE FROM st_cart_recovery WHERE email_hash=?').bind(emailHash)
}

// Wait for an authoritative expired status when Stripe already has an openable
// checkout. An unknown provider outcome must never start a second checkout.
async function checkoutRecoveryState(env: Bindings, row: Recovery) {
 if (!row.checkout_key) return 'available'
 const record = row.order_id ? { id: row.order_id } : await env.DB.prepare(
  "SELECT id FROM st_orders WHERE json_extract(value_json,'$.checkoutKey')=?"
 ).bind(await digest(row.checkout_key)).first<{ id: string }>()
 if (!record) return 'waiting'
 const order = await readOrder(env.DB, record.id)
 if (order.payment || order.erasedAt) return 'closed'
 if (!order.checkout) return 'waiting'
 try {
  const session = await checkoutSession(env, order.checkout.id)
  validateSession(order, session)
  return session.status === 'expired' && session.payment_status === 'unpaid' ? 'available' : 'waiting'
 } catch (error) {
  if (error instanceof Problem) return 'waiting'
  throw error
 }
}

const noPayment = `NOT EXISTS (SELECT 1 FROM st_orders WHERE
 (id=c.order_id OR json_extract(value_json,'$.checkoutKey')=?) AND json_extract(value_json,'$.payment') IS NOT NULL
)`

/** The relay sent nothing. Someone who said stop gets no more marketing; a mail the owner's settings held back waits a day. */
async function refusedReminder(env: Bindings, row: Recovery, refusal: MailRefusal, now: number) {
 if (isStop(refusal)) {
  await learnRefusal(env, row.owner_email)
  await cancelReminders(env.DB, row.email_hash).run()
 } else if (canWait(refusal)) await env.DB.prepare('UPDATE st_cart_recovery SET token_hash=NULL,due_at=?,expires_at=? WHERE cart_id=?').bind(now + day, row.expires_at, row.cart_id).run()
}

export async function sendCartReminders(env: Bindings, now: number) {
 const sender = operatorMail(env)
 await env.DB.prepare('DELETE FROM st_cart_recovery WHERE expires_at<=?').bind(now).run()
 if (!sender || !env.MAIL_FROM || env.AUTH_LOCAL === 'true') return
 const { results } = await env.DB.prepare(`SELECT r.*,c.owner_email,c.revision,c.checkout_key,c.order_id,c.value_json
  FROM ${source} WHERE r.token_hash IS NULL AND r.cart_revision=c.revision AND r.due_at<=? AND ${allowed}
  ORDER BY r.due_at LIMIT 20`).bind(now).all<Recovery>()
 const stopped = await askRelay(env, results.map(row => row.owner_email))
 for (const row of results) {
  // A newer yes given to this shop stays on record, but the relay would still refuse the letter.
  if (stopped.has(row.owner_email)) {
   await env.DB.batch([cancelReminders(env.DB, row.email_hash), systemAudit(env.DB, row.cart_id, 'cart.reminder-refused', 'scheduler')])
   continue
  }
  const checkout = await checkoutRecoveryState(env, row)
  if (checkout === 'closed') {
   await env.DB.prepare('DELETE FROM st_cart_recovery WHERE cart_id=? AND cart_revision=? AND token_hash IS NULL').bind(row.cart_id, row.revision).run()
   continue
  }
  if (checkout === 'waiting') {
   await env.DB.prepare(`UPDATE st_cart_recovery SET due_at=? WHERE cart_id=? AND cart_revision=? AND token_hash IS NULL AND due_at<=?
    AND EXISTS (SELECT 1 FROM st_shop_carts WHERE id=? AND revision=? AND checkout_key IS ?)`)
    .bind(now + 15 * 60000, row.cart_id, row.revision, now, row.cart_id, row.revision, row.checkout_key).run()
   continue
  }
  const token = Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, '0')).join('')
  const claimed = await env.DB.prepare(`UPDATE st_cart_recovery SET token_hash=?,expires_at=? WHERE cart_id=?
   AND EXISTS (SELECT 1 FROM ${source} WHERE r.cart_id=? AND r.token_hash IS NULL AND r.due_at<=? AND r.expires_at>?
    AND r.cart_revision=c.revision AND c.revision=? AND c.checkout_key IS ? AND ${allowed} AND ${noPayment})`)
   .bind(await digest(token), now + linkLifetime, row.cart_id, row.cart_id, now, now, row.revision, row.checkout_key, row.checkout_key ? await digest(row.checkout_key) : '').run()
  if (!claimed.meta.changes) continue
  const link = new URL('/shop', env.AUTH_ORIGIN)
  link.hash = 'restore-basket=' + token
  const unsubscribe = new URL('/shop', env.AUTH_ORIGIN)
  unsubscribe.hash = 'unsubscribe-reminders=' + token
  const text = [
   'You asked for one reminder about the basket you left at checkout.',
   'Restore your basket within seven days to review current prices, availability and delivery:',
   link.href, '', 'Unsubscribe from checkout reminders and other marketing emails:', unsubscribe.href,
  ].join('\n')
  let action = 'cart.reminder-unconfirmed'
  try {
   // The durable claim is made before this request. A lost response can have
   // delivered mail, so later cron runs never send a replacement.
   const result = await sender.send({ deliveryId: `stall-cart-reminder-${row.cart_id}`, from: env.MAIL_FROM, to: [row.owner_email],
    subject: 'Your basket is waiting', text,
    html: `<p>You asked for one reminder about the basket you left at checkout.</p>
<p><a href="${link.href}">Restore your basket</a> within seven days to review current prices, availability and delivery.</p>
<p><a href="${unsubscribe.href}">Unsubscribe from checkout reminders and other marketing emails</a></p>`,
    headers: { 'Auto-Submitted': 'auto-generated' } })
   if (result.status === 'accepted') action = 'cart.reminder-accepted'
   else if (result.refusal) { action = 'cart.reminder-refused'; await refusedReminder(env, row, result.refusal, now) }
  } catch { /* The attempted delivery stays claimed. */ }
  await systemAudit(env.DB, row.cart_id, action, 'scheduler').run()
 }
}

export async function restoreBasket(env: Bindings, ctx: CartContext, token: unknown) {
 if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) return unavailable()
 const hash = await digest(token)
 const row = await env.DB.prepare(`SELECT r.*,c.revision,c.checkout_key,c.order_id,c.value_json
  FROM ${source} WHERE r.token_hash=? AND r.used_at IS NULL AND r.cart_revision=c.revision AND r.expires_at>? AND ${allowed}`)
  .bind(hash, Date.now()).first<Recovery>()
 if (!row || await checkoutRecoveryState(env, row) !== 'available') return unavailable()
 const original: { lines: Selected[] } = JSON.parse(row.value_json)
 const snapshot: Snapshot = JSON.parse(row.snapshot_json)
 const stock = await catalogueForPricing(env, snapshot.map(line => line.sku)), lines: Selected[] = [], omissions: { sku: string; reason: string }[] = []
 const priceChanges: { sku: string; previousUnitCents: number; currentUnitCents: number }[] = []
 const quantityChanges: { sku: string; previousQuantity: number; currentQuantity: number }[] = []
 for (const old of snapshot) {
  const product = stock.items.find(item => item.sku === old.sku)
  const quantity = product ? product.digitalFile ? old.quantity : Math.min(old.quantity, Number(decimal(product.available) / 1000000n)) : 0
  if (!product || quantity < 1) {
   omissions.push({ sku: old.sku, reason: product ? 'This item is sold out.' : 'This item is no longer available.' })
   continue
  }
  const selected = { ...original.lines.find(line => line.sku === old.sku)!, quantity }
  if (product.personalization?.some(field => field.type === 'file' && (field.required || selected.personalization?.[field.key]))) {
   omissions.push({ sku: old.sku, reason: 'Add this item again with a new personalization file.' })
   continue
  }
  try {
   const current = await priceLine(env, selected, product)
   if (current.unitCents !== old.unitCents) priceChanges.push({ sku: old.sku, previousUnitCents: old.unitCents, currentUnitCents: current.unitCents })
   if (quantity !== old.quantity) quantityChanges.push({ sku: old.sku, previousQuantity: old.quantity, currentQuantity: quantity })
   lines.push(selected)
  } catch (error) {
   if (!(error instanceof Problem)) throw error
   omissions.push({ sku: old.sku, reason: error.message })
  }
 }
 const now = Date.now(), checkoutHash = row.checkout_key ? await digest(row.checkout_key) : ''
 const guards = [
  env.DB.prepare(`UPDATE st_cart_recovery SET used_at=? WHERE token_hash=? AND EXISTS
   (SELECT 1 FROM ${source} WHERE r.token_hash=? AND r.used_at IS NULL AND r.expires_at>?
    AND r.cart_revision=c.revision AND c.revision=? AND c.checkout_key IS ? AND ${allowed} AND ${noPayment})`)
   .bind(now, hash, hash, now, row.revision, row.checkout_key, checkoutHash),
  changed(env.DB),
  env.DB.prepare(`UPDATE st_shop_carts SET checkout_key=COALESCE(checkout_key,'recovered:'||id),
   review_digest=NULL,revision=? WHERE id=?`).bind(crypto.randomUUID(), row.cart_id),
 ]
 // The private link carries merchandise only. Start a guest cart with fresh
 // delivery, payment, contact and marketing choices, even in a signed-in tab.
 const recovery = { omissions, priceChanges, quantityChanges }
 const cart = await cartCreate(env, { ...ctx, actor: null }, { lines, customerEmail: '', recovery }, guards)
 return { cart: cartPublic(cart) }
}

export async function cancelPendingReminder(env: Bindings, ctx: CartContext) {
 if (!ctx.actor) fail('CUSTOMER_AUTH', 'Sign in to cancel your basket reminder.', 401)
 const hash = await digest(ctx.actor.email.toLowerCase())
 await customerCommit(env, ctx.actor, [env.DB.prepare('DELETE FROM st_cart_recovery WHERE email_hash=? AND token_hash IS NULL').bind(hash)])
 return { canceled: true }
}

export async function unsubscribeReminder(env: Bindings, token: unknown) {
 if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) return unavailable()
 const hash = await digest(token)
 const row = await env.DB.prepare(`SELECT r.email_hash,c.owner_email FROM ${source} WHERE r.token_hash=? AND r.expires_at>?`)
  .bind(hash, Date.now()).first<Pick<Recovery,'email_hash' | 'owner_email'>>()
 if (!row) return unavailable()
 const at = new Date().toISOString()
 await env.DB.batch([
  env.DB.prepare(`INSERT OR REPLACE INTO st_customer_suppressions
   SELECT ?, 'email', ? WHERE EXISTS (SELECT 1 FROM st_cart_recovery WHERE token_hash=? AND expires_at>?)`)
   .bind(row.email_hash, at, hash, Date.now()),
  changed(env.DB),
  env.DB.prepare(`INSERT INTO st_customer_consents SELECT ?,?,'email',0,'checkout_recovery_unsubscribe',${policy},NULL,?,
   COALESCE((SELECT MAX(seq) FROM st_customer_consents),0)+1`).bind(crypto.randomUUID(), row.owner_email, at),
  cancelReminders(env.DB, row.email_hash),
  env.DB.prepare('DELETE FROM st_guard'),
 ])
 return { unsubscribed: true }
}
