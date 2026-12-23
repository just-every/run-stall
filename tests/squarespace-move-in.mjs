// A small Squarespace shop with classes, variants and unsent orders moves into the built
// Worker with a real Pier. Only Stripe, mail, DNS and the photo host are stand-ins.
// shopify-move-in.test.mjs runs it.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { chunk, lines } from '../examples/move-in/shared.mjs'
import { prepare } from '../examples/squarespace-move-in/prepare.mjs'
import { installation } from './api/harness.mjs'
import { solidPng, stripeEdge } from './api/network.mjs'
import { pierInstallation } from './api/pier.mjs'

const photo = 'https://images.squarespace-cdn.com/content/v1/'
const file = (head, rows) => lines(head, rows.map(row => head.map(name => row[name] ?? '')))
const productHead = ['Product ID [Non Editable]', 'Variant ID [Non Editable]', 'Product Type [Non Editable]', 'Product Page', 'Product URL', 'Title', 'Description', 'SKU', 'Option Name 1', 'Option Value 1', 'Price', 'Sale Price', 'On Sale', 'Stock', 'Categories', 'Tags', 'Visible', 'Hosted Image URLs']
const product = (id, Title, slug, SKU, Price, Stock, more = {}) => ({ [productHead[0]]: id, [productHead[2]]: 'PHYSICAL', 'Product Page': 'shop', 'Product URL': slug, Title, Description: `<p>${Title}</p>`, SKU, Price, 'On Sale': 'No', Stock, Categories: '/tableware', Visible: 'Yes', ...more })
const products = file(productHead, [
 product('p1', 'Everyday mug', 'everyday-mug', 'MUG-OAT', '34.00', '4', { 'Option Name 1': 'Glaze', 'Option Value 1': 'Oatmeal', Tags: 'gift', 'Hosted Image URLs': `${photo}a.png ${photo}b.png ${photo}c.png` }),
 { [productHead[0]]: 'p1', SKU: 'MUG-FERN', 'Option Name 1': 'Glaze', 'Option Value 1': 'Fern', Price: '34.00', 'On Sale': 'No', Stock: '3' },
 product('p2', 'Platter', 'platter', 'PLATTER', '120.00', '2', { 'Sale Price': '96.00', 'On Sale': 'Yes' }),
 product('p3', 'Old mug', 'old-mug', 'OLD-MUG', '20.00', '1', { Visible: 'No' }),
 product('p4', 'Name tile', 'name-tile', 'TILE', '15.00', 'Unlimited'),
 product('p5', 'Moon jar', 'moon-jar', 'MOON', '180.00', '1'),
 product('p6', 'Wheel course', 'wheel-course', 'COURSE', '285.00', '3', { [productHead[2]]: 'SERVICE', 'Product Page': 'courses' }),
])
const orderHead = ['Order ID', 'Email', 'Financial Status', 'Fulfillment Status', 'Currency', 'Subtotal', 'Shipping', 'Taxes', 'Amount Refunded', 'Total', 'Discount Amount', 'Shipping Method', 'Created at', 'Lineitem quantity', 'Lineitem name', 'Lineitem price', 'Lineitem sku', 'Lineitem variant', 'Lineitem requires shipping',
 'Shipping Name', 'Shipping Address1', 'Shipping Address2', 'Shipping City', 'Shipping Zip', 'Shipping Province', 'Shipping Country', 'Private Notes']
