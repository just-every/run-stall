// A WooCommerce product export with variable products, read against a real Pier.
import assert from 'node:assert/strict'
import test from 'node:test'
import { installation } from './harness.mjs'
import { solidPng } from './network.mjs'
import { pierInstallation } from './pier.mjs'

const base = '/api/stall/imports', photos = 'https://old-shop.example.com/wp-content/uploads/'
const headers = ['ID', 'Type', 'SKU', 'Name', 'Published', 'Visibility in catalog', 'Description', 'Date sale price ends', 'Stock', 'Backorders allowed?', 'Weight (kg)', 'Sale price', 'Regular price', 'Categories', 'Tags', 'Images', 'Parent', 'Position', 'Purchase note',
 'Attribute 1 name', 'Attribute 1 value(s)', 'Attribute 1 visible', 'Attribute 1 global', 'Attribute 2 name', 'Attribute 2 value(s)', 'Attribute 2 visible', 'Attribute 2 global']
const csv = rows => [headers, ...rows.map(row => headers.map(name => row[name] ?? ''))].map(row => row.map(cell => /[",\n]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell).join(',')).join('\n')
const parent = (ID, SKU, Name, more) => ({ ID, Type: 'variable', SKU, Name, Published: '1', 'Visibility in catalog': 'visible', ...more })
const variation = (ID, Parent, SKU, options, more) => ({ ID, Type: 'variation', Parent, SKU, Name: 'Variation', Published: '1', 'Regular price': '40', Stock: '3', ...Object.fromEntries(Object.entries(options).flatMap(([name, value], n) => [[`Attribute ${n + 1} name`, name], [`Attribute ${n + 1} value(s)`, value]])), ...more })

const file = csv([
 parent('10', 'BAG', 'Rain &#8211; bag', { Description: '<p>Rolls shut.</p>\\n<p>Made here.</p>', 'Weight (kg)': '0.9', Categories: 'Bags, Bags > Panniers', Tags: 'rain, commute', Images: `${photos}bag.png`, 'Purchase note': 'Thank you',
  'Attribute 1 name': 'Colour', 'Attribute 1 value(s)': 'Moss, Red\\, limited', 'Attribute 2 name': 'Fabric', 'Attribute 2 value(s)': 'Canvas' }),
 variation('11', 'BAG', 'BAG-RED', { Colour: 'Red\\, limited' }, { Position: '2', 'Sale price': '32.50', 'Weight (kg)': '1.2', Images: `${photos}red.png` }),
 variation('12', 'BAG', 'BAG-MOSS', { Colour: 'Moss' }, { Position: '1', 'Sale price': '30', 'Date sale price ends': '2027-02-01' }),
 parent('20', '', 'Half a tube', { 'Attribute 1 name': 'Size' }), variation('21', 'id:20', 'TUBE-S', { Size: 'S' }), variation('22', 'id:20', '', { Size: 'M' }),
 parent('30', 'SAD', 'Any colour'), variation('31', 'SAD', 'SAD-1', { Colour: '' }),
 parent('40', 'NEW', 'Not in Pier'), variation('41', 'NEW', 'NEW-1', { Size: 'S' }),
 { ID: '50', Type: 'simple', SKU: 'CLIP', Name: 'Clip', Published: '1', 'Visibility in catalog': 'visible', 'Regular price': '4.50', 'Backorders allowed?': '1' },
 { ID: '51', Type: 'simple', SKU: 'OLD', Name: 'Old model', Published: '-1', 'Visibility in catalog': 'visible', 'Regular price': '9' },
 { ID: '52', Type: 'simple, virtual', SKU: 'GIFT', Name: 'Gift card', Published: '1', 'Regular price': '25' },
 variation('60', 'GONE', 'GONE-1', { Size: 'S' }),
])

test('A WooCommerce shop with sizes and colours moves in, and what cannot is named', { timeout: 120_000 }, async t => {
 const pier = await pierInstallation({ stock: ['BAG-RED', 'BAG-MOSS', 'CLIP'].map(sku => [sku, sku, '40', 5]) })
 t.after(() => pier.close())
 const photo = solidPng(8, 8, [90, 120, 80])
 const shop = await installation({ outboundService: async request => {
  const url = new URL(request.url)
  if (url.hostname === 'cloudflare-dns.com') return Response.json({ Status: 0, Answer: url.searchParams.get('type') === 'A' ? [{ type: 1, data: '23.227.38.33' }] : [] })
  if (url.hostname === 'old-shop.example.com') return new Response(photo, { headers: { 'content-type': 'image/png' } })
  return pier.forward(request)
 } })
 t.after(() => shop.close())
 // Pier is connected the way an owner does it, in Settings.
 await shop.command('connection.pier', { origin: pier.origin, key: pier.bindings.PIER_SESSION.replace('pier_channel=', '') })
 const first = await shop.api(`${base}/preview`, { csv: file })
 assert.deepEqual(first.missingPhotos, [`${photos}bag.png`, `${photos}red.png`])
 for (const url of first.missingPhotos) await shop.api('/api/stall/media/copy', { url })
 const review = await shop.api(`${base}/preview`, { csv: file }), says = code => review.diagnostics.find(entry => entry.code === code)?.message ?? ''
 const rejected = review.plan.entries.filter(entry => entry.rejection)
 assert.deepEqual(rejected.map(entry => entry.source.location.row), [5, 8, 14, 15])
 for (const [n, reason] of [/row 7 has no SKU for M/, /any Colour under one SKU/, /"simple, virtual" does not move/, /"GONE" is not in this file/].entries()) assert.match(rejected[n].rejection, reason)
 assert.match(says('PRODUCTS_NOT_IN_PIER'), /not-in-pier \(NEW-1\)/)
 assert.match(says('WOOCOMMERCE_DATED_SALE'), /BAG-MOSS/)
 assert.match(says('WOOCOMMERCE_BACKORDERS'), /Clip/)
 assert.match(says('WOOCOMMERCE_COLUMNS'), /Purchase note \(1\)/)

 const input = { csv: file, fingerprint: review.fingerprint, reviewedAt: review.reviewedAt, excludedRows: [5, 8, 14, 15] }
 assert.equal((await shop.api(`${base}/apply`, input)).state, 'completed')
 const { products } = await shop.api('/api/stall/state'), value = id => products.find(product => product.id === id)?.value
 const bag = value('rain-bag'), { details } = bag
 assert.deepEqual([bag.name, bag.description, bag.active, details.categories, details.tags], ['Rain – bag', 'Rolls shut.\n\nMade here.', true, ['Bags', 'Panniers'], ['rain', 'commute']])
 assert.deepEqual(details.variants.map(({ sku, options, unitCents, compareAtCents, weightGrams }) => [sku, options.Colour, unitCents, compareAtCents, weightGrams]),
  [['BAG-MOSS', 'Moss', 4000, undefined, 900], ['BAG-RED', 'Red, limited', 3250, 4000, 1200]], 'a sale with an end date is not a price for ever')
 assert.deepEqual(details.attributes, [{ name: 'Fabric', value: 'Canvas' }])
 assert.ok(details.variants[1].mediaId && details.media.length === 2)
 assert.deepEqual([value('CLIP').active, value('OLD').active, value('not-in-pier').active], [true, false, false])

 await shop.command('collection.save', { handle: 'panniers', title: 'Panniers', description: '', kind: 'rule', match: 'all', rules: [{ field: 'category', value: 'Panniers' }], published: true })
 for (const [from, to] of [['/product/rain-bag/', '/shop/rain-bag'], ['/product-category/bags/panniers/', '/shop?collection=panniers']]) {
  const answer = await shop.request(from, { as: '' })
  assert.deepEqual([answer.status, answer.headers.get('location')], [301, to], from)
 }
 assert.notEqual((await shop.request('/product/old-model/', { as: '' })).status, 301, 'a draft has no public address')
})
