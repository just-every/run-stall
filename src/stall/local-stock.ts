import type { Bindings } from '../auth.server'
import { audit, changed, commit } from './access'
import { listingState, sellables } from './listing'
import { fail, integer, requirePerson, text, type Actor, type Line, type Order } from './model'
import { riskBlock } from './risk'
import { products, readOrder, saveOrder } from './store'

import { stockLocation, stockReasons, type LocalStockBalance, type LocalStockMovement } from './stock-facts'

export async function localStockBalances(db: D1Database, productSku?: string) {
 const select = `SELECT b.product_id AS productSku, b.sku, b.on_hand AS onHand, b.committed, b.held, b.available, b.revision,
  CASE WHEN b.held>0 THEN (
   SELECT MIN(expires_at) FROM st_local_stock_claims c
   WHERE c.product_id=b.product_id AND c.sku=b.sku AND c.status='held' AND c.expires_at>unixepoch()
  ) END AS nextHoldExpiresAt FROM st_local_stock_balance b`
 const statement = productSku === undefined ? db.prepare(select + ' ORDER BY product_id, sku') : db.prepare(select + ' WHERE product_id=? ORDER BY sku').bind(productSku)
 return (await statement.all<LocalStockBalance>()).results
}

export async function localStockView(db: D1Database, productSku: string) {
 const [balances, history] = await Promise.all([
  localStockBalances(db, productSku),
  db.prepare('SELECT sku, before_count AS before, after_count AS after, reason, at FROM st_local_stock_movements WHERE product_id=? ORDER BY at DESC, rowid DESC LIMIT 50').bind(productSku).all<LocalStockMovement>(),
 ])
 return { balances, history: history.results }
}

export async function exportLocalStock(db: D1Database) {
 const [balances, history] = await db.batch([
  db.prepare('SELECT product_id AS productSku, sku, on_hand AS onHand, committed, held, available, revision FROM st_local_stock_balance ORDER BY product_id, sku'),
  db.prepare('SELECT id, product_id AS productSku, sku, before_count AS before, after_count AS after, reason, at, order_id AS orderId FROM st_local_stock_movements ORDER BY at, rowid'),
 ])
 return { location: stockLocation, balances: balances.results, movements: history.results }
}

export async function setLocalStock(env: Bindings, actor: Actor, p: { productSku: unknown; sku: unknown; onHand: unknown; reason: unknown; revision: unknown }) {
 requirePerson(actor)
 const db = env.DB, productSku = text(p.productSku, 'Product SKU', 100), sku = text(p.sku, 'Variant SKU', 100)
 const onHand = integer(p.onHand, 'On hand'), reason = stockReasons.find(value => value === p.reason)
 if (!reason) fail('INPUT', 'Choose a reason for this stock count.', 400)
 const product = (await products(db)).find(row => row.id === productSku)
 if (!product || ![product.value, product.value.draft].some(value => value && sellables(value).some(item => item.sku === sku))) fail('PRODUCT', 'Save this variant in the product editor first.', 404)
 const current = (await localStockBalances(db, productSku)).find(row => row.sku === sku)
 if ((current?.revision ?? null) !== p.revision) fail('CHANGED', 'Refresh and review the current stock count.')
 if (!current && ['published', 'scheduled'].includes(listingState(product.value)) && sellables(product.value).some(item => item.sku === sku)) fail('STOCK_AUTHORITY', 'Take the Pier-managed listing offline before starting a local count.')
 const revision = crypto.randomUUID(), at = new Date().toISOString()
 const write = current
  ? db.prepare('UPDATE st_local_stock SET on_hand=?, revision=? WHERE product_id=? AND sku=? AND revision=?').bind(onHand, revision, productSku, sku, current.revision)
  : db.prepare('INSERT INTO st_local_stock VALUES(?,?,?,?) ON CONFLICT DO NOTHING').bind(productSku, sku, onHand, revision)
 try {
  await commit(db, actor, [
   db.prepare('INSERT INTO st_guard(value) SELECT COUNT(*) FROM st_products WHERE id=? AND revision=?').bind(productSku, product.revision),
   write, changed(db),
   db.prepare('INSERT INTO st_local_stock_movements VALUES(?,?,?,?,?,?,?,NULL)').bind(revision, productSku, sku, current?.onHand ?? 0, onHand, reason, at),
   audit(db, actor, productSku, 'stock.adjusted'),
  ])
 } catch (error) {
  if (String(error).includes('ST_LOCAL_STOCK_COMMITTED')) fail('STOCK_COMMITTED', 'On hand cannot fall below units held at checkout or committed to paid orders.')
  throw error
 }
 return localStockView(db, productSku)
}

export function checkoutStock(lines: Line[]) {
 const local = lines.filter(line => line.stockAuthority === 'local')
 if (!local.length) return undefined
 if (local.length !== lines.length) fail('STOCK_AUTHORITY', 'Check out store-managed and Pier-managed items separately.')
 // Stripe requires at least 30 minutes from session creation.
 return Math.floor(Date.now() / 1000) + 35 * 60
}

export function holdLocalStock(db: D1Database, order: Order) {
 if (order.stockHoldUntil === undefined) return []
 // A zero quantity aborts this entire batch if any variant cannot cover its line.
 return [db.prepare(`INSERT INTO st_local_stock_claims
  SELECT ?, requested.product_id, requested.sku,
   CASE WHEN stock.available >= requested.quantity AND ? > unixepoch() THEN requested.quantity ELSE 0 END,
   ?, 'held'
  FROM (
   SELECT COALESCE(json_extract(value,'$.productSku'),json_extract(value,'$.sku')) AS product_id,
    json_extract(value,'$.sku') AS sku, json_extract(value,'$.quantity') AS quantity
   FROM json_each(?)
  ) requested
  LEFT JOIN st_local_stock_balance stock USING (product_id, sku)`).bind(order.id, order.stockHoldUntil, order.stockHoldUntil, JSON.stringify(order.lines))]
}