const home = { 'Shipping Name': 'Ana Reed', 'Shipping Address1': '4 Hill St', 'Shipping City': 'Durham', 'Shipping Zip': '27701', 'Shipping Province': 'NC', 'Shipping Country': 'US' }
const line = (name, price, sku, more = {}) => ({ 'Lineitem quantity': 1, 'Lineitem name': name, 'Lineitem price': price, 'Lineitem sku': sku, 'Lineitem requires shipping': 'true', ...more })
const order = (id, status, total, [first, ...rest], more = {}) => [{ 'Order ID': id, Email: 'Ana@example.test', 'Financial Status': 'PAID', 'Fulfillment Status': status, Currency: 'USD', Shipping: '9.00', Taxes: '0.00', 'Amount Refunded': '0.00', Total: total, 'Created at': '2026-11-20 10:00:00 -0500', ...home, ...first, ...more },
 ...rest.map(entry => ({ 'Order ID': id, Email: 'Ana@example.test', ...entry }))]
const course = line('Wheel course', '285.00', 'COURSE', { 'Lineitem requires shipping': 'false' }), nowhere = Object.fromEntries(Object.keys(home).map(key => [key, '']))
const orders = file(orderHead, [
 ...order('01001', 'FULFILLED', '43.00', [line('Everyday mug', '34.00', 'MUG-OAT', { 'Lineitem variant': 'Oatmeal' })], { 'Amount Refunded': '34.00', 'Financial Status': 'PARTIALLY_REFUNDED' }),
 ...order('01002', 'CANCELED', '43.00', [line('Everyday mug', '34.00', 'MUG-OAT')], { 'Financial Status': 'REFUNDED', 'Amount Refunded': '43.00' }),
 ...order('01003', 'FULFILLED', '285.00', [course], { ...nowhere, Shipping: '0.00' }),
 ...order('01004', 'PENDING', '191.10', [line('Everyday mug', '34.00', 'MUG-FERN', { 'Lineitem variant': 'Fern', 'Lineitem quantity': 3 }), line('Platter', '96.00', 'PLATTER')], { Taxes: '3.90', 'Discount Amount': '19.80', 'Private Notes': 'A gift' }),
 ...order('01005', 'PENDING', '189.00', [line('Moon jar', '180.00', '')]),
 ...order('01006', 'PENDING', '285.00', [course], { ...nowhere, Shipping: '0.00' }),
 ...order('01007', 'PENDING', '414.00', [line('Platter', '120.00', 'PLATTER'), course]),
 ...order('01008', 'PENDING', '34.00', [line('Everyday mug', '34.00', 'MUG-OAT')], { ...nowhere, Shipping: '0.00', 'Shipping Method': 'Studio pickup' }),
 ...order('01009', 'PENDING', '43.00', [line('Everyday mug', '34.00', 'MUG-OAT')], { 'Shipping Province': 'QC', 'Shipping Country': 'CA' }),
])
const profileHead = ['Email', 'First Name', 'Last Name', 'Tags', 'Accepts Marketing', 'Subscriber Since', 'Subscriber Source', 'Shipping Phone Number', 'Shipping Address 1']
const profiles = file(profileHead, [{ Email: 'ana@example.test', 'First Name': 'Ana', 'Last Name': 'Reed', 'Accepts Marketing': 'false', 'Shipping Address 1': '4 Hill St' }, { Email: 'bo@example.test', 'Accepts Marketing': 'true', 'Subscriber Since': '2025-02-01 09:00:00 -0500', 'Subscriber Source': 'Checkout' }])

