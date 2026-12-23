// The invented shop in examples/shopify-move-in moves in and works its first days,
// on the built Worker with a real Pier. Only Stripe, mail, DNS and Shopify's photo
// host are stand-ins. MOVE_IN_TRACE=<file> writes what each step answered.
import assert from 'node:assert/strict'
import { randomUUID, createHmac } from 'node:crypto'
import { appendFile, writeFile } from 'node:fs/promises'
import test from 'node:test'
import surface from '../agent-surface.json' with { type: 'json' }
import { rows } from '../examples/move-in/shared.mjs'
import { company, csv } from '../examples/shopify-move-in/company.mjs'
import { prepare } from '../examples/shopify-move-in/prepare.mjs'
import { accessToken, autonomousPolicy, policyEnvelope, signJws } from '../src/modules/agent-door/conformance/crypto.mjs'
import { installation } from './api/harness.mjs'
import { etsyCountSheet, etsyShop } from './etsy-move-in.mjs'
import { solidPng, stripeEdge } from './api/network.mjs'
import { pierInstallation } from './api/pier.mjs'
import { squarespaceMove } from './squarespace-move-in.mjs'

const sum = values => values.reduce((total, value) => total + value, 0)
const trace = process.env.MOVE_IN_TRACE
const exportsOf = files => ({ customers: files['customers_export.csv'], orders: files['orders_export.csv'], inventory: files['inventory_export.csv'], products: files['products_export.csv'] })

