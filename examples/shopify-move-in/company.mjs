// An invented shop, Fern & Finch, as Shopify hands it over on the day it moves.
// Everything here is made up and repeats exactly for the same day.
//   node examples/shopify-move-in/company.mjs <folder> [YYYY-MM-DD] [fixed]
import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const timeZone = 'America/New_York'
const firsts = ['Ana', 'Zoë', 'José', 'Siân', 'Björn', 'Chloé', 'Dmitri', 'Efua', 'Fatima', 'Grace', 'Hugo', 'Imani', 'Jürgen', 'Kiri', 'Łucja', 'Mateo', 'Noor', 'Oisín', 'Priya', 'Renée']
const lasts = ['Abbott', 'Beaumont', 'Castañeda', 'Dvořák', 'Eriksen', 'Fitzgerald', 'García', 'Håkansson', 'Ibrahim', 'Jansson', 'Kowalski', 'Larose', 'Müller', 'Nakamura', "O'Neill", 'Peña', 'Quigley', 'Rossi', 'Søndergaard', 'Tremblay']
const places = [['Burlington', 'VT', '05401'], ['Portland', 'ME', '04101'], ['Boston', 'MA', '02116'], ['Albany', 'NY', '12207'], ['Philadelphia', 'PA', '19103'], ['Austin', 'TX', '78702'], ['Denver', 'CO', '80202'], ['Seattle', 'WA', '98101'], ['Anchorage', 'AK', '99501'], ['Wilmington', 'DE', '19801']]
const materials = ['Birch', 'Linen', 'Stoneware', 'Wool', 'Copper', 'Ash', 'Cotton', 'Slate', 'Cedar', 'Brass']
const things = [['Mug', 'Tableware'], ['Throw', 'Textiles'], ['Bowl', 'Tableware'], ['Candle', 'Home'], ['Apron', 'Textiles'], ['Tray', 'Home'], ['Hook', 'Hardware']]
const colors = ['Moss', 'Crème', 'Slate Blue', 'Rust']
const sizes = ['Small', 'Medium', 'Large']

export const productHeaders = ['Handle', 'Title', 'Body (HTML)', 'Vendor', 'Product Category', 'Type', 'Tags', 'Published', 'Option1 Name', 'Option1 Value', 'Option1 Linked To', 'Option2 Name', 'Option2 Value', 'Option2 Linked To', 'Option3 Name', 'Option3 Value', 'Option3 Linked To', 'Variant SKU', 'Variant Grams', 'Variant Inventory Tracker', 'Variant Inventory Policy', 'Variant Fulfillment Service', 'Variant Price', 'Variant Compare At Price', 'Variant Requires Shipping', 'Variant Taxable', 'Unit Price Total Measure', 'Unit Price Total Measure Unit', 'Unit Price Base Measure', 'Unit Price Base Measure Unit', 'Variant Barcode', 'Image Src', 'Image Position', 'Image Alt Text', 'Gift Card', 'SEO Title', 'SEO Description', 'Care (product.metafields.custom.care)', 'Variant Image', 'Variant Weight Unit', 'Variant Tax Code', 'Cost per item', 'Status']
const inventoryHeaders = ['Handle', 'Title', 'Option1 Name', 'Option1 Value', 'Option2 Name', 'Option2 Value', 'Option3 Name', 'Option3 Value', 'SKU', 'HS Code', 'COO', 'Location', 'Bin name', 'Incoming (not editable)', 'Unavailable (not editable)', 'Committed (not editable)', 'Available (not editable)', 'On hand (current)', 'On hand (new)']
const customerHeaders = ['Customer ID', 'First Name', 'Last Name', 'Email', 'Accepts Email Marketing', 'Default Address Company', 'Default Address Address1', 'Default Address Address2', 'Default Address City', 'Default Address Province Code', 'Default Address Country Code', 'Default Address Zip', 'Default Address Phone', 'Phone', 'Accepts SMS Marketing', 'Total Spent', 'Total Orders', 'Note', 'Tax Exempt', 'Tags']
const orderHeaders = ['Name', 'Email', 'Financial Status', 'Paid at', 'Fulfillment Status', 'Fulfilled at', 'Accepts Marketing', 'Currency', 'Subtotal', 'Shipping', 'Taxes', 'Total', 'Discount Code', 'Discount Amount', 'Shipping Method', 'Created at', 'Lineitem quantity', 'Lineitem name', 'Lineitem price', 'Lineitem compare at price', 'Lineitem sku', 'Lineitem requires shipping', 'Lineitem taxable', 'Lineitem fulfillment status', 'Shipping Name', 'Shipping Street', 'Shipping Address1', 'Shipping Address2', 'Shipping Company', 'Shipping City', 'Shipping Zip', 'Shipping Province', 'Shipping Country', 'Shipping Phone', 'Notes', 'Note Attributes', 'Cancelled at', 'Payment Method', 'Payment Reference', 'Refunded Amount', 'Vendor', 'Outstanding Balance', 'Employee', 'Location', 'Id', 'Tags', 'Risk Level', 'Source', 'Lineitem discount', 'Phone']