/** A Squarespace shop moves in with its options, photos, addresses and unsent orders, and its classes stay. */
export async function squarespaceMove(t) {
 const source = { products, orders, profiles }, ready = prepare(source), { totals } = ready
 assert.deepEqual(ready.open.map(({ movedFrom, expectedTotalCents }) => [movedFrom.recordId, expectedTotalCents, movedFrom.discountCents, movedFrom.taxCents]), [['01004', 19110, 1980, 390], ['01005', 18900, 0, 0]])
 assert.equal(ready.open[1].lines[0].sku, 'MOON', 'an order from before the SKU finds its product by title')
 assert.deepEqual(Object.fromEntries(ready.finish.map(({ order, why }) => [order, why.split(',')[0]])), { '01006': 'is for something that is not sent', '01007': 'mixes goods with something that is not sent', '01008': 'has no delivery address', '01009': 'ships to CA. Stall ships within the United States.' })
 for (const key of ['orders', 'paidCents', 'refundedCents']) assert.equal(totals.source[key], (totals.history[key] ?? 0) + (totals.open[key] ?? 0) + totals.finishInSquarespace[key], `every order and cent is accounted for: ${key}`)
 assert.deepEqual([ready.consent[0], ready.yesToConfirm[0], ready.yesWithoutDate], [[{ email: 'ana@example.test', channel: 'email', status: 'unsubscribed' }], [{ email: 'bo@example.test', channel: 'email', status: 'subscribed', proof: { source: 'Squarespace: Checkout', at: '2025-02-01 09:00:00 -0500', reference: 'Squarespace contacts export' } }], []])
 assert.throws(() => prepare(source, ['1999']), /No order in the export is called 1999/)
 assert.throws(() => prepare({ ...source, orders: orders.replace('Lineitem sku', 'Item code') }), /orders.csv has no column called Lineitem sku/)
 const shared = prepare({ ...source, products: products.replace('OLD-MUG', 'MOON') })
 assert.ok(shared.left.some(entry => entry.what === 'stock of Moon jar' && /is on Old mug and Moon jar/.test(entry.why)))
 const spaced = prepare({ ...source, products: products.replaceAll('PLATTER', 'BIG PLATTER'), orders: orders.replaceAll('PLATTER', 'BIG PLATTER') })
 assert.ok(spaced.left.some(entry => entry.what === 'stock of BIG PLATTER' && /Stall refuses/.test(entry.why)) && !spaced.pier.items.includes('BIG PLATTER'))
 for (const [files, id] of [[shared, '01005'], [spaced, '01004']]) assert.ok(files.finish.some(entry => entry.order === id && /without its own SKU/.test(entry.why)), 'an order for goods that stay behind stays too')
 assert.deepEqual(chunk(Array(3).fill('n'.repeat(400_000)), 200).map(part => part.length), [2, 1], 'long notes start a new file before Stall refuses it')

 const pier = await pierInstallation({ stock: [] })
 t.after(() => pier.close())
 const image = solidPng(8, 8, [90, 120, 80]), edge = stripeEdge({ forward: pier.forward, livemode: true })
 const shop = await installation({ built: true, bindings: () => ({ ...pier.bindings, STRIPE_SECRET_KEY: 'test-network-edge', STRIPE_WEBHOOK_SECRET: randomUUID() }), outboundService: request => {
  const url = new URL(request.url)
  if (url.hostname === 'cloudflare-dns.com') return Response.json({ Status: 0, Answer: url.searchParams.get('type') === 'A' ? [{ type: 1, data: '151.101.0.238' }] : [] })
  if (url.hostname === 'images.squarespace-cdn.com') return new Response(image, { headers: { 'content-type': 'image/png' } })
  return edge.handle(request)
 } })
 t.after(() => shop.close())

 let batch = await pier.command('import.stage', { namespace: 'squarespace', sourceVersion: '1', exportedAt: '2026-11-21T14:00:00Z', filters: 'all', cutoffTimezone: 'America/New_York', mappingRevision: '1',
  files: Object.entries(ready.pier).map(([kind, text]) => ({ name: kind + '.csv', kind, csv: text })) })
 assert.deepEqual(batch.errors, [])
 for (const stage of ['mapped', 'reconciled', 'shadow', 'frozen']) batch = await pier.command('import.review', { batchId: batch.id, version: batch.version, stage, reason: 'Matches the shelf count' })
 await pier.command('import.commit', { batchId: batch.id, version: batch.version })

 const look = () => shop.api('/api/stall/imports/preview', { csv: ready.products })
 for (const url of (await look()).missingPhotos) await shop.api('/api/stall/media/copy', { url })
 const review = await look()
 assert.deepEqual([review.counts.mapped, review.counts.rejected, review.missingPhotos], [5, 0, undefined])
 let job
 do job = await shop.api('/api/stall/imports/apply', { csv: ready.products, fingerprint: review.fingerprint, reviewedAt: review.reviewedAt, excludedRows: [] }); while (job.state === 'applying')
 const listed = Object.fromEntries((await shop.api('/api/stall/state')).products.map(({ value }) => [value.name, value]))
 assert.deepEqual([listed['Everyday mug'].details.variants.map(({ sku, options }) => [sku, options.Glaze]), listed['Everyday mug'].details.media.length], [[['MUG-OAT', 'Oatmeal'], ['MUG-FERN', 'Fern']], 3])
 assert.deepEqual([listed.Platter.unitCents, listed.Platter.details.compareAtCents, listed['Everyday mug'].active, listed['Old mug'].active, listed['Wheel course']], [9600, 12000, true, false, undefined])
 for (const slug of ['everyday-mug', 'moon-jar']) assert.equal((await shop.request(`/shop/p/${slug}`, { as: '' })).headers.get('location'), `/shop/${slug}`)

 for (const rows of ready.customers) await shop.api('/api/stall/customers/import/apply', { rows, fingerprint: (await shop.api('/api/stall/customers/import/preview', { rows })).fingerprint, confirmed: true })
 for (const rows of [...ready.consent, ...ready.yesToConfirm]) await shop.api('/api/stall/customers/consent/import', { rows, confirmed: true })
 for (const rows of ready.history) assert.equal((await shop.api('/api/stall/customers/history/apply', { source: 'Squarespace', rows, confirmed: true, fingerprint: (await shop.api('/api/stall/customers/history/preview', { source: 'Squarespace', rows })).fingerprint })).imported, 3)
 ready.open[0].movedFrom.giftReceipt = true
 for (const entry of [...ready.open, ...ready.open]) assert.equal((await shop.command('order.manual', entry)).status, 'reserved', entry.movedFrom.recordId)
 const moved = (await shop.api('/api/stall/state')).orders, slip = async number => (await shop.request('/api/stall/packing-slip?orderId=' + moved.find(entry => entry.movedFrom.recordId === number).id)).text()
 assert.equal(moved.length, 2, 'each order is here once, however often the list is sent')
 assert.deepEqual((await Promise.all(['01004', '01005'].map(slip))).map(page => /Unit price/.test(page)), [false, true], 'a present leaves its prices off the slip')
 assert.equal(shop.messages.length, 0, 'nobody is told anything twice')
 const shelf = new Map((await shop.api('/api/stall/catalogue')).items.map(item => [item.sku, Number(item.available)]))
 assert.deepEqual(['MUG-OAT', 'MUG-FERN', 'PLATTER', 'MOON'].map(sku => shelf.get(sku)), [4, 3, 2, 1], 'what can be sold is what Squarespace calls Stock')

 // A late sale took the platter. The moved order closes with its whole payment, tax included, and the customer hears it once.
 const late = moved.find(entry => entry.movedFrom.recordId === '01004'), canceled = await shop.command('order.cancel', { orderId: late.id, revision: late.revision, reason: 'The last platter was sold twice.' }), [draft] = canceled.refunds
 assert.deepEqual([draft.amountCents, draft.taxAllocation.taxCents, canceled.status], [19110, 390, 'reserved'])
 const closed = await shop.command('refund.approve', { orderId: late.id, revision: canceled.revision, refundId: draft.id })
 assert.deepEqual([closed.customerNotices.map(({ kind, status }) => [kind, status]), closed.refunds[0].status, closed.refunds[0].source, shop.messages.length], [[['cancellation', 'submitted']], 'succeeded', 'staff', 1])
 assert.match(JSON.stringify(shop.messages[0]), /\$191\.10 was refunded on .*through Squarespace, where you paid.*sold twice.*Squarespace order: 01004/)
}
