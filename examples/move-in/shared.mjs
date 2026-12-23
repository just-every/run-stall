// The rules every move into Stall follows, whatever the old shop was: how files are read
// and written, who counts as the same customer, what an order looks like and how stock
// opens. The folders beside this one hold only what differs.

export function rows(text) {
 const all = []
 let row = [], cell = '', quoted = false
 for (let i = text.startsWith('\uFEFF') ? 1 : 0; i < text.length; i++) {
  const ch = text[i]
  if (quoted) { if (ch !== '"') cell += ch; else if (text[i + 1] === '"') { cell += '"'; i++ } else quoted = false }
  else if (ch === '"') quoted = true
  else if (ch === ',') { row.push(cell); cell = '' }
  else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); all.push(row); row = []; cell = '' }
  else cell += ch
 }
 if (cell || row.length) { row.push(cell); all.push(row) }
 const [head, ...body] = all
 return body.filter(cells => cells.some(Boolean)).map(cells => Object.fromEntries(head.map((name, i) => [name.trim(), (cells[i] ?? '').trim()])))
}
const quote = text => /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
export const lines = (head, body) => [head, ...body].map(row => row.map(cell => quote(String(cell ?? ''))).join(',') + '\n').join('')

export const cents = text => { if (!/^-?\d+(\.\d{1,2})?$/.test(text)) throw new Error(`"${text}" is not an amount.`); return Math.round(Number(text) * 100) }
/** "2026-03-08 09:15:00 -0500" keeps its own offset. A time without one is refused, not guessed. */
export const iso = text => {
 const m = /^(\d{4}-\d\d-\d\d)[ T](\d\d:\d\d:\d\d)(?:\.\d+)? ?(Z|[+-]\d\d:?\d\d)$/.exec(text)
 if (!m) throw new Error(`"${text}" is not a time with its offset.`)
 return `${m[1]}T${m[2]}${m[3] === 'Z' ? 'Z' : m[3].replace(/^(...):?(..)$/, '$1:$2')}`
}
/** One mailbox is one customer, however it is written. Stall compares it the same way. */
export const mail = text => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text) ? text.toLowerCase() : ''
/** "#1901" and "1901" are one order. */
export const orderNumber = name => name.trim().replace(/^#/, '')
export const usableSku = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/
export const refusedSku = 'its SKU holds a space or another sign Stall refuses. Use letters, digits, dot, underscore, colon or dash, change it in the old shop and export again.'
/** The SKUs that Stall takes and that only one product or variant has. */
export const ownSkus = skus => new Set(skus.filter((sku, _, all) => usableSku.test(sku) && all.indexOf(sku) === all.lastIndexOf(sku)))
export const sum = (list, value) => list.reduce((total, item) => total + value(item), 0)
/** Files of at most `size` rows. Long customer notes start a new file sooner, because Stall reads up to 1 MB at once. */
export function chunk(list, size, bytes = 900_000) {
 const parts = []
 let used = 0
 for (const item of list) {
  const length = Buffer.byteLength(JSON.stringify(item)) + 1
  if (!parts.length || parts.at(-1).length === size || used + length > bytes) { parts.push([]); used = 0 }
  parts.at(-1).push(item); used += length
 }
 return parts
}

export const currencyWords = { usd: 'US dollars', aud: 'Australian dollars', nzd: 'New Zealand dollars' }
const countryNames = { US: 'the United States', AU: 'Australia', NZ: 'New Zealand' }
export const elsewhere = (country, shipsTo) => `ships to ${country || 'no country'}. Stall ships within ${shipsTo.map(code => countryNames[code]).join(' and ')}.`

/** The orders someone named to stay. A mistyped name must not send an order that should have stayed. */
export function stayingOrders(stays, names) {
 const staying = new Set(stays.map(orderNumber).filter(Boolean)), known = new Set([...names].map(orderNumber)), unknown = [...staying].filter(name => !known.has(name))
 if (unknown.length) throw new Error(`No order in the export is called ${unknown.join(', ')}.`)
 return name => staying.has(orderNumber(name))
}

const named = currency => currency === 'usd' ? {} : { currency: currency.toUpperCase() }
/** A paid order that Stall still has to send. */
export const openOrder = ({ system, recordId, email, name, address, items, totalCents, placedAt, currency, shippingCents, discountCents, taxCents, shippingName, note }) => ({
 customerEmail: email, name, address, lines: items.map(({ sku, quantity, unitCents }) => ({ sku, quantity, unitCents })), expectedTotalCents: totalCents,
 movedFrom: { system, recordId, placedAt, ...named(currency), shippingCents, discountCents, taxCents, ...(shippingName ? { shippingName: shippingName.slice(0, 80) } : {}), ...(note ? { note } : {}) },
})
/** An order that is over, for the customer's history. Past orders to Canada keep their address in a United States shop. */
export const finishedOrder = ({ recordId, email, name, address, items, totalCents, placedAt, currency, shippingCents, discountCents, taxCents, status, paid, refundedCents, shipsTo }) => ({
 recordId, email, createdAt: placedAt, ...named(currency), status, paid, lines: items.map(({ sku, name, quantity, unitCents }) => ({ sku, name, quantity, unitCents })), shippingCents, taxCents, ...(discountCents ? { discountCents } : {}), totalCents,
 ...(address && name && (shipsTo.includes(address.country) || shipsTo.includes('US') && address.country === 'CA') ? { address: { name, ...address } } : {}),
 ...(refundedCents ? { refunds: [{ recordId: `${recordId}-refunds`, status: 'succeeded', amountCents: refundedCents }] } : {}),
})

/** What the old shop still offers leaves out the units its paid orders wait for. The orders that move reserve
 * their own share here, so those units are added back. */
export function promisedUnits(open) {
 const promised = new Map()
 for (const order of open) for (const line of order.lines) promised.set(line.sku, (promised.get(line.sku) ?? 0) + line.quantity)
 return sku => promised.get(sku) ?? 0
}
/** The three files of Pier's reviewed import. `uncounted` goods get an item and no stock. */
export const pierFiles = (counted, warehouse, uncounted = []) => ({
 items: lines(['key', 'sku', 'name', 'barcode', 'unit', 'packSize'], [...counted, ...uncounted].map(row => [row.sku, row.sku, row.name, '', 'each', '1'])),
 locations: lines(['key', 'name', 'warehouse', 'kind'], [['shelf', 'Shelf', warehouse, 'bin']]),
 positions: lines(['key', 'itemKey', 'locationKey', 'status', 'quantity', 'unit', 'cost'], counted.filter(row => row.opening).map(row => [row.sku, row.sku, 'shelf', 'sellable', row.opening, 'each', row.cost || '0'])),
})