test('An order the old shop still owes something on stays there, and opening stock starts from Available', { timeout: 180_000 }, async t => {
 const { files, settings } = company('2026-12-21', { fixed: true }), source = exportsOf(files), stay = settings.openReturn.order
 const plain = prepare(source, [stay]), all = rows(source.orders), [unpaid, cancelled, returned] = plain.history.flat().filter(order => order.status === 'shipped')
 const mend = { [unpaid.recordId]: { 'Financial Status': 'pending' }, [cancelled.recordId]: { 'Cancelled at': cancelled.createdAt }, [returned.recordId]: { 'Cancelled at': returned.createdAt, 'Financial Status': 'refunded', 'Refunded Amount': String(returned.totalCents / 100) } }
 const orders = csv(Object.keys(all[0]), all.map(row => row['Financial Status'] ? { ...row, ...mend[row.Name] } : row))
 const mended = prepare({ ...source, orders }, [stay.replace('#', '')]), stays = Object.fromEntries(mended.finish.map(({ order, paidCents, why }) => [order, [paidCents, why]]))
 assert.deepEqual(stays[unpaid.recordId], [0, 'is not paid'], 'sent is not the same as paid')
 assert.deepEqual(stays[cancelled.recordId], [cancelled.totalCents, 'is cancelled but not fully refunded. Refund it in Shopify.'])
 assert.equal(mended.history.flat().find(order => order.recordId === returned.recordId).status, 'cancelled')
 const { source: sold, ...parts } = mended.totals
 assert.equal(sold.paidCents, sum([parts.history, parts.open, parts.finishInShopify, parts.keptForTheBooks].map(part => part.paidCents)), 'the paid money still adds up')
 assert.ok(mended.finish.some(entry => entry.order === stay), 'the name works without its #')
 assert.throws(() => prepare(source, ['#18940']), /No order in the export is called 18940/)
 assert.deepEqual(plain.stock.map(row => row.afterOpenOrders >= 0 ? row.afterOpenOrders : 0), plain.stock.map(row => Math.max(0, row.shopifyAvailable)), 'what can be sold is what Shopify calls Available')
 assert.throws(() => prepare({ ...source, inventory: source.inventory.replace('Available (not editable)', 'Something else') }, [stay]), /no Available count/)
 assert.ok(plain.consent.flat().some(row => row.channel === 'sms' && row.status === 'unsubscribed'), 'a no to texts comes along')
 assert.ok(plain.consent.flat().every(row => row.status === 'unsubscribed'), 'nobody is subscribed by a file without proof')

 // A pickup has no address and a SKU with a space cannot be sold here. Both are said before anything moves.
 const { recordId: collected } = plain.open[0].movedFrom, spaced = plain.stock.find(row => !plain.open.some(order => order.lines.some(line => line.sku === row.sku))).sku
 const changed = csv(Object.keys(all[0]), all.map(row => row.Name === collected && row['Financial Status'] ? { ...row, 'Shipping Method': 'Workshop pickup', 'Shipping Address1': '', 'Shipping Country': '' } : row))
 const told = prepare({ ...source, orders: changed, inventory: source.inventory.replaceAll(spaced, spaced.replace('-', ' ')) }, [stay])
 assert.match(told.finish.find(entry => entry.order === collected).why, /no delivery address \(Workshop pickup\)/)
 assert.match(told.left.find(entry => entry.what === `stock of ${spaced.replace('-', ' ')}`).why, /holds a space/)

 // A gift card is money still owed. Only live cards count, and a missing file is unknown, never zero.
 assert.equal(plain.giftCards, null)
 assert.match(plain.left.find(entry => entry.what === 'gift cards').why, /What customers can still spend is unknown/)
 const card = { 'Last Characters': "'0042", Email: 'Buyer@example.com', 'Recipient Email': 'holder@example.com', 'Order Name': '#1700', 'Current Balance': '12.50', Currency: 'USD', 'Expired?': 'false', 'Deactivated At': '' }
 const owed = prepare({ ...source, giftCards: csv(Object.keys(card), [card, { ...card, 'Current Balance': '0.00' }, { ...card, 'Expired?': 'true' }, { ...card, 'Deactivated At': '2026-12-01 09:00:00 -0500' }, { ...card, Currency: 'CAD' }]) }, [stay])
 assert.deepEqual([owed.totals.giftCards, owed.giftCards], [{ cards: 1, leftCents: 1250 }, [{ last: '0042', leftCents: 1250, boughtBy: 'buyer@example.com', sentTo: 'holder@example.com', order: '#1700', expires: '' }]])
 assert.match(owed.left.find(entry => entry.what === 'gift cards').why, /12\.50 USD/)
 assert.equal(owed.left.find(entry => entry.what === 'gift cards in another currency').count, 1)

 // The same shop in Australia: its own dollars and New Zealand within reach. GST sits inside a price, so its amount is unknown, never zero.
 const abroad = exportsOf(company('2026-12-21', { fixed: true, country: 'AU' }).files), moved = prepare(abroad, [stay], 'Main', { currency: 'aud', shipsTo: ['AU', 'NZ'] })
 assert.deepEqual([moved.open.length, moved.finish.map(entry => entry.order)], [8, [stay]])
 const taxed = new Set(rows(abroad.orders).filter(row => Number(row.Taxes) > 0).map(row => row.Name))
 for (const order of [...moved.open.map(({ movedFrom, ...order }) => ({ ...movedFrom, totalCents: order.expectedTotalCents, lines: order.lines })), ...moved.history.flat()]) {
  assert.deepEqual([order.currency, order.taxCents], ['AUD', taxed.has(order.recordId) ? null : 0], order.recordId)
  assert.equal(sum(order.lines.map(line => line.quantity * line.unitCents)) - (order.discountCents ?? 0) + order.shippingCents, order.totalCents, order.recordId)
 }
 const refused = prepare(abroad, [stay])
 assert.deepEqual([refused.open.length, refused.history.length, new Set(refused.finish.map(entry => entry.why))], [0, 0, new Set(['is not in US dollars'])])
 assert.ok(refused.left.some(entry => entry.what === 'orders in AUD' && entry.count === 908))
 await squarespaceMove(t)
 etsyCountSheet()
})

