import type { Bindings } from '../auth.server'
import { operatorMail } from '../mail.server.mjs'
import { digest, systemAudit } from './access'
import { plainHtml } from './order-mail'
import { cancellationAccepted } from './risk'
import { canceledOrder, fail, physicalLines, Problem, type Line, type Order, type PierPlace, type StockReturn } from './model'
import { originalReservationWork } from './pier-work'
import { coversOwnHolds, originalReservationAttempted, pierCommand, pierOrigin, pierState, reserveOrder, stockLookup } from './pier'
import { holdsCheckouts, readHolds } from './stock-holds'
import { readOrder } from './store'

// While a buyer pays, Pier itself keeps the pieces: nobody can buy, move or promise them there either. Pier decides
// who gets the last piece, so Stall counts nothing beside it. A hold ends by itself, a little after the payment page.

/** The payment page is open for 35 minutes. The rest is for Stripe's message about a payment in the last of them. */
const holdMinutes = 45
const openWork = 'pier-hold:', notice = 'pier-checkout'

type HoldWork = { at: string; origin: string; command?: { commandId: string; type: 'checkout.hold'; payload: object }; holdId?: string }
const put = (db: D1Database, key: string, value: object) => db.prepare('INSERT INTO st_operations(key,value_json) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json').bind(key, JSON.stringify(value))
const drop = (db: D1Database, key: string) => db.prepare('DELETE FROM st_operations WHERE key=?').bind(key)

/** Pier may have done what it was asked although no answer came. Only the same command can tell. */
const unanswered = (error: unknown) => error instanceof Problem && (error.pier?.code === 'BUSY' || error.status >= 500 && (error.code !== 'PIER_CREDENTIAL' || !error.pier))
async function ask(env: Bindings, command: Parameters<typeof pierCommand>[1]) {
 try { return await pierCommand(env, command) }
 catch (error) { if (!unanswered(error)) throw error; return pierCommand(env, command) }
}

export type CheckoutNotice = { kind: 'update' | 'refused'; message: string; since: string; toldAt?: string }
/** What the owner has to know about checkout and Pier, until a hold works again. */
export async function pierNotice(db: D1Database): Promise<CheckoutNotice | undefined> {
 const row = await db.prepare('SELECT value_json FROM st_operations WHERE key=?').bind(notice).first<{ value_json: string }>()
 return row ? JSON.parse(row.value_json) : undefined
}
async function note(env: Bindings, kind: CheckoutNotice['kind'], message: string) {
 if (env.RER_DEMO === '1') return
 const known = await pierNotice(env.DB)
 if (known?.kind !== kind || known.message !== message) await put(env.DB, notice, { kind, message, since: new Date().toISOString() }).run()
}
const updateWanted = 'Pier wants an update. This version of Pier cannot hold stock while a buyer pays or take back the stock of a canceled order, so Stall keeps its own hold at checkout, and you release the stock of a canceled order in Pier. Update Pier to v0.1.11 or later. Stall uses it at the next checkout by itself.'
const keyWanted = 'Stall reads Pier with something other than its own shop key, so Pier does not hold stock for it while a buyer pays. Stall keeps its own hold at checkout, and you release the stock of a canceled order in Pier. In Pier, open Channels, create a key for Stall and paste it into Stall Settings → Connect Pier.'
/** The installation's Pier, or the key saved here, does not hold stock. The shop goes on with its own hold. */
export const noteOldPier = (env: Bindings, message = updateWanted) => note(env, 'update', message)

export type PierHold = { id: string; shipTo?: PierPlace }
/** Where the parcel goes, as far as the owner's routing in Pier may ask. No name, street or email. */
function placeOf(order: Order): PierPlace | undefined {
 if (!['ship', 'delivery'].includes(order.shipping?.service.kind ?? '')) return
 const address = order.shopper?.address, country = address?.country ?? order.shipping?.country, postalCode = address?.postal_code ?? order.shipping?.postalCode
 return country && (address || postalCode) ? { country, ...(address?.state ? { state: address.state } : {}), ...(postalCode ? { postalCode } : {}) } : undefined
}
/** What the buyer reads: every line that is short and what is left of it. */
function shortOf(lines: Line[], short: unknown): never {
 const rows = (Array.isArray(short) ? short : []).flatMap((row: any) => {
  const line = lines.find(entry => entry.itemId === row?.itemId), left = Number(row?.available)
  return line ? [`${line.name}: ${left > 0 ? `only ${left} left` : 'none left'}`] : []
 })
 return fail('STOCK', `${rows.length ? `${rows.join('. ')}.` : 'There is not enough available stock.'} Nothing was charged. Change the basket and try again.`)
}

/** Set the whole basket aside in Pier before anyone is asked for money. Without an answer or with a refusal there is no
 * payment page. Undefined when this Pier cannot hold stock for this shop: then the shop keeps its own hold, as before. */