const usd = cents => (cents / 100).toFixed(2)
const plain = text => text.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/ø/g, 'o').replace(/Ł/g, 'L')
const slug = text => plain(text).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
const cell = value => { const text = value == null ? '' : String(value); return /[",\n\r]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text }
export const csv = (headers, rows) => [headers, ...rows.map(row => headers.map(name => row[name]))].map(row => row.map(cell).join(',')).join('\n') + '\n'
/** Shopify prints the shop's own wall time with the offset of that day. */
export function shopifyTime(at) {
 const wall = new Date(at).toLocaleString('sv-SE', { timeZone }), offset = Math.round((Date.parse(wall.replace(' ', 'T') + 'Z') - Math.floor(at / 1000) * 1000) / 3600000)
 return `${wall} ${offset < 0 ? '-' : '+'}${String(Math.abs(offset)).padStart(2, '0')}00`
}

/** `fixed` is the same shop after its owner gave four products the SKUs they lacked or shared. */
export function company(day = '2026-12-21', { fixed = false } = {}) {
 let seed = 20261221
 const random = () => { seed = Math.imul(seed ^ seed >>> 15, seed | 1); seed ^= seed + Math.imul(seed ^ seed >>> 7, seed | 61); return ((seed ^ seed >>> 14) >>> 0) / 4294967296 }
 const pick = list => list[Math.floor(random() * list.length)], between = (low, high) => low + Math.floor(random() * (high - low + 1))
 const now = Date.parse(day + 'T14:00:00Z'), hour = 3600000

 // 140 products: 70 simple, 70 with variants.
 const products = [], productRows = []
 for (let n = 0; n < 140; n++) {
  const [thing, type] = things[n % things.length], title = `${materials[Math.floor(n / things.length) % 10]} ${thing}${n >= 70 ? ' No. ' + (n - 69) : ''}`
  const product = { handle: slug(title), title, type, status: 'active', published: true, tags: [materials[Math.floor(n / 7) % 10].toLowerCase(), ...(n % 9 === 0 ? ['gift', 'Bestseller'] : [])], variants: [] }
  const base = between(900, 9800), code = slug(title).toUpperCase()
  if (n % 2) for (const size of n % 4 === 1 ? sizes : [null]) for (const color of colors.slice(0, n % 4 === 1 ? 2 : 4))
   product.variants.push({ options: { ...(size ? { Size: size } : {}), Color: color }, sku: `${code}-${size ? size[0] : ''}${slug(color).toUpperCase()}`, cents: base + (size === 'Large' ? 600 : 0) })
  else product.variants.push({ options: {}, sku: code, cents: base })
  for (const variant of product.variants) Object.assign(variant, { grams: between(80, 2400), cost: Math.round(base * 0.4), compareAt: 0, onHand: between(2, 40), committed: 0, unavailable: n % 31 === 0 ? 1 : 0 })
  products.push(product)
 }
 // The mess a shop of some years has.
 products[0].handle = 'crème-birch-mug'; products[0].title = 'Crème Birch Mug — “the original”'
 products[2].handle = 'birch-bowl-turned-by-hand-in-the-old-dairy-with-a-beeswax-finish-made-to-order-since-2014'
 products[4].variants[0].sku = "'00417"                       // a number Shopify protects with an apostrophe
 if (!fixed) products[6].variants[0].sku = ''                             // never given a SKU
 if (!fixed) products[7].variants[1].sku = ''                             // one variant without a SKU
 if (!fixed) products[10].variants[0].sku = products[8].variants[0].sku   // the same SKU on two products
 products[12].variants[0].compareAt = products[12].variants[0].cents           // "was" price equal to the price
 products[14].variants[0].compareAt = products[14].variants[0].cents + 1500
 products[16].variants[0].cents = 0                           // a free sample
 products[18].gift = true; products[18].title = 'Fern & Finch Gift Card'; products[18].handle = 'gift-card'
 for (const n of [20, 21, 22, 23]) products[n].status = 'archived'
 for (const n of [24, 25, 26]) products[n].status = 'draft'
 products[28].published = false
 products[30].oversell = true; products[30].variants[0].onHand = 0
 products[32].variants[0].onHand = -2                         // oversold long ago and never corrected
 products[34].untracked = true
 const lead = products.filter((p, n) => n >= 40 && p.status === 'active' && p.published)

 const photo = (product, n) => `https://cdn.shopify.com/s/files/1/0999/0001/files/${slug(product.title)}-${n}.jpg?v=17${String(10000000 + n)}`
 for (const [n, product] of products.entries()) {
  const images = Array.from({ length: n % 11 === 5 ? 0 : 1 + n % 3 }, (_, i) => photo(product, i + 1)), simple = !Object.keys(product.variants[0].options).length
  const names = Object.keys(product.variants[0].options)
  product.images = images
  for (let i = 0; i < Math.max(product.variants.length, images.length); i++) {
   const variant = product.variants[i], row = { Handle: product.handle }
   if (!i) Object.assign(row, { Title: product.title, 'Body (HTML)': `<p>${product.title}, made in Vermont.</p>\n<ul><li>Care &amp; use: wipe clean</li><li>Finish: “natural”, 100%</li></ul>`, Vendor: n % 5 ? 'Fern & Finch' : 'Atelier Zoë', 'Product Category': 'Home & Garden', Type: product.type, Tags: product.tags.join(', '), Published: String(product.published), 'Gift Card': String(!!product.gift), 'SEO Title': n % 4 ? '' : `${product.title} | Fern & Finch`, 'Care (product.metafields.custom.care)': n % 6 ? '' : 'Hand wash', Status: product.status })
   if (variant) {
    if (!i) Object.assign(row, simple ? { 'Option1 Name': 'Title' } : Object.fromEntries(names.map((name, o) => [`Option${o + 1} Name`, name])))
    Object.assign(row, simple ? { 'Option1 Value': 'Default Title' } : Object.fromEntries(names.map((name, o) => [`Option${o + 1} Value`, variant.options[name]])),
     { 'Variant SKU': variant.sku, 'Variant Grams': `${variant.grams}.0`, 'Variant Inventory Tracker': product.untracked ? '' : 'shopify', 'Variant Inventory Policy': product.oversell ? 'continue' : 'deny', 'Variant Fulfillment Service': 'manual', 'Variant Price': usd(variant.cents), 'Variant Compare At Price': variant.compareAt ? usd(variant.compareAt) : '', 'Variant Requires Shipping': 'true', 'Variant Taxable': 'true', 'Variant Weight Unit': 'g', 'Cost per item': usd(variant.cost), 'Variant Image': !simple && images.length > 1 && i < 2 ? images[i] : '' })
   }
   if (images[i]) Object.assign(row, { 'Image Src': images[i], 'Image Position': i + 1, 'Image Alt Text': i ? '' : product.title })
   productRows.push(row)
  }
 }

 // 900 customers, some of them twice, some without an email.
 const customers = [], address = n => { const [city, state, zip] = places[n % places.length]; return { line1: `${10 + n} ${pick(['Maple', 'Mill', 'Église', 'Harbor'])} Street`, line2: n % 7 ? '' : `Apt ${1 + n % 9}`, city, state, zip, country: 'US' } }
 for (let n = 0; n < 900; n++) {
  const first = firsts[n % 20], last = lasts[Math.floor(n / 20) % 20], mail = `${slug(first)}.${slug(last)}${n >= 400 ? n : ''}@example.test`
  customers.push({ id: 7000000000000 + n, first, last, email: n % 61 === 60 ? '' : n % 97 === 96 ? mail.replace(/^./, c => c.toUpperCase()) : mail, mail, phone: n % 61 === 60 ? `+1802555${String(1000 + n)}` : '', yes: n % 5 < 2, sms: n % 40 === 0, note: n % 75 === 0 ? 'Prefers no plastic wrap' : '', tags: n % 30 === 0 ? ['VIP'] : n % 45 === 1 ? ['wholesale enquiry', 'VIP'] : [], address: address(n), spent: 0, orders: 0 })
 }
 customers[899] = { ...customers[3], id: 7000000000899, email: customers[3].email.toUpperCase(), yes: false, note: 'Asked by phone to stop the newsletter' }
 customers[898].address = { line1: '12 Rue Sainte-Catherine', line2: '', city: 'Montréal', state: 'QC', zip: 'H2X 1Z6', country: 'CA' }

 // 900 past orders and the 8 that are paid and not yet sent.
 const orders = []
 const place = (n, at, customer, lines, more = {}) => {
  const goods = lines.reduce((sum, line) => sum + line.quantity * line.cents, 0), discount = more.code ? Math.round(goods * 0.1) : 0
  const northeast = ['VT', 'ME', 'MA', 'NY', 'PA'].includes(customer.address.state), after = goods - discount
  const shipping = more.pos ? 0 : northeast ? after >= 7500 ? 0 : 500 : ['AK', 'HI'].includes(customer.address.state) ? 2400 : after >= 15000 ? 0 : 900
  const tax = customer.address.state === 'VT' ? Math.round(after * 0.06) : 0
  const order = { name: `#${n}`, id: 5600000000000 + n, at, customer, lines, goods, discount, shipping, tax, total: after + shipping + tax, refunded: 0, status: 'paid', fulfilled: at + 30 * hour, address: customer.address, note: '', ...more }
  orders.push(order)
  return order
 }
 const basket = () => { const chosen = new Map(); for (let i = between(1, 3); i > 0; i--) { const product = pick(lead), variant = pick(product.variants); chosen.set(variant.sku, { sku: variant.sku, name: product.title + (Object.keys(variant.options).length ? ' - ' + Object.values(variant.options).join(' / ') : ''), quantity: between(1, 2), cents: variant.cents }) } return [...chosen.values()] }
 for (let n = 0; n < 900; n++) {
  const at = now - Math.round((900 - n) * 2.2 * 24 * hour) + between(0, 20) * hour
  const more = { ...(n % 9 === 4 ? { code: 'WELCOME10' } : {}), ...(n % 50 === 7 ? { pos: true } : {}) }, lines = basket()
  if (n < 60) for (const line of lines) line.cents = Math.max(500, line.cents - 300)
  if (n % 80 === 11) lines[0] = { sku: '', name: 'Discontinued Beeswax Wrap', quantity: 1, cents: 1200 }   // deleted product
  const order = place(1001 + n, at, more.pos && n % 100 === 7 ? { ...customers[60], email: '', address: customers[0].address } : customers[(n * 7) % 898], lines, more)
  if (n % 60 === 20) Object.assign(order, { status: 'refunded', refunded: order.total })
  else if (n % 45 === 9) Object.assign(order, { status: 'partially_refunded', refunded: Math.min(1000, order.total) })
  else if (n % 150 === 99) Object.assign(order, { status: 'voided', cancelled: at + hour, fulfilled: null })
 }
 // The return on its way: approved and labelled in Shopify, the parcel is with the carrier.
 const returned = orders[893]
 Object.assign(returned, { status: 'paid', refunded: 0, cancelled: undefined, fulfilled: returned.at + 30 * hour })
 const sellable = lead.filter(product => product.variants.every(variant => variant.onHand > 6))
 const line = (product, v, quantity, cents) => { const variant = product.variants[v]; variant.committed += quantity; return { sku: variant.sku, name: product.title + (Object.keys(variant.options).length ? ' - ' + Object.values(variant.options).join(' / ') : ''), quantity, cents: cents ?? variant.cents } }
 const open = (n, hoursAgo, who, lines, more = {}) => place(n, now - hoursAgo * hour, customers[who], lines, { fulfilled: null, open: true, ...more })
 open(1901, 92, 10, [line(sellable[0], 0, 1)])
 open(1902, 71, 21, [line(sellable[1], 1, 2), line(sellable[2], 0, 1)], { code: 'WELCOME10' })
 open(1903, 66, 32, [line(sellable[3], 0, 1, sellable[3].variants[0].cents - 400)])       // sold before a price rise
 open(1904, 47, 45, [line(sellable[4], 0, 3)], { note: 'Gift for my sister — please leave the price out of the box' })
 open(1905, 30, 50, [line(sellable[5], 0, 1)])                                             // Vermont, with sales tax
 open(1906, 26, 68, [line(sellable[6], 0, 1), line(sellable[7], 1, 1)])
 const last = sellable[8].variants[0]; last.onHand = 1
 open(1907, 9, 77, [line(sellable[8], 0, 1)])                                              // the last one on the shelf
 open(1908, 3, 898, [line(sellable[9], 0, 1)])                                             // to Montréal
 for (const order of orders) if (!order.cancelled) { order.customer.spent = (order.customer.spent ?? 0) + order.total - order.refunded; order.customer.orders = (order.customer.orders ?? 0) + 1 }

 const orderRows = orders.toReversed().flatMap(order => order.lines.map((item, i) => ({
  Name: order.name, Email: order.customer.email, 'Lineitem quantity': item.quantity, 'Lineitem name': item.name, 'Lineitem price': usd(item.cents), 'Lineitem sku': item.sku, 'Lineitem requires shipping': 'true', 'Lineitem taxable': 'true', 'Lineitem fulfillment status': order.fulfilled ? 'fulfilled' : 'pending', 'Lineitem discount': '0.00', Vendor: 'Fern & Finch', 'Created at': shopifyTime(order.at),
  ...(i ? {} : { 'Financial Status': order.status, 'Paid at': order.status === 'voided' ? '' : shopifyTime(order.at), 'Fulfillment Status': order.fulfilled ? 'fulfilled' : 'unfulfilled', 'Fulfilled at': order.fulfilled ? shopifyTime(order.fulfilled) : '', 'Accepts Marketing': order.customer.yes ? 'yes' : 'no', Currency: 'USD', Subtotal: usd(order.goods - order.discount), Shipping: usd(order.shipping), Taxes: usd(order.tax), Total: usd(order.total), 'Discount Code': order.code ?? '', 'Discount Amount': usd(order.discount), 'Shipping Method': order.pos ? '' : 'Standard',
   ...(order.pos ? {} : { 'Shipping Name': `${order.customer.first} ${order.customer.last}`, 'Shipping Street': order.address.line1, 'Shipping Address1': order.address.line1, 'Shipping Address2': order.address.line2, 'Shipping City': order.address.city, 'Shipping Zip': order.address.zip.startsWith('0') ? "'" + order.address.zip : order.address.zip, 'Shipping Province': order.address.state, 'Shipping Country': order.address.country }),
   Notes: order.note, 'Cancelled at': order.cancelled ? shopifyTime(order.cancelled) : '', 'Payment Method': order.pos ? 'Cash' : 'Shopify Payments', 'Payment Reference': `r${order.id}.1`, 'Refunded Amount': usd(order.refunded), 'Outstanding Balance': '0.00', Id: order.id, 'Risk Level': 'Low', Source: order.pos ? 'pos' : 'web' }),
 })))
 const inventoryRows = products.filter(p => !p.gift).flatMap(product => product.variants.map(variant => ({ Handle: product.handle, Title: product.title, 'Option1 Name': Object.keys(variant.options)[0] ?? 'Title', 'Option1 Value': Object.values(variant.options)[0] ?? 'Default Title', 'Option2 Name': Object.keys(variant.options)[1], 'Option2 Value': Object.values(variant.options)[1], SKU: variant.sku.replace(/^'/, ''), Location: 'Old Dairy', 'Bin name': '', 'Incoming (not editable)': 0, 'Unavailable (not editable)': variant.unavailable, 'Committed (not editable)': variant.committed, 'Available (not editable)': variant.onHand - variant.committed - variant.unavailable, 'On hand (current)': product.untracked ? 'not stocked' : variant.onHand })))
 const customerRows = customers.map(c => ({ 'Customer ID': `'${c.id}`, 'First Name': c.first, 'Last Name': c.last, Email: c.email, 'Accepts Email Marketing': c.yes ? 'yes' : 'no', 'Default Address Address1': c.address.line1, 'Default Address Address2': c.address.line2, 'Default Address City': c.address.city, 'Default Address Province Code': c.address.state, 'Default Address Country Code': c.address.country, 'Default Address Zip': c.address.zip.startsWith('0') ? "'" + c.address.zip : c.address.zip, Phone: c.phone ? "'" + c.phone : '', 'Accepts SMS Marketing': c.sms ? 'yes' : 'no', 'Total Spent': usd(c.spent), 'Total Orders': c.orders, Note: c.note, 'Tax Exempt': 'no', Tags: c.tags.join(', ') }))
 const redirectRows = [
  ['/products/fern-mug-2019', '/products/' + lead[0].handle], ['/products/old-throw', '/products/' + lead[1].handle], ['/products/beeswax-wrap', '/collections/tableware'],
  ['/collections/christmas-2023', '/collections/gifts'], ['/shop-all', '/collections/all'], ['/pages/find-us', '/pages/contact'], ['/instagram', 'https://social.example.test/fernandfinch'], ['/products/retired-hook', '/products/' + products[20].handle],
 ].map(([from, to]) => ({ 'Redirect from': from, 'Redirect to': to }))
 const settings = {
  name: 'Fern & Finch', timeZone, currency: 'USD', exportedAt: shopifyTime(now), location: 'Old Dairy, Burlington, VT',
  note: 'Read out by the owner from the Shopify admin. None of this is in any export: collections, shipping rates, the open return, habits.',
  collections: [
   { handle: 'tableware', title: 'Tableware', rule: { type: 'Tableware' } }, { handle: 'gifts', title: 'Gifts', rule: { tag: 'gift' } },
   { handle: 'staff-picks', title: 'Staff picks', products: lead.slice(3, 9).map(product => product.handle) },
  ],
  shipping: [
   { region: 'Northeast', states: ['CT', 'MA', 'ME', 'NH', 'NJ', 'NY', 'PA', 'RI', 'VT'], standardCents: 500, freeFromCents: 7500 },
   { region: 'Rest of the US', states: 'all others', standardCents: 900, freeFromCents: 15000 },
   { region: 'Alaska and Hawaii', states: ['AK', 'HI'], standardCents: 2400 }, { region: 'Canada', country: 'CA', standardCents: 2200 },
  ],
  discounts: [
   { code: 'WELCOME10', percent: 10, oncePerCustomer: true, used: orders.filter(order => order.code === 'WELCOME10').length }, { code: 'FREESHIP50', freeShipping: true, minimumCents: 5000 },
   { code: 'TAKE5', amountCents: 500, minimumCents: 4000 }, { code: 'GIFT15', percent: 15, collection: 'gifts' }, { code: 'SUMMER24', percent: 20, endedAt: '2024-09-01' }, { code: 'VIP', percent: 20, tag: 'VIP' },
  ],
  openReturn: { order: returned.name, line: { sku: returned.lines[0].sku, quantity: 1 }, state: 'Approved in Shopify. Parcel with the carrier. Refund due when it arrives.' },
  habits: ['Orders are packed at 9 and at 2, oldest first.', 'The order note is read before a box is closed.', 'Customers quote the number that starts with #.', 'Low stock is checked on Mondays.', 'The newsletter goes out on the first Thursday.'],
 }
 return { day, products, customers, orders, returned, settings, files: {
  'products_export.csv': csv(productHeaders, productRows), 'inventory_export.csv': csv(inventoryHeaders, inventoryRows), 'customers_export.csv': csv(customerHeaders, customerRows),
  'orders_export.csv': csv(orderHeaders, orderRows), 'redirects_export.csv': csv(['Redirect from', 'Redirect to'], redirectRows), 'settings.json': JSON.stringify(settings, null, 1) + '\n',
 } }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
 const [folder, day, state] = process.argv.slice(2)
 if (!folder) { console.error('Usage: node examples/shopify-move-in/company.mjs <folder> [YYYY-MM-DD]'); process.exit(1) }
 await mkdir(folder, { recursive: true })
 const { files } = company(day, { fixed: state === 'fixed' })
 for (const [name, text] of Object.entries(files)) await writeFile(join(folder, name), text)
 console.log(`Wrote ${Object.keys(files).join(', ')} to ${folder}`)
}
