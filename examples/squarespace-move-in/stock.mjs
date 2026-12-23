// Opening stock for Pier. Squarespace takes a unit off its Stock figure when an order is paid.
import { ownSkus, pierFiles, promisedUnits, refusedSku, usableSku } from '../move-in/shared.mjs'

export function stock(catalog, open, leave, warehouse) {
 const promised = promisedUnits(open), users = new Map(), list = []
 const all = catalog.flatMap(product => product.variants.map(variant => ({ sku: variant.sku, stock: variant.stock, name: [product.title, ...variant.values].join(' · ') })))
 for (const { sku, name } of all) if (sku) users.set(sku, [...users.get(sku) ?? [], name])
 for (const { sku, name, stock: shown } of all) {
  if (!sku) { leave(`stock of ${name}`, 'no SKU. Give it one in Squarespace, then export again.'); continue }
  if (users.get(sku).length > 1) { leave(`stock of ${name}`, `SKU ${sku} is on ${users.get(sku).join(' and ')}. Give each its own SKU first.`); continue }
  if (!usableSku.test(sku)) { leave(`stock of ${sku}`, refusedSku); continue }
  if (/^unlimited$/i.test(shown)) { leave(`stock of ${sku}`, 'Squarespace does not count it. Count the shelf before selling it.'); continue }
  if (!/^-?\d+$/.test(shown)) throw new Error(`products.csv says "${shown}" for the stock of ${sku}, which is not a count.`)
  const squarespace = Number(shown), units = promised(sku), opening = Math.max(0, squarespace + units)
  if (squarespace + units < 0) leave(`stock of ${sku}`, `Squarespace shows ${squarespace}. Count the shelf; it opens at zero.`)
  list.push({ sku, name, opening, afterOpenOrders: opening - units, squarespace })
 }
 // Uncounted goods still need an item in Pier before Stall can list them, and before an order for them can move.
 const own = ownSkus(all.map(({ sku }) => sku)), uncounted = all.filter(({ sku, stock: shown }) => own.has(sku) && /^unlimited$/i.test(shown))
 return { stock: list, pier: pierFiles(list, warehouse, uncounted) }
}
