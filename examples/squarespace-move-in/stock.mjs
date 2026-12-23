// Opening stock for Pier. Squarespace takes a unit off its Stock figure when an order is
// paid, so the units in the orders that move are added back: each reserves its own share.
import { lines } from './tables.mjs'

export function stock(catalog, open, leave, warehouse) {
 const promised = new Map(), users = new Map(), list = []
 for (const order of open) for (const line of order.lines) promised.set(line.sku, (promised.get(line.sku) ?? 0) + line.quantity)
 const all = catalog.flatMap(product => product.variants.map(variant => ({ ...variant, title: product.title, name: [product.title, ...variant.values].join(' · ') })))
 for (const { sku, name } of all) if (sku) users.set(sku, [...users.get(sku) ?? [], name])
 for (const { sku, name, stock: shown } of all) {
  if (!sku) { leave(`stock of ${name}`, 'no SKU. Give it one in Squarespace, then export again.'); continue }
  if (users.get(sku).length > 1) { leave(`stock of ${name}`, `SKU ${sku} is on ${users.get(sku).join(' and ')}. Give each its own SKU first.`); continue }
  if (/^unlimited$/i.test(shown)) { leave(`stock of ${sku}`, 'Squarespace does not count it. Count the shelf before selling it.'); continue }
  if (!/^-?\d+$/.test(shown)) throw new Error(`products.csv says "${shown}" for the stock of ${sku}, which is not a count.`)
  const squarespace = Number(shown), units = promised.get(sku) ?? 0, opening = Math.max(0, squarespace + units)
  if (squarespace + units < 0) leave(`stock of ${sku}`, `Squarespace shows ${squarespace}. Count the shelf; it opens at zero.`)
  list.push({ sku, name, opening, afterOpenOrders: opening - units, squarespace })
 }
 // Uncounted goods still need an item in Pier before Stall can list them, and before an order for them can move.
 const uncounted = all.filter(({ sku, stock: shown }) => sku && users.get(sku).length === 1 && /^unlimited$/i.test(shown))
 return { stock: list, pier: {
  items: lines(['key', 'sku', 'name', 'barcode', 'unit', 'packSize'], [...list, ...uncounted].map(row => [row.sku, row.sku, row.name, '', 'each', '1'])),
  locations: lines(['key', 'name', 'warehouse', 'kind'], [['shelf', 'Shelf', warehouse, 'bin']]),
  positions: lines(['key', 'itemKey', 'locationKey', 'status', 'quantity', 'unit', 'cost'], list.filter(row => row.opening).map(row => [row.sku, row.sku, 'shelf', 'sellable', row.opening, 'each', '0'])),
 } }
}
