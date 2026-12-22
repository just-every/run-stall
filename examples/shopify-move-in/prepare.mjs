// Turn a shop's Shopify exports into the files Stall's reviewed imports take.
// It reads and writes local files only and sends nothing anywhere.
//   node examples/shopify-move-in/prepare.mjs <exports folder> <output folder> [Shopify order names that stay, comma separated] [Pier warehouse]
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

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
const cents = text => { if (!/^-?\d+(\.\d{1,2})?$/.test(text)) throw new Error(`"${text}" is not an amount.`); return Math.round(Number(text) * 100) }
/** "2026-03-08 09:15:00 -0500" keeps its own offset; nothing is assumed about the shop's zone. */
const iso = text => { const m = /^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d) ([+-]\d\d)(\d\d)$/.exec(text); if (!m) throw new Error(`"${text}" is not a Shopify time.`); return `${m[1]}T${m[2]}${m[3]}:${m[4]}` }
const unquote = text => text.replace(/^'/, '')
const mail = text => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text) ? text.toLowerCase() : ''
const column = (row, ...names) => names.map(name => row[name]).find(value => value !== undefined) ?? ''
const orderNumber = name => name.trim().replace(/^#/, '')
const chunk = (list, size) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size))

const quote = text => /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
const lines = (head, body) => [head, ...body].map(row => row.map(cell => quote(String(cell))).join(',') + '\n').join('')

