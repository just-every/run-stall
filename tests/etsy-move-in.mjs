// A small invented Etsy shop goes from Etsy's own files to a published product with its own prices and counts.
// Both parts run inside tests/shopify-move-in.test.mjs.
import assert from 'node:assert/strict'
import { csv } from '../examples/shopify-move-in/company.mjs'
import { pieces, pieceColumns, prepare, readListings, sales } from '../examples/etsy-move-in/prepare.mjs'
import { rows } from '../examples/move-in/shared.mjs'
import { installation } from './api/harness.mjs'
import { solidPng } from './api/network.mjs'
import { pierInstallation } from './api/pier.mjs'

const head = ['TITLE', 'DESCRIPTION', 'PRICE', 'CURRENCY_CODE', 'QUANTITY', 'TAGS', 'MATERIALS', 'IMAGE1', 'IMAGE2', 'VARIATION 1 TYPE', 'VARIATION 1 NAME', 'VARIATION 1 VALUES', 'VARIATION 2 TYPE', 'VARIATION 2 NAME', 'VARIATION 2 VALUES', 'SKU']
const photo = n => `https://i.etsystatic.com/1/r/il/a/${n}/il_fullxfull.${n}_a.jpg`
const listing = (TITLE, more) => ({ TITLE, DESCRIPTION: 'Made by hand.\nShips in a box.', PRICE: '40.00', CURRENCY_CODE: 'USD', QUANTITY: '1', TAGS: 'silver_ring,gift_idea', ...more })
const shop = [
 listing('Fern band, Sterling Silver Ring, Gift for Her', { QUANTITY: '7', IMAGE1: photo(1), IMAGE2: photo(2), 'VARIATION 1 TYPE': 'Ring size', 'VARIATION 1 NAME': 'Ring size', 'VARIATION 1 VALUES': '6,7', SKU: 'RNG-FERN' }),
 listing('Moon &amp; star studs - Dainty Earrings', { IMAGE1: photo(3), SKU: 'EAR 1' }),
 listing('Leaf drops | Earrings', { IMAGE1: photo(4), SKU: 'EAR-2', DESCRIPTION: 'Questions? Message me on Etsy.' }),
 listing('Pebble studs | Earrings', { IMAGE1: photo(5), SKU: 'EAR-2' }),
 listing('RESERVED for a friend', { IMAGE1: photo(6) }),
 listing('Storm cuff | Bracelet', { IMAGE1: photo(7) }),
]
const file = csv(head, shop), listings = readListings(file)
const sheet = change => csv(pieceColumns, pieces(listings).map(row => change(Object.fromEntries(pieceColumns.map((name, n) => [name, row[n]])))))
const filled = sheet(row => ({ ...row, Price: row.Value === '7' ? '44.00' : row.Price || '40.00', 'On the shelf': { 6: '2', 7: '4' }[row.Value] ?? (/^Storm/.test(row.Name) ? '0' : row['On the shelf']), Move: /^RESERVED/.test(row['Etsy title']) ? 'no' : /^Storm/.test(row.Name) ? 'etsy' : /^Pebble/.test(row.Name) ? 'draft' : 'yes' }))