test('A whole Shopify shop moves in, its unsent orders ship once and its old addresses still lead somewhere', { timeout: 240_000 }, async t => {
 const day = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10)
 const before = company(day), shopify = company(day, { fixed: true }), { settings, files } = shopify
 const ready = prepare(exportsOf(files), [settings.openReturn.order], 'Brisbane'), { totals } = ready
 if (trace) await writeFile(trace, '')
 const note = async (step, answer) => { if (trace) await appendFile(trace, JSON.stringify({ step, answer }) + '\n') }

 const pier = await pierInstallation({ stock: [] })
 t.after(() => pier.close())
 const photo = solidPng(8, 8, [90, 120, 80]), secret = randomUUID(), edge = stripeEdge({ forward: pier.forward, livemode: true })
 const { privateKey, publicKey } = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify'])
 const kid = 'shop', keys = { [kid]: await crypto.subtle.exportKey('jwk', publicKey) }, issuer = 'https://business.example.test', installationId = randomUUID(), business = randomUUID()
 const person = { email: 'owner@example.test', sub: randomUUID() }
 const shop = await installation({ built: true, bindings: origin => ({ ...pier.bindings, STRIPE_SECRET_KEY: 'test-network-edge', STRIPE_WEBHOOK_SECRET: secret,
  RER_OWNER_CLAIM_ISSUER: issuer, RER_OWNER_CLAIM_INSTALLATION_ID: installationId, RER_OWNER_CLAIM_PUBLIC_KEYS: JSON.stringify(keys),
  RER_BUSINESS_TRUST: JSON.stringify({ v: 1, issuer, audience: origin, subject: installationId, email: person.email, keys }) }),
 outboundService: async request => {
  const url = new URL(request.url)
  if (url.hostname === 'cloudflare-dns.com') return Response.json({ Status: 0, Answer: url.searchParams.get('type') === 'A' ? [{ type: 1, data: url.searchParams.get('name') === 'inside.example.test' ? '10.0.0.5' : '23.227.38.33' }] : [] })
  if (url.pathname === '/film.mp4') return new Response(Buffer.from('\0\0\0\x18ftypmp42\0\0\0\0'))
  if (url.hostname === 'cdn.shopify.com') { assert.equal(url.searchParams.get('width'), '1600'); return new Response(photo, { headers: { 'content-type': 'image/png' } }) }
  return edge.handle(request)
 } })
 t.after(() => shop.close())

 // The owner's agent gets the signed door and nothing else.
 const iat = Math.floor(Date.now() / 1000)
 await shop.api('/api/rer/business-settings', { settings: await signJws(privateKey, kid, 'rer-business-settings+jwt', { v: 1, iss: issuer, aud: shop.origin, sub: installationId, business, email: person.email, owner_id: person.sub,
  jti: randomUUID(), iat, exp: iat + 300, rev: 1, values: {}, logo: null, team: null }) }, { as: '' })
 const context = { signer: { privateKey, kid, issuer, installationId }, business, origin: shop.origin, person, surface, seq: 0, revision: 0, agentId: randomUUID(), consent: randomUUID(), now: () => Date.now() }
 await shop.api('/api/rer/agent-policy', { policy: (await policyEnvelope(context, autonomousPolicy())).policy }, { as: '' })
 async function tool(name, args = {}) {
  const definition = surface.tools.find(entry => entry.name === name), key = definition.readOnly ? {} : { idempotency_key: randomUUID() }
  const { result } = await shop.api('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: { ...args, ...key } } },
   { as: '', headers: { accept: 'application/json, text/event-stream', authorization: 'Bearer ' + await accessToken(context, { scope: definition.scope }) } })
  const answer = result.isError ? { refused: result._meta['com.runeditrun/error'].code, message: result.content[0].text } : result.structuredContent
  await note(name, answer)
  return answer
 }

 // Stock: the shelf count goes into Pier through its own reviewed import.
 let batch = await pier.command('import.stage', { namespace: 'shopify', sourceVersion: day, exportedAt: day + 'T14:00:00Z', filters: 'all', cutoffTimezone: settings.timeZone, mappingRevision: '1',
  files: Object.entries(ready.pier).map(([kind, text]) => ({ name: kind + '.csv', kind, csv: text })) })
 assert.deepEqual(batch.errors, [])
 for (const stage of ['mapped', 'reconciled', 'shadow', 'frozen']) batch = await pier.command('import.review', { batchId: batch.id, version: batch.version, stage, reason: 'Matches the shelf count' })
 await pier.command('import.commit', { batchId: batch.id, version: batch.version })

 // Products: look, mend the file, look again, apply.
 const look = text => shop.api('/api/stall/imports/preview', { csv: text })
 const rejected = preview => preview.plan.entries.filter(entry => entry.rejection)
 const first = await look(before.files['products_export.csv'])
 await note('first preview', { counts: first.counts, diagnostics: first.diagnostics })
 assert.deepEqual(rejected(first).map(entry => entry.source.location.row).length, 6)
 for (const reason of ['has no SKU', 'is on linen-throw and linen-candle', 'priced "0.00"', 'Gift cards do not move']) assert.ok(first.diagnostics.some(entry => entry.message.includes(reason)), reason)
 assert.deepEqual((await shop.api('/api/stall/state')).products, [], 'looking changes nothing')
 const second = await look(files['products_export.csv'])
 for (const url of ['http://cdn.shopify.com/a.png', 'https://127.0.0.1/a.png', 'https://[::1]/a.png', 'https://localhost/a.png', 'https://inside.example.test/a.png', 'https://user:pass@cdn.shopify.com/a.png'])
  assert.ok((await shop.request('/api/stall/media/copy', { method: 'POST', body: { url } })).status >= 400, url)
 assert.equal((await shop.api('/api/stall/media/copy', { url: 'https://cdn.shopify.com/film.mp4' }, { status: 409 })).error.code, 'MEDIA_TYPE')
 assert.equal((await shop.db.prepare('SELECT count(*) AS n FROM st_media').first()).n, 0, 'nothing refused is kept')
 const spare = shop.db.prepare("INSERT INTO st_media SELECT printf('00000000-0000-8000-8000-%012d',value),'image','image/png',1,'AA==','2026-01-01' FROM json_each(?)")
 await spare.bind(JSON.stringify(Array.from({ length: 2000 }, (_, i) => i))).run()
 assert.equal((await shop.api('/api/stall/media/copy', { url: second.missingPhotos[0] }, { status: 409 })).error.code, 'MEDIA_WAITING')
 await shop.db.prepare("DELETE FROM st_media WHERE id LIKE '00000000-%'").run()
 for (const url of second.missingPhotos) await shop.api('/api/stall/media/copy', { url })
 const review = await look(files['products_export.csv']), excludedRows = rejected(review).map(entry => entry.source.location.row)
 assert.deepEqual([review.missingPhotos, excludedRows.length], [undefined, 2], 'only the free sample and the gift card stay behind')
 const input = { csv: files['products_export.csv'], fingerprint: review.fingerprint, reviewedAt: review.reviewedAt, excludedRows }
 const front = async () => { const answer = await shop.request('/', { as: '' }); return [answer.status, answer.headers.get('location')] }
 assert.deepEqual(await front(), [200, null], 'nothing is for sale yet')
 let job
 do job = await shop.api('/api/stall/imports/apply', input); while (job.state === 'applying')
 assert.equal(job.state, 'completed')
 assert.deepEqual(await front(), [302, '/shop'], 'a customer who types the bare address finds the shop')
 await note('products', { job, diagnostics: review.diagnostics })

 // Every product, price, variant, photo and publication equals the source.
 const { products } = await shop.api('/api/stall/state'), kept = shopify.products.filter(product => !product.gift && product.variants[0].cents)
 assert.equal(products.length, 138)
 const wanted = product => product.untracked || product.status === 'draft' || !product.published ? 'draft' : product.status === 'archived' ? 'archived' : 'published'
 const plain = sku => sku.replace(/^'/, '')
 assert.ok(products.every(({ value }) => !/&\w+;/.test(value.description)) && products.some(({ value }) => value.description.includes('Felt feet, ¼ inch')), 'shoppers read signs, not their codes')
 for (const product of kept) {
  const found = products.find(({ value }) => value.name === product.title), { value } = found, simple = !Object.keys(product.variants[0].options).length
  assert.equal(value.archived ? 'archived' : value.active ? 'published' : 'draft', wanted(product), product.handle)
  assert.equal(value.details.media?.length ?? 0, product.images.length, product.handle)
  assert.deepEqual((simple ? [{ sku: value.sku, options: {}, unitCents: value.unitCents }] : value.details.variants).map(({ sku, options, unitCents }) => [sku, options, unitCents]),
   product.variants.map(({ sku, options, cents }) => [plain(sku), options, cents]), product.handle)
 }

 // Collections, rates by region, the welcome code and the saved redirects.
 const idOf = handle => products.find(({ value }) => value.details.handle === handle)?.id
 const collectionRows = settings.collections.map(({ handle, title, rule, products: chosen }) => ({ Kind: 'collection', ID: handle, Value: JSON.stringify({ handle, title, description: '', published: true,
  ...(rule ? { kind: 'rule', match: 'all', rules: [{ field: rule.type ? 'category' : 'tag', value: rule.type ?? rule.tag }] } : { kind: 'manual', skus: chosen.map(idOf) }) }) }))
 const groups = { csv: csv(['Kind', 'ID', 'Value'], collectionRows) }, groupReview = await shop.api('/api/stall/imports/preview', groups)
 await shop.api('/api/stall/imports/apply', { ...groups, fingerprint: groupReview.fingerprint, reviewedAt: groupReview.reviewedAt })
 const [northeast, rest, far] = settings.shipping, bands = rate => ({ type: 'price', tiers: [{ upToCents: rate.freeFromCents - 1, cents: rate.standardCents }, { upToCents: 99999999, cents: 0 }] })
 const zones = [
  { name: northeast.region, zipPrefixes: ['01', '02', '03', '04', '05', '06', '07', '08', '10', '11', '12', '13', '14', '15', '16', '17', '18', '190', '191', '192', '193', '194', '195', '196'] },
  { name: rest.region, zipPrefixes: ['197', '198', '199', '2', '3', '4', '5', '6', '7', '8', '90', '91', '92', '93', '94', '95', '960', '961', '97', '98', '990', '991', '992', '993', '994'] },
  { name: far.region, zipPrefixes: ['967', '968', '995', '996', '997', '998', '999'] },
 ]
 await shop.command('shipping.profile.save', { id: 'general', revision: 'unsaved', value: { name: 'General', pickup: false, delivery: false, zones, services: [
  { code: 'northeast', name: 'Standard', rate: bands(northeast), zones: [northeast.region] }, { code: 'rest', name: 'Standard', rate: bands(rest), zones: [rest.region] },
  { code: 'far', name: 'Standard', rate: { type: 'flat', cents: far.standardCents }, zones: [far.region] }] } })
 const redirects = { csv: files['redirects_export.csv'] }, moves = await shop.api('/api/stall/imports/redirects/preview', redirects)
 await note('redirects', moves)
 await shop.api('/api/stall/imports/redirects/apply', { ...redirects, fingerprint: moves.fingerprint, excludedRows: moves.rows.filter(row => row.status === 'error').map(row => row.row) })
 for (const product of kept.filter(product => wanted(product) === 'published')) {
  const answer = await shop.request('/products/' + encodeURIComponent(product.handle), { as: '' })
  assert.equal(answer.status, 301, product.handle)
  assert.equal(answer.headers.get('location'), '/shop/' + products.find(({ value }) => value.name === product.title).value.details.handle)
 }
 for (const [from, to] of [['/collections/tableware', '/shop?collection=tableware'], ['/collections/all', '/shop'], ['/products/beeswax-wrap', '/shop?collection=tableware'], ['/shop-all', '/shop'],
  [`/collections/gifts/products/${shopify.products[50].handle}`, `/shop/${shopify.products[50].handle}`]]) assert.equal((await shop.request(from, { as: '' })).headers.get('location'), to, from)

 // Customers, the people who said stop, and finished orders with their discounts.
 for (const rows of ready.customers) await shop.api('/api/stall/customers/import/apply', { rows, fingerprint: (await shop.api('/api/stall/customers/import/preview', { rows })).fingerprint, confirmed: true })
 for (const rows of ready.consent) await shop.api('/api/stall/customers/consent/import', { rows, confirmed: true })
 for (const rows of ready.history) await shop.api('/api/stall/customers/history/apply', { source: 'Shopify', rows, confirmed: true, fingerprint: (await shop.api('/api/stall/customers/history/preview', { source: 'Shopify', rows })).fingerprint })
 const history = (await shop.db.prepare('SELECT email,value_json FROM st_customer_order_history').all()).results.map(row => ({ email: row.email, ...JSON.parse(row.value_json) }))
 assert.deepEqual({ orders: history.length, paidCents: sum(history.filter(order => order.paid).map(order => order.totalCents)), refundedCents: sum(history.flatMap(order => order.refunds.map(refund => refund.amountCents))) }, totals.history)
 for (const order of shopify.orders.filter((order, n) => n % 25 === 0 && order.customer.email && !order.open)) assert.equal(Date.parse(history.find(row => row.source.recordId === order.name).createdAt), Math.floor(order.at / 1000) * 1000)
 assert.equal(totals.source.paidCents, sum([totals.history, totals.open, totals.finishInShopify, totals.keptForTheBooks].map(part => part.paidCents)), 'every paid cent is accounted for')
 const { customers } = await shop.api('/api/stall/customers')
 assert.equal(customers.length, totals.merged.mailboxes)
 const stopped = (await shop.db.prepare("SELECT count(*) AS n FROM st_customer_suppressions WHERE channel='email'").first()).n
 assert.equal(stopped, totals.merged.stopped)

 // The cutover: seven paid orders, each once, however often the list is sent.
 assert.deepEqual([ready.open.length, ready.finish.map(entry => entry.order)], [7, ['#1908', settings.openReturn.order]])
 const move = (order, options) => shop.command('order.manual', order, options)
 for (const order of ready.open) assert.equal((await move(order)).status, 'reserved', order.movedFrom.recordId)
 for (const order of ready.open) await move(order)
 const changed = await move({ ...ready.open[0], name: 'Someone else' }, { status: 409 }), asHistory = { recordId: '1904', email: ready.open[3].customerEmail, createdAt: day + 'T10:00:00Z', status: 'shipped', paid: true, lines: [{ sku: 'A', name: 'A', quantity: 1, unitCents: 100 }], totalCents: 100 }
 assert.equal(changed.error.code, 'ORDER_MOVED')
 assert.equal((await shop.api('/api/stall/customers/history/preview', { source: 'shopify', rows: [asHistory] }, { status: 409 })).error.code, 'HISTORY_OPEN_ORDER')
 const finished = ready.history[0][0]
 assert.equal((await move({ ...ready.open[0], movedFrom: { ...ready.open[0].movedFrom, recordId: finished.recordId } }, { status: 409 })).error.code, 'ORDER_IN_HISTORY')
 const { orders } = await shop.api('/api/stall/state')
 assert.deepEqual([orders.length, sum(orders.map(order => order.totalCents))], [totals.open.orders, totals.open.paidCents])
 assert.equal(shop.messages.length, 0, 'nobody is told anything twice')
 const shelf = async () => new Map((await shop.api('/api/stall/catalogue')).items.map(item => [item.sku, Number(item.available)]))
 const morning = await shelf()
 for (const row of ready.stock) if (morning.has(row.sku)) assert.equal(morning.get(row.sku), Math.max(0, row.shopifyAvailable), row.sku)

 // The first days: the agent finds an order by the number the customer has and sends what is owed, oldest first.
 const asked = await tool('stall.order.find', { customerEmail: ready.open.find(order => order.movedFrom.recordId === '#1904').customerEmail, reference: '1904' })
 assert.deepEqual([asked.orders.length, asked.orders[0].number], [1, '#1904'])
 const past = ready.history.flat().find(order => order.paid && !ready.open.some(entry => entry.customerEmail === order.email)), told = await tool('stall.order.find', { customerEmail: past.email, reference: past.recordId })
 assert.deepEqual([told.orders.length, told.earlierOrders[0].number, told.earlierOrders[0].totalCents], [0, past.recordId, past.totalCents], 'an order from before the move is not denied')
 const numbers = Object.fromEntries(orders.map(order => [order.id, order.movedFrom.recordId])), list = await tool('stall.work.list')
 const parcels = list.steps.filter(step => step.do === 'dispatch')
 assert.deepEqual(parcels.map(step => numbers[step.orderId]), ['#1901', '#1902', '#1903', '#1904', '#1905', '#1906', '#1907'])
 for (const { call } of parcels) assert.equal((await tool(call.tool, call.arguments)).status, 'shipped')
 assert.ok((await tool(parcels[0].call.tool, parcels[0].call.arguments)).refused, 'a parcel does not leave twice')
 const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC' }), [sales] = (await tool('stall.sales.reconcile', { from: today.format(Date.now() - 7 * 86_400_000), to: today.format(Date.now()) })).currencies
 assert.deepEqual([sales.paidOrders, sales.netRecordedCents, sales.discountsCents], [7, totals.open.paidCents, sum(ready.open.map(order => order.movedFrom.discountCents))])
 // The other shop was paid for these, so nobody waits for that money here.
 assert.deepEqual([sales.paidElsewhereOrders, sales.paidElsewhereNetCents], [7, totals.open.paidCents])
 const { paidElsewhere } = await shop.api('/api/stall/analytics/report?' + new URLSearchParams({ from: today.format(Date.now() - 7 * 86_400_000), to: today.format(Date.now()) }))
 assert.deepEqual(paidElsewhere, { orders: 7, netCollectedCents: totals.open.paidCents })

 // A return on a taxed order gives its tax back too. The money itself is refunded in Shopify.
 const taxed = (await shop.api('/api/stall/state')).orders.find(order => order.movedFrom?.recordId === '#1905')
 const refunded = await shop.command('refund.prepare', { orderId: taxed.id, revision: taxed.revision, kind: 'lines', lines: taxed.lines.map(({ sku, quantity }) => ({ sku, quantity })), reason: 'Returned' })
 assert.equal(refunded.refunds.at(-1).amountCents, taxed.totalCents - taxed.shippingCents)

 // New customers pay the region's rate, and stock keeps its count.
 await shop.api('/api/stall/promotions', { code: 'WELCOME10', startsAt: new Date(Date.now() - 60_000).toISOString(), endsAt: new Date(Date.now() + 300 * 86_400_000).toISOString(), minimumBasketCents: 0, maxUsesPerCustomer: 1, maxTotalUses: 5000, maxShippingDiscountCents: 500000,
  rule: { method: 'code', type: 'order', valueType: 'percentage', value: 1000 } })
 const item = (await shop.api('/api/stall/catalogue')).items.find(entry => Number(entry.available) > 9 && entry.unitCents < 5000)
 for (const [postalCode, shippingCents, promotionCode] of [['05401', northeast.standardCents, 'WELCOME10'], ['78702', rest.standardCents], ['99501', far.standardCents], ['96813', far.standardCents]]) {
  const quote = await shop.api('/api/stall/shipping/quote', { lines: [{ sku: item.sku, quantity: 1 }], postalCode }, { as: '' })
  assert.deepEqual(quote.services.map(service => service.cents), [shippingCents], postalCode)
  if (postalCode !== '05401') continue
  const discount = Math.round(item.unitCents / 10)
  const { orderId } = await shop.api('/api/stall/checkout', { customerEmail: 'new.person@example.test', lines: [{ sku: item.sku, quantity: 1 }], promotionCode, idempotencyKey: randomUUID(), shipping: { postalCode, service: quote.services[0].code, quote: quote.services[0].quote },
   expectedTotalCents: item.unitCents - discount + shippingCents }, { as: '' })
  const session = [...edge.sessions.values()].find(entry => entry.client_reference_id === orderId), paid = edge.pay(session.id, { postal_code: postalCode })
  const event = { id: 'evt_' + randomUUID().replaceAll('-', ''), object: 'event', type: 'checkout.session.completed', data: { object: paid } }, at = Math.floor(Date.now() / 1000)
  const signature = createHmac('sha256', secret).update(`${at}.${JSON.stringify(event)}`).digest('hex')
  assert.equal((await shop.request('/api/stall/webhook', { method: 'POST', as: '', body: event, headers: { 'stripe-signature': `t=${at},v1=${signature}` } })).status, 200)
  const order = (await shop.api('/api/stall/state')).orders.find(entry => entry.id === orderId)
  assert.equal(order.status, 'reserved')
 }
 const evening = await shelf()
 for (const [sku, available] of morning) assert.equal(evening.get(sku), available - (sku === item.sku ? 1 : 0), sku)

 // The parcel that was on its way back settles in Shopify and then joins the history.
 const settled = company(day, { fixed: true }), back = settled.orders.find(order => order.name === settings.openReturn.order), refund = back.lines[0].cents
 const [row] = prepare(exportsOf({ ...files, 'orders_export.csv': files['orders_export.csv'].split('\n').filter((line, n) => n === 0 || line.startsWith(back.name + ',')).join('\n') })).history[0]
 const late = { source: 'Shopify', rows: [{ ...row, status: 'partially_refunded', refunds: [{ recordId: 'return-1', status: 'succeeded', amountCents: refund }] }] }
 const settledReview = await shop.api('/api/stall/customers/history/preview', late)
 assert.deepEqual(await shop.api('/api/stall/customers/history/apply', { ...late, fingerprint: settledReview.fingerprint, confirmed: true }), { imported: 1, duplicates: 0 })
 t.diagnostic(JSON.stringify({ totals, redirects: moves.counts, sales: [sales.paidOrders, sales.netRecordedCents] }))
 await etsyShop(t)
})