export async function holdInPier(env: Bindings, order: Order): Promise<{ hold: PierHold; settled: D1PreparedStatement } | undefined> {
 const lines = physicalLines(order.lines), shipTo = placeOf(order)
 const payload = { minutes: holdMinutes, lines: lines.map(({ itemId, quantity }) => ({ itemId: itemId!, quantity: String(quantity) })), ...(shipTo ? { shipTo } : {}) }
 const name = (await digest(JSON.stringify([order.checkoutKey, payload]))).slice(0, 40)
 for (let turn = 1; turn <= 3; turn++) {
  const command = { commandId: `stall-hold-${name}-${turn}`, type: 'checkout.hold' as const, payload }, key = openWork + command.commandId
  // Written first, so a hold whose answer never came is found and given back.
  await put(env.DB, key, { at: new Date().toISOString(), origin: order.pierOrigin!, command } satisfies HoldWork).run()
  let answer: any
  try { answer = await ask(env, command) }
  catch (error) {
   if (!(error instanceof Problem)) throw error
   if (unanswered(error)) fail('STOCK_UNAVAILABLE', 'The shop could not set these items aside, so nothing was charged. Try again in a moment.', 503)
   await drop(env.DB, key).run()
   if (['STALL_KEY', 'FORBIDDEN'].includes(error.pier?.code ?? '')) { await noteOldPier(env, error.pier?.code === 'FORBIDDEN' ? keyWanted : updateWanted); return }
   if (error.pier?.code === 'HOLD_SHORT') shortOf(lines, error.pier.details?.short)
   await note(env, 'refused', `Buyers cannot pay: Pier refused to set their items aside. ${error.message}`)
   fail('STOCK_UNAVAILABLE', 'The shop can’t set these items aside at the moment, so it can’t take this payment. Nothing was charged. Contact the shop.')
  }
  const found = answer.result
  if (typeof found?.id !== 'string' || !/^[-A-Za-z0-9_]{1,160}$/.test(found.id)) fail('STOCK_UNAVAILABLE', 'The shop could not set these items aside, so nothing was charged. Try again in a moment.', 503)
  const lasts = found.status === 'held' && !(answer.replayed && Date.parse(found.expiresAt) < Date.parse(order.hold!.until) + 60000)
  if (lasts) {
   await drop(env.DB, notice).run()
   return { hold: { id: found.id, ...(shipTo ? { shipTo } : {}) }, settled: drop(env.DB, key) }
  }
  // An earlier try of this checkout left a hold that is over or nearly over. This one needs its own.
  if (found.status === 'held') await releaseHold(env, order.pierOrigin!, found.id)
  await drop(env.DB, key).run()
 }
 return fail('STOCK_UNAVAILABLE', 'The shop could not set these items aside, so nothing was charged. Start the checkout again.', 503)
}

/** Pier does not know of a paid order it has not reserved yet, of a checkout that was opened before Pier held stock, or of
 * a bank debit that outlasts its hold. Whether their pieces are still there now that Pier has set these aside. */
export async function leavesOwnHolds(env: Bindings, order: Order) {
 const holds = await readHolds(env.DB), lines = physicalLines(order.lines), wanted = lines.map(line => line.itemId)
 if (!holds.rows.some(row => (JSON.parse(row.lines) as Line[]).some(line => line.itemId && wanted.includes(line.itemId)))) return true
 const state = await pierState(env)
 return coversOwnHolds(state, holds, stockLookup(env, state), lines.map(line => line.sku))
}

/** The pieces are for sale again at once. When Pier does not answer, the minute's run asks again, and the hold ends by itself. */
export async function releaseHold(env: Bindings, origin: string, holdId: string) {
 try {
  if (pierOrigin(env) !== origin) return
  await ask(env, { commandId: `stall-release-${holdId}`, type: 'checkout.release', payload: { holdId } })
 } catch (error) {
  if (!(error instanceof Problem)) throw error
  if (unanswered(error)) await put(env.DB, openWork + holdId, { at: new Date().toISOString(), origin, holdId } satisfies HoldWork).run()
 }
}

/** The minute's run: holds whose answer or release got lost, and canceled orders whose stock Pier has not given back yet. */
export async function settlePierHolds(env: Bindings, now = Date.now()) {
 const { results } = await env.DB.prepare('SELECT key,value_json FROM st_operations WHERE substr(key,1,?)=? ORDER BY key LIMIT 50').bind(openWork.length, openWork).all<{ key: string; value_json: string }>()
 for (const row of results) {
  const work: HoldWork = JSON.parse(row.value_json), age = now - Date.parse(work.at)
  // A checkout may still be waiting for this answer.
  if (work.command && age < 120000) continue
  try {
   if (age < holdMinutes * 60000 && pierOrigin(env) === work.origin) {
    const holdId = work.holdId ?? (await pierCommand(env, work.command!)).result?.id
    if (typeof holdId === 'string' && !await env.DB.prepare("SELECT 1 FROM st_orders WHERE json_extract(value_json,'$.hold.pier.id')=? AND json_extract(value_json,'$.checkoutExpiredAt') IS NULL").bind(holdId).first())
     await pierCommand(env, { commandId: `stall-release-${holdId}`, type: 'checkout.release', payload: { holdId } })
   }
  } catch (error) {
   if (!(error instanceof Problem)) throw error
   if (unanswered(error)) return
  }
  await drop(env.DB, row.key).run()
 }
 const due = (await env.DB.prepare("SELECT id FROM st_orders WHERE json_extract(value_json,'$.stockReturn.status')='due' ORDER BY random() LIMIT 20").all<{ id: string }>()).results
 for (const { id } of due) {
  const order = await returnStock(env, await readOrder(env.DB, id))
  // Pier is silent, so the others wait too. A refund that Stripe has not finished holds up its own order only.
  if (order.stockReturn?.status === 'due' && !order.refunds.some(refund => refund.kind === 'cancellation' && refund.status === 'pending')) return
 }
}

