import type { Held } from './held-stock'
import { physicalLines, type Order } from './model'
import { originalReservationWork } from './pier-work'

// Pier keeps the stock. From v0.1.11 on it also holds what a buyer at the payment is buying (pier-holds.ts), and then
// nothing here counts that again. Otherwise the order itself is the hold: a shop beside an older Pier, a paid order Pier
// has not reserved yet, and a payment whose hold in Pier is over while the bank or Stripe still has to answer. What such
// an order buys is not offered to anyone else here. A hold ends with its order and never has to be given back by hand.

/** Whether this Pier holds stock during a checkout. One before v0.1.11 lists no holds. */
export const holdsCheckouts = (state: any) => Array.isArray(state?.checkoutHolds)

/** Stripe closes a payment page no earlier than 30 minutes after it opens. The rest is time to open it. */
const holdMinutes = 35, openMinutes = 30.5
/** How long a hold outlasts its payment page when Stripe never says how the page ended. */
export const unansweredMs = 24 * 3600000

export const newHold = (now = Date.now()) => ({ until: new Date(Math.ceil(now / 1000) * 1000 + holdMinutes * 60000).toISOString() })
/** Whether Stripe would still accept the end of this hold as the end of a new payment page. */
export const canOpenPayment = (order: Order) => !order.hold || Date.parse(order.hold.until) - Date.now() >= openMinutes * 60000

const field = (path: string) => `json_extract(o.value_json,'$.${path}')`
/** Orders whose goods Pier still counts as free. Takes the current time less `unansweredMs`. */
const holding = `${field('hold.until')} IS NOT NULL AND ${field('reservation')} IS NULL AND CASE WHEN ${field('payment')} IS NULL
 THEN ${field('checkoutExpiredAt')} IS NULL AND ${field('hold.until')}>?
 ELSE ${field('status')}='paid' AND ${field('substitution.status')} IS NOT 'accepted'
  AND NOT EXISTS(SELECT 1 FROM st_return_cases c WHERE c.order_id=o.id AND c.kind='cancellation' AND c.state='accepted')
  AND (SELECT coalesce(sum(json_extract(r.value,'$.amountCents')),0)<${field('totalCents')} AND NOT coalesce(max(json_extract(r.value,'$.kind') IN ('cancellation','address_change')),0)
   FROM json_each(o.value_json,'$.refunds') r WHERE json_extract(r.value,'$.status') IN ('pending','succeeded')) END`
const horizon = () => new Date(Date.now() - unansweredMs).toISOString()

type Row = { id: string; paid: number; until: string; lines: string; holdId: string | null; providerId: string | null }
/** The holds one stock reading was made with. Read them before Pier, so an order that is reserved in between is seen twice and never missed. */
export async function readHolds(db: D1Database, except?: string) {
 const at = new Date().toISOString()
 const { results } = await db.prepare(`SELECT o.id,${field('payment')} IS NOT NULL AS paid,${field('hold.until')} AS until,${field('lines')} AS lines,${field('hold.pier.id')} AS holdId,w.provider_id AS providerId
  FROM st_orders o LEFT JOIN st_pier_work w ON w.id='${originalReservationWork('')}'||o.id WHERE ${holding}`).bind(horizon()).all<Row>()
 return { at, rows: results.filter(row => row.id !== except) }
}
/** `pierHolds`: this Pier takes the hold of the next checkout itself. */
export type StockRead = { at: string; held: string[]; inPier: string[]; free: Map<string, number>; pierHolds: boolean }

/** What the holds take from Pier's own count, by Pier item. An order Pier already lists or holds for is in that count.
 * `unpaid` is the part of `all` that a payment has not confirmed; `atPayment` also names what Pier holds. */
export function applyHolds({ at, rows }: Awaited<ReturnType<typeof readHolds>>, state: any) {
 const listed = new Set((Array.isArray(state?.orders) ? state.orders : []).flatMap((entry: any) => [entry?.id, entry?.channelPayment?.orderReference]))
 // A hold that became an order is in Pier's count too, even while this shop still waits for that answer.
 const kept = new Set((holdsCheckouts(state) ? state.checkoutHolds : []).flatMap((hold: any) => ['held', 'converted'].includes(hold?.status) ? [hold.id] : []))
 const inPier = rows.filter(row => listed.has(row.id) || row.providerId && listed.has(row.providerId) || row.holdId && kept.has(row.holdId)).map(row => row.id)
 const units = new Map<string, { all: number; unpaid: number; atPayment?: Held }>(), held: string[] = []
 for (const row of rows) {
  const counted = inPier.includes(row.id)
  if (counted && (row.paid || !row.holdId)) continue
  if (!counted) held.push(row.id)
  for (const { itemId, quantity } of JSON.parse(row.lines) as Order['lines']) if (itemId) {
   const known = units.get(itemId) ?? { all: 0, unpaid: 0 }
   if (!counted) known.all += quantity
   // Only an unpaid piece may come back. All of them are back by the last of these times.
   if (!row.paid) {
    if (!counted) known.unpaid += quantity
    known.atPayment = { quantity: (known.atPayment?.quantity ?? 0) + quantity, until: [known.atPayment?.until ?? '', row.until].sort()[1] }
   }
   units.set(itemId, known)
  }
 }
 return { units, read: { at, held, inPier, free: new Map<string, number>(), pierHolds: holdsCheckouts(state) } satisfies StockRead }
}

/** Goes in the write that saves an order: together with every other buyer's hold, it may not take more than Pier had.
 * An order that Pier reserved since that reading still counts. */
export function claimStock(db: D1Database, order: Order, read: StockRead) {
 return physicalLines(order.lines).map(line => db.prepare(`INSERT INTO st_guard(value) SELECT CASE WHEN (
  SELECT coalesce(sum(json_extract(l.value,'$.quantity')),0) FROM st_orders o,json_each(o.value_json,'$.lines') l
  WHERE ${field('hold')} IS NOT NULL AND json_extract(l.value,'$.itemId')=? AND ((${holding} AND o.id NOT IN (SELECT value FROM json_each(?)))
   OR (${field('reservation')} IS NOT NULL AND (o.id IN (SELECT value FROM json_each(?)) OR ${field('createdAt')}>=?)))
 )<=? THEN 1 ELSE 0 END`).bind(line.itemId, horizon(), JSON.stringify(read.inPier), JSON.stringify(read.held), read.at, read.free.get(line.itemId!) ?? 0))
}

/** Paid orders that Pier has not answered for yet. The minute's run asks again. One whose sales tax is still open gets
 * its stock together with that tax. */
export async function paidWithoutStock(db: D1Database) {
 const { results } = await db.prepare(`SELECT o.id FROM st_orders o WHERE ${holding} AND ${field('payment')} IS NOT NULL AND (${field('tax')} IS NULL OR ${field('tax.transactionId')} IS NOT NULL) ORDER BY random() LIMIT 20`).bind(horizon()).all<{ id: string }>()
 return results.map(row => row.id)
}