export async function unavailableLocalStock(db: D1Database, lines: Pick<Line, 'sku' | 'productSku' | 'quantity'>[]) {
 const hold = await db.prepare(`SELECT MIN(c.expires_at - unixepoch()) AS seconds
  FROM json_each(?) request
  JOIN st_local_stock_balance b ON b.product_id=COALESCE(json_extract(request.value,'$.productSku'),json_extract(request.value,'$.sku'))
   AND b.sku=json_extract(request.value,'$.sku')
  JOIN st_local_stock_claims c USING (product_id, sku)
  WHERE b.available < json_extract(request.value,'$.quantity') AND b.on_hand-b.committed >= json_extract(request.value,'$.quantity')
   AND c.status='held' AND c.expires_at>unixepoch()`).bind(JSON.stringify(lines)).first<{ seconds: number | null }>()
 if (hold?.seconds) {
  const minutes = Math.ceil(hold.seconds / 60)
  fail('STOCK', `Another checkout is holding stock. The next hold expires in about ${minutes} minute${minutes === 1 ? '' : 's'}. Refresh to check availability.`)
 }
 fail('STOCK', 'There is not enough available stock. Refresh the shop.')
}

export function requireLiveStockHold(order: Order) {
 if (order.stockHoldUntil !== undefined && (order.checkoutExpiredAt || order.stockHoldUntil <= Math.floor(Date.now() / 1000))) {
  fail('STOCK_HOLD_EXPIRED', 'This stock hold ended. Review availability and start a new checkout.')
 }
}

export async function releaseLocalStock(env: Bindings, order: Order) {
 if (order.stockHoldUntil === undefined || order.payment || order.checkoutExpiredAt) return order
 try {
  return await saveOrder(env, {...order, checkoutExpiredAt: new Date().toISOString()}, 'stock.hold-released', undefined, 'local stock', {
   before: [env.DB.prepare("UPDATE st_local_stock_claims SET status='released' WHERE order_id=? AND status='held'").bind(order.id)],
  })
 } catch (error) {
  const latest = await readOrder(env.DB, order.id)
  if (latest.payment || latest.checkoutExpiredAt) return latest
  throw error
 }
}

export async function reserveLocalStock(env: Bindings, order: Order, actor?: Actor, retry = true): Promise<Order> {
 if (order.reservation || order.status === 'shortfall') return order
 const db = env.DB
 const active = "order_id=? AND status='held' AND expires_at>unixepoch()"
 const row = await db.prepare(`SELECT COUNT(*) AS count FROM st_local_stock_claims WHERE ${active}`).bind(order.id).first<{count: number}>()
 const reservation = {
  id: order.id,
  reference: 'Local stock',
  lines: order.lines.map(line => ({itemId: line.itemId, quantity: String(line.quantity), reserved: String(line.quantity)})),
 }
 try {
  if (row?.count !== order.lines.length) return await saveOrder(env, {...order, status: 'shortfall'}, 'stock.shortfall', actor, 'local stock')
  return await saveOrder(env, {...order, reservation, status: 'reserved'}, 'stock.reserved', actor, 'local stock', {
   before: [
    db.prepare(`UPDATE st_local_stock_claims SET status='committed' WHERE ${active}`).bind(order.id),
    db.prepare('INSERT INTO st_guard(value) SELECT changes()=?').bind(order.lines.length),
   ],
  })
 } catch (error) {
  const current = await readOrder(db, order.id)
  if (current.reservation || current.status === 'shortfall') return current
  if (retry && (current.revision !== order.revision || order.stockHoldUntil! <= Date.now() / 1000)) return reserveLocalStock(env, current, actor, false)
  throw error
 }
}

export async function fulfillLocalStock(env: Bindings, actor: Actor, order: Order) {
 const db = env.DB, shipment = order.shipment!
 const at = new Date().toISOString()
 try {
  return await saveOrder(env, {...order, status: 'shipped', shipment: {...shipment, status: 'shipped', fulfilledAt: at}}, 'shipment.shipped', actor, 'local stock', {
   before: [
    db.prepare(`INSERT INTO st_guard(value) SELECT NOT ${riskBlock('st_orders.id')} FROM st_orders WHERE id=?`).bind(order.id),
    // The count adjustment trigger must see these claims as no longer committed.
    db.prepare("UPDATE st_local_stock_claims SET status='shipped' WHERE order_id=? AND status='committed'").bind(order.id),
    db.prepare('INSERT INTO st_guard(value) SELECT changes()=?').bind(order.lines.length),
    db.prepare(`INSERT INTO st_local_stock_movements
     SELECT lower(hex(randomblob(16))), s.product_id, s.sku, s.on_hand, s.on_hand-c.quantity, 'fulfilled', ?, c.order_id
     FROM st_local_stock s JOIN st_local_stock_claims c USING (product_id, sku)
     WHERE c.order_id=? AND c.status='shipped'`).bind(at, order.id),
    db.prepare('INSERT INTO st_guard(value) SELECT changes()=?').bind(order.lines.length),
    db.prepare(`UPDATE st_local_stock AS s SET on_hand=m.after_count, revision=m.id
     FROM st_local_stock_movements m WHERE m.product_id=s.product_id AND m.sku=s.sku AND m.order_id=?`).bind(order.id),
   ],
  })
 } catch (error) {
  const current = await readOrder(db, order.id)
  if (current.shipment?.id === shipment.id && current.shipment.status === 'shipped') return current
  throw error
 }
}