/** How Pier answers when the shop cancels the order there. */
async function cancelInPier(env: Bindings, order: Order): Promise<StockReturn['status']> {
 try {
  if (pierOrigin(env) !== order.pierOrigin || env.PIER_CUSTOMER_ID !== order.pierCustomerId) return 'by_hand'
  if (!holdsCheckouts(await pierState(env))) { await noteOldPier(env); return 'by_hand' }
  let orderId: string | undefined = order.reservation?.id
  // Pier may have reserved this order without Stall hearing of it. The same command names it.
  if (!orderId && await env.DB.prepare(`SELECT 1 WHERE ${originalReservationAttempted}`).bind(originalReservationWork(order.id)).first()) orderId = (await reserveOrder(env, order)).id
  if (orderId) await ask(env, { commandId: `stall-cancel-${order.id}`, type: 'order.cancel', payload: { orderId, reason: 'Canceled in the shop.' } })
  else if (order.hold?.pier) await releaseHold(env, order.pierOrigin!, order.hold.pier.id)
  return 'returned'
 } catch (error) {
  if (!(error instanceof Problem)) throw error
  if (error.pier?.code === 'ALREADY_SENT') return 'sent'
  if (error.pier?.code === 'NOTHING_TO_CANCEL') return 'returned'
  return unanswered(error) ? 'due' : 'by_hand'
 }
}
/** A canceled order keeps no stock. Pier frees what it holds for it, unless goods have left: then a person decides there.
 * Pier's answer stays on the order and is asked for once. Only a missing answer is asked for again. */
export async function returnStock(env: Bindings, order: Order): Promise<Order> {
 if (!order.pierOrigin || !physicalLines(order.lines).length || order.pickup?.collection || order.stockReturn && order.stockReturn.status !== 'due') return order
 const canceled = canceledOrder(order) || await cancellationAccepted(env.DB, order.id)
 // The refund that closes a sold-out order may take Stripe a while. If it fails after all, the order keeps its stock.
 if (!canceled && !order.refunds.some(refund => refund.kind === 'cancellation' && refund.status === 'pending')) {
  if (!order.stockReturn) return order
  await env.DB.prepare("UPDATE st_orders SET value_json=json_remove(value_json,'$.stockReturn') WHERE id=?").bind(order.id).run()
  return { ...order, stockReturn: undefined }
 }
 const status = canceled ? await cancelInPier(env, order) : 'due'
 if (order.stockReturn?.status === status) return order
 const stockReturn: StockReturn = { status, at: new Date().toISOString() }
 // The order's revision stays, so an approval or an agent's call waiting on it still holds.
 await env.DB.batch([
  env.DB.prepare("UPDATE st_orders SET value_json=json_set(value_json,'$.stockReturn',json(?)) WHERE id=?").bind(JSON.stringify(stockReturn), order.id),
  systemAudit(env.DB, order.id, `stock.${{ returned: 'returned', sent: 'return-refused', due: 'return-waiting', by_hand: 'return-by-hand' }[status]}`, 'pier'),
 ])
 return { ...order, stockReturn }
}

/** The owner hears once that Pier wants something, and reads it in Settings until a checkout works again. */
export async function tellPierNotice(env: Bindings) {
 const known = await pierNotice(env.DB), sender = operatorMail(env)
 if (!known || known.toldAt || !sender || !env.MAIL_FROM || env.RER_DEMO === '1') return
 const subject = known.kind === 'update' ? 'Pier wants an update' : 'Buyers cannot pay: Pier refused', text = `${known.message}\n\nOpen Settings: ${env.AUTH_ORIGIN}/app#connections`
 // Saved before the mail, so a lost answer or a stopped run never sends it twice. A newer notice is left as it is.
 const told = { ...known, toldAt: new Date().toISOString() }
 const swap = (from: CheckoutNotice, to: CheckoutNotice) => env.DB.prepare('UPDATE st_operations SET value_json=? WHERE key=? AND value_json=?').bind(JSON.stringify(to), notice, JSON.stringify(from)).run()
 try {
  if (!(await swap(known, told)).meta.changes) return
  const { status } = await sender.send({ deliveryId: `stall-pier-${known.kind}-${known.since.replace(/\D/g, '')}`, kind: 'transactional', from: env.MAIL_FROM, to: [env.OWNER_EMAIL], subject, text, html: plainHtml(text), headers: { 'Auto-Submitted': 'auto-generated' } })
  // Nothing was sent, so the next run tries again.
  if (['rejected', 'rate_limited'].includes(status)) await swap(told, known)
 } catch { /* Settings shows it. */ }
}