export function prepare(files, stays = [], warehouse = 'Main') {
 const left = [], leave = (what, why, count = 1) => left.push({ what, why, count })
 // Customers: one row per mailbox. A "no" on any of its rows wins.
 const people = new Map(), noted = { phone: 0, note: 0, address: 0 }
 for (const row of rows(files.customers)) {
  const email = mail(row.Email), name = `${row['First Name']} ${row['Last Name']}`.trim()
  if (!email) { leave(`customer ${unquote(row['Customer ID'] ?? '') || name}`, 'no email address, which is how Stall knows a customer'); continue }
  if (row.Phone) noted.phone++
  if (row.Note) noted.note++
  if (row['Default Address Address1']) noted.address++
  const tags = row.Tags.split(',').map(tag => tag.trim()).filter(Boolean), said = /^yes$/i.test(row['Accepts Email Marketing']), texts = row['Accepts SMS Marketing'] ?? ''
  const before = people.get(email)
  people.set(email, before ? { ...before, tags: [...new Set([...before.tags, ...tags])], email: before.email && said, noTexts: before.noTexts || /^no$/i.test(texts), rows: before.rows + 1 } : { name: name || email, tags, email: said, noTexts: /^no$/i.test(texts), rows: 1 })
 }
 const customers = [...people].map(([email, { name, tags }]) => ({ email, name, tags }))
 // Shopify's file has no consent date. Only a "no" can be carried truthfully; each "yes" needs its dated proof from the owner.
 const consent = [...people].flatMap(([email, person]) => [...(person.email ? [] : ['email']), ...(person.noTexts ? ['sms'] : [])].map(channel => ({ email, channel, status: 'unsubscribed' })))
 const askConsent = [...people].filter(([, person]) => person.email).map(([email]) => email)

 const grouped = new Map()
 for (const row of rows(files.orders)) grouped.set(row.Name, [...grouped.get(row.Name) ?? [], row])
 // A mistyped name must not send an order that should have stayed.
 const staying = new Set(stays.map(orderNumber).filter(Boolean)), known = new Set([...grouped.keys()].map(orderNumber)), unknown = [...staying].filter(name => !known.has(name))
 if (unknown.length) throw new Error(`No order in the export is called ${unknown.join(', ')}.`)
 const history = [], open = [], finish = [], totals = { orders: 0, paidCents: 0, refundedCents: 0 }, books = { orders: 0, paidCents: 0 }
 for (const [name, all] of grouped) {
  const first = all[0], total = cents(first.Total), refunded = cents(first['Refunded Amount'] || '0'), email = mail(first.Email)
  const items = new Map()
  for (const row of all) {
   const unitCents = cents(row['Lineitem price']), sku = unquote(row['Lineitem sku']) || 'NO-SKU', key = [sku, row['Lineitem name'], unitCents].join('\n')
   items.set(key, { sku, name: row['Lineitem name'].slice(0, 200), quantity: Number(row['Lineitem quantity']) + (items.get(key)?.quantity ?? 0), unitCents })
  }
  const lines = [...items.values()], goods = lines.reduce((sum, line) => sum + line.quantity * line.unitCents, 0)
  // Subtotal is after the discount on the items. What is left of the total besides tax is the shipping the customer paid.
  const taxCents = cents(first.Taxes), discountCents = goods - cents(first.Subtotal), shippingCents = total - cents(first.Subtotal) - taxCents
  const country = first['Shipping Country'], address = first['Shipping Address1'] ? { line1: first['Shipping Address1'], ...(first['Shipping Address2'] ? { line2: first['Shipping Address2'] } : {}), city: first['Shipping City'], state: first['Shipping Province'], postal_code: unquote(first['Shipping Zip']), country } : null
  totals.orders++
  const cancelled = !!first['Cancelled at'] || first['Financial Status'] === 'voided'
  // Sent is not paid, and a cancelled order can still hold the customer's money.
  const charged = ['paid', 'partially_refunded', 'refunded'].includes(first['Financial Status']), holds = charged && (!cancelled || refunded < total)
  if (holds) { totals.paidCents += total; totals.refundedCents += refunded }
  const stay = why => { finish.push({ order: name, totalCents: total, paidCents: holds ? total : 0, why }) }
  if (first.Currency !== 'USD') { stay('is not in US dollars'); continue }
  if (discountCents < 0 || shippingCents < 0) { stay('has amounts that do not add up from the export'); continue }
  if (staying.has(orderNumber(name))) { stay('has a return or change under way in Shopify. Import its history after it settles.'); continue }
  if (cancelled && holds) { stay('is cancelled but not fully refunded. Refund it in Shopify.'); continue }
  if (!cancelled && !charged) { stay('is not paid'); continue }
  if (!cancelled && first['Fulfillment Status'] !== 'fulfilled' && first['Financial Status'] !== 'refunded') {
   if (first['Fulfillment Status'] === 'partial') stay('is partly sent')
   else if (refunded) stay('is partly refunded and not sent')
   else if (country !== 'US') stay(`ships to ${country || 'no address'}. Stall ships within the United States.`)
   else if (!email) stay('has no email address')
   else if (new Set(lines.map(line => line.sku)).size !== lines.length || lines.some(line => line.sku === 'NO-SKU')) stay('has a line without its own SKU')
   else open.push({ customerEmail: email, name: first['Shipping Name'], address, lines: lines.map(({ sku, quantity, unitCents }) => ({ sku, quantity, unitCents })), expectedTotalCents: total,
    movedFrom: { system: 'Shopify', recordId: name, placedAt: iso(first['Created at']), shippingCents, discountCents, taxCents, ...(first['Shipping Method'] ? { shippingName: first['Shipping Method'].slice(0, 80) } : {}), ...(first.Notes ? { note: first.Notes } : {}) } })
   continue
  }
  if (!email) { books.orders++; if (holds) books.paidCents += total; leave(`order ${name}`, 'no email address, so it belongs to no customer history. Keep it for the books.'); continue }
  const status = cancelled ? 'cancelled' : first['Financial Status'] === 'refunded' ? 'refunded' : first['Financial Status'] === 'partially_refunded' ? 'partially_refunded' : 'shipped'
  history.push({ recordId: name, email, createdAt: iso(first['Created at']), status, paid: !cancelled, lines, shippingCents, taxCents, ...(discountCents ? { discountCents } : {}), totalCents: total,
   ...(address && ['US', 'CA'].includes(country) && first['Shipping Name'] ? { address: { name: first['Shipping Name'], ...address } } : {}),
   ...(refunded && !cancelled ? { refunds: [{ recordId: `${name}-refunds`, status: 'succeeded', amountCents: refunded }] } : {}) })
 }
 // What Shopify calls Available is what may still be sold. Orders that move reserve their own units, so those are added back.
 const committed = new Map(), stock = []
 for (const order of open) for (const line of order.lines) committed.set(line.sku, (committed.get(line.sku) ?? 0) + line.quantity)
 const counts = new Map()
 for (const row of rows(files.inventory)) {
  const sku = unquote(row.SKU), title = row.Title, available = column(row, 'Available (not editable)', 'Available')
  if (!sku) { leave(`stock of ${row.Handle} ${column(row, 'Option1 Value', 'Option 1 Value')}`.trim(), 'no SKU'); continue }
  if (available === 'not stocked' || column(row, 'On hand (current)', 'On hand') === 'not stocked') { leave(`stock of ${sku}`, 'Shopify does not count it. Count the shelf before selling it.'); continue }
  if (!/^-?\d+$/.test(available)) throw new Error(`The inventory export has no Available count for ${sku}. Export it with all states.`)
  const before = counts.get(sku)
  counts.set(sku, { sku, name: before?.name ?? [title, column(row, 'Option1 Value', 'Option 1 Value'), column(row, 'Option2 Value', 'Option 2 Value'), column(row, 'Option3 Value', 'Option 3 Value')].filter(value => value && value !== 'Default Title').join(' · '), handles: [...new Set([...before?.handles ?? [], row.Handle])], available: (before?.available ?? 0) + Number(available) })
 }
 for (const { sku, name, handles, available } of counts.values()) {
  if (handles.length > 1) { leave(`stock of ${sku}`, `counted under ${handles.join(' and ')}. Give each its own SKU first.`); continue }
  const opening = available + (committed.get(sku) ?? 0)
  if (opening < 0) leave(`stock of ${sku}`, `Shopify shows ${available} available. Count the shelf; it opens at zero.`)
  stock.push({ sku, name, opening: Math.max(0, opening), afterOpenOrders: Math.max(0, opening) - (committed.get(sku) ?? 0), shopifyAvailable: available })
 }
 if (noted.phone) leave('customer phone numbers', 'the customer list keeps email, name and tags', noted.phone)
 if (noted.note) leave('customer notes', 'the customer list keeps email, name and tags', noted.note)
 if (noted.address) leave('default addresses', 'customers save their own; past orders keep the address they went to', noted.address)
 const costs = new Map(rows(files.products).map(row => [unquote(column(row, 'Variant SKU', 'SKU')), row['Cost per item']]))
 const pier = {
  items: lines(['key', 'sku', 'name', 'barcode', 'unit', 'packSize'], stock.map(row => [row.sku, row.sku, row.name, '', 'each', '1'])),
  locations: lines(['key', 'name', 'warehouse', 'kind'], [['shelf', 'Shelf', warehouse, 'bin']]),
  positions: lines(['key', 'itemKey', 'locationKey', 'status', 'quantity', 'unit', 'cost'], stock.filter(row => row.opening).map(row => [row.sku, row.sku, 'shelf', 'sellable', row.opening, 'each', costs.get(row.sku) || '0'])),
 }
 const sum = (list, value) => list.reduce((total, item) => total + value(item), 0)
 return { customers: chunk(customers, 200), consent: chunk(consent, 200), askConsent, history: chunk(history, 200), open, finish, stock, pier, left, totals: {
  source: totals, merged: { customerRows: sum([...people.values()], person => person.rows), mailboxes: people.size, stopped: consent.filter(row => row.channel === 'email').length },
  history: { orders: history.length, paidCents: sum(history.filter(order => order.paid), order => order.totalCents), refundedCents: sum(history.flatMap(order => order.refunds ?? []), refund => refund.amountCents) },
  open: { orders: open.length, paidCents: sum(open, order => order.expectedTotalCents) }, finishInShopify: { orders: finish.length, paidCents: sum(finish, order => order.paidCents) }, keptForTheBooks: books,
 } }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
 const [from, to, stays = '', warehouse] = process.argv.slice(2)
 if (!from || !to) { console.error('Usage: node examples/shopify-move-in/prepare.mjs <exports folder> <output folder> [order names that stay in Shopify] [Pier warehouse]'); process.exit(1) }
 const read = name => readFile(join(from, `${name}_export.csv`), 'utf8')
 const ready = prepare({ customers: await read('customers'), orders: await read('orders'), inventory: await read('inventory'), products: await read('products') }, stays.split(',').filter(Boolean), warehouse)
 await mkdir(to, { recursive: true })
 const save = (name, value) => writeFile(join(to, name), JSON.stringify(value, null, 1) + '\n')
 for (const kind of ['customers', 'consent', 'history']) for (const [i, part] of ready[kind].entries()) await save(`${kind}-${i + 1}.json`, part)
 await save('open-orders.json', ready.open)
 await writeFile(join(to, 'stock.csv'), 'SKU,Name,Opening stock,After open orders,Shopify available\n' + ready.stock.map(row => [row.sku, `"${row.name.replaceAll('"', '""')}"`, row.opening, row.afterOpenOrders, row.shopifyAvailable].join(',') + '\n').join(''))
 for (const [kind, text] of Object.entries(ready.pier)) await writeFile(join(to, `pier-${kind}.csv`), text)
 await save('report.json', { totals: ready.totals, finishInShopify: ready.finish, notMoved: ready.left, askTheOwnerForConsentProof: ready.askConsent })
 console.log(JSON.stringify(ready.totals, null, 1))
}
