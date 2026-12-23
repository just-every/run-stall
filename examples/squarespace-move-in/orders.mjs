// Squarespace's Orders CSV, split into finished orders, orders Stall can still send,
// and orders that finish in Squarespace.
import { cents, iso, mail, need, sum, table } from './tables.mjs'

const words = { usd: 'US dollars', aud: 'Australian dollars', nzd: 'New Zealand dollars' }
const countries = { US: 'the United States', AU: 'Australia', NZ: 'New Zealand' }
const noted = { 'PARTIALLY REFUNDED': 'PARTIALLY_REFUNDED', CANCELLED: 'CANCELED' }
const status = text => { const upper = text.trim().toUpperCase(); return noted[upper] ?? upper }
const number = name => name.trim().replace(/^#/, '')
const columns = ['Order ID', 'Email', 'Financial Status', 'Fulfillment Status', 'Currency', 'Shipping', 'Taxes', 'Amount Refunded', 'Total', 'Discount Amount', 'Shipping Method', 'Created at',
 'Lineitem quantity', 'Lineitem name', 'Lineitem price', 'Lineitem sku', 'Lineitem variant', 'Lineitem requires shipping', 'Shipping Name', 'Shipping Address1', 'Shipping City', 'Shipping Zip', 'Shipping Province', 'Shipping Country']

export function orders(text, stays, catalog, leave, { currency = 'usd', shipsTo = ['US'] } = {}) {
 const code = currency.toUpperCase(), dollars = currency === 'usd', kept = shipsTo.includes('US') ? [...shipsTo, 'CA'] : shipsTo
 const grouped = new Map(), history = [], open = [], finish = [], source = { orders: 0, paidCents: 0, refundedCents: 0 }, books = { orders: 0, paidCents: 0 }
 for (const row of need(table(text), 'orders.csv', columns)) grouped.set(row['Order ID'], [...grouped.get(row['Order ID']) ?? [], row])
 // A mistyped number must not send an order that should have stayed.
 const staying = new Set(stays.map(number).filter(Boolean)), known = new Set([...grouped.keys()].map(number)), unknown = [...staying].filter(name => !known.has(name))
 if (unknown.length) throw new Error(`No order in the export is called ${unknown.join(', ')}.`)
 const sold = new Set(catalog.flatMap(product => product.variants.map(variant => variant.sku)).filter(Boolean))
 // An order placed before its product had a SKU is matched by the product's exact title and options.
 const named = (title, variant) => { const match = catalog.filter(product => product.title === title).flatMap(product => product.variants).filter(entry => entry.values.join(', ') === variant && entry.sku); return match.length === 1 ? match[0].sku : '' }

 for (const [id, all] of grouped) {
  const first = all[0], total = cents(first.Total), refunded = cents(first['Amount Refunded'] || '0'), email = mail(first.Email), money = status(first['Financial Status']), stage = status(first['Fulfillment Status'])
  const items = new Map()
  for (const row of all) {
   const unitCents = cents(row['Lineitem price']), variant = row['Lineitem variant'], sku = row['Lineitem sku'] || named(row['Lineitem name'], variant) || 'NO-SKU', name = [row['Lineitem name'], variant].filter(Boolean).join(' · ').slice(0, 200)
   const key = [sku, name, unitCents].join('\n')
   items.set(key, { sku, name, quantity: Number(row['Lineitem quantity']) + (items.get(key)?.quantity ?? 0), unitCents, sent: !/^(false|no)$/i.test(row['Lineitem requires shipping']) })
  }
  const lines = [...items.values()], shippingCents = cents(first.Shipping || '0'), taxes = cents(first.Taxes || '0'), before = sum(lines, line => line.quantity * line.unitCents) + shippingCents
  // Outside the United States the prices can hold the tax already. The order then says null, for not recorded.
  const inside = !dollars && taxes > 0 && before - cents(first['Discount Amount'] || '0') === total, taxCents = inside ? null : taxes, discountCents = before + (taxCents ?? 0) - total
  const country = first['Shipping Country'], address = first['Shipping Address1'] ? { line1: first['Shipping Address1'], ...(first['Shipping Address2'] ? { line2: first['Shipping Address2'] } : {}), city: first['Shipping City'], state: first['Shipping Province'], postal_code: first['Shipping Zip'], country } : null
  const canceled = stage === 'CANCELED', charged = ['PAID', 'PARTIALLY_REFUNDED', 'REFUNDED'].includes(money), holds = charged && (!canceled || refunded < total)
  source.orders++
  if (charged) { source.paidCents += total; source.refundedCents += refunded }
  const stay = why => finish.push({ order: id, totalCents: total, paidCents: charged ? total : 0, refundedCents: charged ? refunded : 0, why })
  if (first.Currency !== code) { stay(`is not in ${words[currency]}`); continue }
  if (discountCents < 0) { stay('has amounts that do not add up from the export'); continue }
  if (staying.has(number(id))) { stay('was named as staying. Import its history after it settles.'); continue }
  if (!charged && !canceled) { stay('is not paid'); continue }
  if (canceled && holds) { stay('is canceled but not fully refunded. Refund it in Squarespace.'); continue }
  if (!canceled && money !== 'REFUNDED' && stage !== 'FULFILLED') {
   const unsent = lines.filter(line => !line.sent)
   if (stage !== 'PENDING') stay(`has the status ${first['Fulfillment Status'] || 'blank'}, which this script does not know`)
   else if (unsent.length === lines.length) stay('is for something that is not sent, such as a class or a download')
   else if (unsent.length) stay('mixes goods with something that is not sent, such as a class or a download')
   else if (refunded) stay('is partly refunded and not sent')
   else if (!address) stay('has no delivery address, such as a pickup')
   else if (!shipsTo.includes(country)) stay(`ships to ${country || 'no country'}. Stall ships within ${shipsTo.map(key => countries[key]).join(' and ')}.`)
   else if (!email) stay('has no email address')
   else if (new Set(lines.map(line => line.sku)).size !== lines.length || lines.some(line => !sold.has(line.sku))) stay('has an item without its own SKU in the products export')
   else open.push({ customerEmail: email, name: first['Shipping Name'], address, lines: lines.map(({ sku, quantity, unitCents }) => ({ sku, quantity, unitCents })), expectedTotalCents: total,
    movedFrom: { system: 'Squarespace', recordId: id, placedAt: iso(first['Created at']), ...(dollars ? {} : { currency: code }), shippingCents, discountCents, taxCents, ...(first['Shipping Method'] ? { shippingName: first['Shipping Method'].slice(0, 80) } : {}), ...(first['Private Notes'] ? { note: first['Private Notes'] } : {}) } })
   continue
  }
  if (!email) { books.orders++; if (charged) books.paidCents += total; leave(`order ${id}`, 'no email address, so it belongs to no customer history. Keep it for the books.'); continue }
  history.push({ recordId: id, email, createdAt: iso(first['Created at']), ...(dollars ? {} : { currency: code }),
   status: canceled ? 'cancelled' : money === 'REFUNDED' ? 'refunded' : money === 'PARTIALLY_REFUNDED' ? 'partially_refunded' : lines.some(line => line.sent) ? 'shipped' : 'paid', paid: charged,
   lines: lines.map(({ sent, ...line }) => line), shippingCents, taxCents, ...(discountCents ? { discountCents } : {}), totalCents: total,
   ...(address && kept.includes(country) && first['Shipping Name'] ? { address: { name: first['Shipping Name'], ...address } } : {}),
   ...(refunded ? { refunds: [{ recordId: `${id}-refunds`, status: 'succeeded', amountCents: refunded }] } : {}) })
 }
 return { history, open, finish, source, books }
}