/** What Etsy leaves out is asked for, never guessed. */
export function etsyCountSheet() {
 const all = rows(sheet(row => row))
 assert.deepEqual(all.map(row => [row.Name, row.Value, row.SKU, row.Price, row['On the shelf']]), [
  ['Fern band', '6', 'FERN-BAND-6', '', ''], ['Fern band', '7', 'FERN-BAND-7', '', ''], ['Moon & star studs', '', 'EAR-1', '40.00', '1'],
  ['Leaf drops', '', 'LEAF-DROPS', '40.00', '1'], ['Pebble studs', '', 'PEBBLE-STUDS', '40.00', '1'], ['RESERVED for a friend', '', 'RESERVED-FOR-A-FRIEND', '40.00', '1'], ['Storm cuff', '', 'STORM-CUFF', '40.00', '1']])
 assert.throws(() => prepare(listings, sheet(row => row)), /"Fern band": fill in Price for 6, 7\. Etsy's file shows 40\.00.*\n.*"Fern band": count and fill in On the shelf for 6, 7/)
 assert.throws(() => prepare(listings, filled, 'Main', { currency: 'eur' }), /priced in USD and this shop sells in EUR/)
 const ready = prepare(listings, filled)
 assert.deepEqual([ready.left, ready.onlyOnEtsy, ready.mentions, ready.totals.units], [['RESERVED for a friend'], ['Storm cuff | Bracelet'], ['Leaf drops'], 9])
 assert.ok(ready.stock.some(({ sku }) => sku === 'STORM-CUFF') && !ready.products.includes('STORM-CUFF'), 'a piece kept on Etsy alone is counted in Pier and gets no product')
 assert.deepEqual(ready.corrections, [{ listing: 'Fern band, Sterling Silver Ring, Gift for Her', etsyShows: 7, shelfHolds: 6 }, { listing: 'Storm cuff | Bracelet', etsyShows: 1, shelfHolds: 0 }], 'two counts of one shelf that disagree are named')
 const sold = csv(['Sale Date', 'Order ID', 'Status', 'Date Shipped', 'Order Total', 'Ship Country'], [
  { 'Sale Date': '12/30/25', 'Order ID': '1', Status: 'Completed', 'Date Shipped': '12/31/2025', 'Order Total': '20.10' }, { 'Sale Date': '01/02/26', 'Order ID': '2', Status: 'Processing', 'Order Total': '30.00', 'Ship Country': 'Canada' }])
 assert.deepEqual(sales([sold, sold]), { orders: 2, years: { 2025: { orders: 1, orderTotalCents: 2010 }, 2026: { orders: 1, orderTotalCents: 3000 } }, unsent: [{ order: '2', sold: '2026-01-02', total: '30.00', country: 'Canada' }] })
}

/** Move in says what Etsy's file is, and takes the prepared one with the price of each size. */
export async function etsyShop(t) {
 const pier = await pierInstallation({ stock: [] })
 t.after(() => pier.close())
 const picture = solidPng(8, 8, [90, 120, 80]), asked = []
 const h = await installation({ bindings: pier.bindings, outboundService: async request => {
  const url = new URL(request.url)
  if (url.hostname === 'cloudflare-dns.com' && url.searchParams.get('name') === 'photos.example.com') return new Response('no answer')
  if (url.hostname === 'cloudflare-dns.com') return Response.json({ Status: 0, Answer: url.searchParams.get('type') === 'A' ? [{ type: 1, data: '151.101.1.224' }] : [] })
  if (url.hostname !== 'i.etsystatic.com') return pier.forward(request)
  asked.push(url.pathname.split('/').at(-1))
  return new Response(url.href === photo(1) ? new Uint8Array(900_000) : picture)
 } })
 t.after(() => h.close())
 const refused = await h.api('/api/stall/imports/preview', { csv: file }, { status: 409 })
 assert.equal(refused.error.code, 'CSV_ETSY')
 const { products, pier: stock } = prepare(listings, filled)
 let batch = await pier.command('import.stage', { namespace: 'etsy', sourceVersion: '1', exportedAt: '2026-01-02T14:00:00Z', filters: 'all', cutoffTimezone: 'America/Los_Angeles', mappingRevision: '1', files: Object.entries(stock).map(([kind, text]) => ({ name: kind + '.csv', kind, csv: text })) })
 assert.deepEqual(batch.errors, [])
 for (const stage of ['mapped', 'reconciled', 'shadow', 'frozen']) batch = await pier.command('import.review', { batchId: batch.id, version: batch.version, stage, reason: 'Matches the shelf' })
 await pier.command('import.commit', { batchId: batch.id, version: batch.version })
 const input = { csv: products }
 let review = await h.api('/api/stall/imports/preview', input)
 assert.deepEqual([review.plan.entries.filter(entry => entry.rejection), review.missingPhotos.length], [[], 5])
 for (const n of [1, 2, 4, 5]) assert.equal((await h.api('/api/stall/media/copy', { url: photo(n) })).copied, true)
 assert.deepEqual(asked.slice(0, 2), ['il_fullxfull.1_a.jpg', 'il_1588xN.1_a.jpg'], 'an original too large to keep is asked for once more in a smaller size')
 assert.equal((await h.api('/api/stall/media/copy', { url: 'https://photos.example.com/a.png' }, { status: 502 })).error.code, 'MEDIA_UNREACHABLE')
 review = await h.api('/api/stall/imports/preview', input)
 assert.deepEqual(review.missingPhotos, [photo(3)])
 let job
 do job = await h.api('/api/stall/imports/apply', { ...input, fingerprint: review.fingerprint, reviewedAt: review.reviewedAt }); while (job.state === 'applying')
 assert.equal(job.state, 'completed')
 const state = (await h.api('/api/stall/state')).products.map(({ value }) => value), named = name => state.find(value => value.name === name)
 assert.deepEqual(named('Fern band').details.variants.map(({ sku, options, unitCents }) => [sku, options, unitCents]), [['FERN-BAND-6', { 'Ring size': '6' }, 4000], ['FERN-BAND-7', { 'Ring size': '7' }, 4400]])
 assert.equal(named('Moon & star studs').description, 'Made by hand.\nShips in a box.')
 assert.equal(named('Leaf drops').active, false, 'a page that sends buyers to Etsy is not published')
 assert.equal(named('Pebble studs').active, false, 'a piece the owner marked waits for its field')
 assert.equal(named('Fern band').active, true)
 assert.equal(state.length, 4)
 const shelf = (await h.api('/api/stall/catalogue')).items
 assert.deepEqual(['FERN-BAND-6', 'FERN-BAND-7'].map(sku => Number(shelf.find(item => item.sku === sku)?.available)), [2, 4])
}
