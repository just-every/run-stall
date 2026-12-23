// Turn an Etsy seller's own downloads into the files Stall's and Pier's reviewed imports take.
// It reads and writes local files only and sends nothing anywhere. The shop's currency comes
// from `market` in src/branding.json.
//   node examples/etsy-move-in/prepare.mjs <Etsy folder> <output folder> [Pier warehouse]
// The first run writes pieces.csv, one row for each thing that is counted. Etsy's file cannot say
// what each size costs or how many of each there are, so a person fills those cells. Run it again
// and it writes products.csv, pier-*.csv and report.json.
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { lines, pierFiles, rows, sum, usableSku } from '../move-in/shared.mjs'

const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const plain = text => text.replace(/&(#\d+|amp|lt|gt|quot|apos);/g, (_, code) => code[0] === '#' ? String.fromCodePoint(Number(code.slice(1))) : entities[code])
const html = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replace(/\r?\n/g, '<br>')
const list = text => text.split(',').map(entry => entry.trim()).filter(Boolean)
const code = text => plain(text).normalize('NFKD').replace(/[^A-Za-z0-9.]+/g, '-').replace(/^[-.]+|[-.]+$/g, '').toUpperCase()
const money = text => /^\d+(\.\d{1,2})?$/.test(text) ? Number(text) : NaN
/** Etsy titles are search phrases of up to 140 characters. The words before the first break are the name. */
const shortName = title => { const first = title.split(/\s[-–—|]\s|,|\|/)[0].trim(); return first.length < 3 ? title : first }

export const pieceColumns = ['Etsy photo', 'Etsy title', 'Name', 'Option', 'Value', 'Option 2', 'Value 2', 'SKU', 'Price', 'On the shelf', 'Cost', 'Move', 'Check']

export function readListings(text) {
 const listings = rows(text)
 for (const name of ['TITLE', 'PRICE', 'CURRENCY_CODE', 'QUANTITY', 'SKU']) if (!listings.length || !(name in listings[0])) throw new Error(`This is not Etsy's file of listings: it has no ${name} column.`)
 return listings.map((row, index) => {
  const options = [1, 2, 3].flatMap(n => list(row[`VARIATION ${n} VALUES`] ?? '').length ? [{ name: plain(row[`VARIATION ${n} NAME`] || row[`VARIATION ${n} TYPE`]), values: [...new Set(list(row[`VARIATION ${n} VALUES`]).map(plain))] }] : [])
  if (options.length > 2) throw new Error(`"${plain(row.TITLE)}" has three kinds of choice. This script reads two. Prepare that listing by hand.`)
  return { row: index + 2, title: plain(row.TITLE), description: plain(row.DESCRIPTION ?? ''), price: row.PRICE, currency: row.CURRENCY_CODE, quantity: row.QUANTITY, skus: list(row.SKU), options,
   tags: list(row.TAGS ?? '').map(tag => plain(tag).replaceAll('_', ' ')), photos: Array.from({ length: 20 }, (_, n) => row[`IMAGE${n + 1}`]).filter(Boolean) }
 })
}
const choices = ({ options: [first, second] }) => !first ? [[]] : first.values.flatMap(a => second ? second.values.map(b => [a, b]) : [[a]])
/** Etsy's file has no listing number. The first photo's address belongs to one listing; the title is the fallback. */
const keyOf = listing => `${listing.photos[0] ?? ''}\n${listing.title}`

/** One row for each thing to count, with what Etsy does not say left empty for a person. */
export function pieces(listings) {
 const uses = new Map(), taken = new Set()
 for (const listing of listings) for (const sku of new Set(listing.skus)) uses.set(sku, (uses.get(sku) ?? 0) + 1)
 return listings.flatMap(listing => {
  const all = choices(listing), several = all.length > 1, own = listing.skus.length === all.length && new Set(listing.skus).size === all.length
  return all.map((values, index) => {
   const check = [], given = own ? listing.skus[index] : '', name = shortName(listing.title)
   let sku = code(given)
   if (!given) check.push(listing.skus.length ? `Etsy lists ${listing.skus.length} SKU for ${all.length} choices` : 'no SKU on Etsy')
   else if (uses.get(given) > 1) { check.push(`SKU ${given} is on ${uses.get(given)} listings`); sku = '' }
   else if (sku !== given) check.push(`Etsy's SKU was "${given}"`)
   if (!sku) sku = [code(name).slice(0, 50), ...values.map(code)].join('-').slice(0, 90)
   for (let base = sku, n = 2; taken.has(sku); n++) sku = `${base}-${n}`
   taken.add(sku)
   if (/\breserved\b/i.test(listing.title)) check.push('reserved for one buyer: write no under Move to leave it on Etsy')
   if (/\b(pdf|printable|digital|download)\b/i.test(listing.title)) check.push('looks like a download, which has no shelf: write no under Move')
   else if (!several && listing.quantity === '1' && !/\breserved\b/i.test(listing.title)) check.push('only one: write etsy under Move to keep it for sale on Etsy alone')
   if (several) check.push(`Etsy shows one price (${listing.price}) and one count (${listing.quantity}) for all ${all.length} choices`)
   return [listing.photos[0] ?? '', listing.title, name, listing.options[0]?.name, values[0], listing.options[1]?.name, values[1], sku, several ? '' : listing.price, several ? '' : listing.quantity, '', 'yes', check.join('. ')]
  })
 })
}

/** `market` is the shop's own. A shop that names none sells in US dollars. */
export function prepare(listings, sheet, warehouse = 'Main', { currency = 'usd' } = {}) {
 const wrong = [], left = [], onlyOnEtsy = [], money2 = value => value.toFixed(2), byKey = new Map(), skus = new Map(), handles = new Map()
 for (const row of rows(sheet)) { const key = `${row['Etsy photo']}\n${row['Etsy title']}`; byKey.set(key, [...byKey.get(key) ?? [], row]) }
 const known = new Set(listings.map(keyOf))
 for (const [key, [row]] of byKey) if (!known.has(key)) wrong.push(`"${row['Etsy title']}" is in pieces.csv but not in this Etsy file. Remove its rows or download the listings again.`)
 const products = [], stock = [], mentions = []
 for (const listing of listings) {
  const own = byKey.get(keyOf(listing)), where = `"${shortName(listing.title)}"`
  if (!own) { wrong.push(`${where} is on Etsy but not in pieces.csv. Rename pieces.csv and run again to get its rows.`); continue }
  // Everything counted goes to Pier, so the shelf is whole there. What stays for sale on Etsy alone gets no product here.
  const counted = own.filter(row => !/^no$/i.test(row.Move)), moving = counted.filter(row => !/^etsy$/i.test(row.Move))
  if (!counted.length) { left.push(listing.title); continue }
  if (!moving.length) onlyOnEtsy.push(listing.title)
  if (listing.currency.toLowerCase() !== currency) { wrong.push(`${where} is priced in ${listing.currency} and this shop sells in ${currency.toUpperCase()}. Nothing is converted.`); continue }
  const name = counted[0].Name, handle = code(name).toLowerCase().replace(/[.-]+/g, '-').slice(0, 80)
  if (moving.length && handles.has(handle)) wrong.push(`${where} and "${handles.get(handle)}" have the same name. Give each its own in the Name column.`)
  if (moving.length) handles.set(handle, name)
  for (const row of counted) {
   const label = [where, row.Value, row['Value 2']].filter(Boolean).join(' ')
   if (!usableSku.test(row.SKU) || row.SKU.length > 100) wrong.push(`${label}: the SKU "${row.SKU}" may use only letters, digits, dot, underscore, colon and dash.`)
   if (skus.has(row.SKU)) wrong.push(`${label}: the SKU ${row.SKU} is also on ${skus.get(row.SKU)}.`)
   skus.set(row.SKU, label)
   if (row.Cost && Number.isNaN(money(row.Cost))) wrong.push(`${label}: Cost must be an amount such as 7.35, or empty.`)
   stock.push({ sku: row.SKU, name: [name, row.Value, row['Value 2']].filter(Boolean).join(' · '), quantity: Number(row['On the shelf']), cost: row.Cost, listing: listing.title })
  }
  const lacking = (test, among = moving) => among.filter(test).map(row => [row.Value, row['Value 2']].filter(Boolean).join(' ') || 'its row').join(', ')
  const unpriced = lacking(row => !(money(row.Price) > 0)), uncounted = lacking(row => !/^\d+$/.test(row['On the shelf']), counted)
  if (unpriced) wrong.push(`${where}: fill in Price for ${unpriced}. Etsy's file shows ${listing.price} for the whole listing.`)
  if (uncounted) wrong.push(`${where}: count and fill in On the shelf for ${uncounted}. Etsy's file shows ${listing.quantity} for the whole listing.`)
  if (!moving.length) continue
  if (/etsy/i.test(listing.description)) mentions.push(name)
  if (listing.description.length > 4000) wrong.push(`${where}: its description has ${listing.description.length} characters and Stall keeps 4,000. Shorten it in the Etsy file you use here.`)
  // A page that says "message me on Etsy" waits as a draft until someone has rewritten it. So does one the owner marks.
  products.push({ listing, handle, name, moving, status: /etsy/i.test(listing.description) || moving.some(row => /^draft$/i.test(row.Move)) ? 'draft' : 'active' })
 }
 if (wrong.length) throw Object.assign(new Error(`Not ready yet:\n- ${wrong.join('\n- ')}`), { wrong })
 // The same column names Shopify's product file has, which Stall's Move in reads with options, prices and photos.
 const head = ['Handle', 'Title', 'Body (HTML)', 'Tags', 'Published', 'Status', 'Option1 Name', 'Option1 Value', 'Option2 Name', 'Option2 Value', 'Variant SKU', 'Variant Price', 'Cost per item', 'Image Src', 'Image Position', 'Image Alt Text']
 const body = products.flatMap(({ listing, handle, name, moving, status }) => Array.from({ length: Math.max(moving.length, listing.photos.length) }, (_, n) => {
  const row = moving[n], photo = listing.photos[n], first = n === 0
  return [handle, first ? name : '', first ? html(listing.description) : '', first ? listing.tags.join(', ') : '', first ? 'TRUE' : '', first ? status : '',
   first ? row.Option : '', row?.Value, first ? row['Option 2'] : '', row?.['Value 2'], row?.SKU, row ? money2(money(row.Price)) : '', row?.Cost, photo, photo ? n + 1 : '', photo ? name : '']
 }))
 // Pier keeps costs in US dollars.
 const pier = pierFiles(stock.map(({ sku, name, quantity, cost }) => ({ sku, name, opening: quantity, cost: currency === 'usd' ? cost : '' })), warehouse)
 // What Etsy still offers and what the shelf holds are two counts of the same goods until someone corrects one of them.
 const shelf = new Map(), corrections = []
 for (const row of stock) shelf.set(row.listing, (shelf.get(row.listing) ?? 0) + row.quantity)
 for (const { title, quantity } of listings) if (shelf.has(title) && shelf.get(title) !== Number(quantity)) corrections.push({ listing: title, etsyShows: Number(quantity), shelfHolds: shelf.get(title) })
 return { products: lines(head, body), pier, stock, left, onlyOnEtsy, mentions, corrections, totals: { listingsOnEtsy: listings.length, products: products.length, things: stock.length, units: sum(stock, row => row.quantity), photos: sum(products, ({ listing }) => listing.photos.length) } }
}

/** What the sold-order files hold, and which orders Etsy still has to send. Nothing in them says how to write to a buyer. */
export function sales(texts) {
 const years = {}, unsent = [], seen = new Set()
 for (const row of texts.flatMap(rows)) {
  if (seen.has(row['Order ID'])) continue
  seen.add(row['Order ID'])
  const [month, day, short] = row['Sale Date'].split('/'), year = short.length === 2 ? `20${short}` : short
  const total = years[year] ??= { orders: 0, orderTotalCents: 0 }
  total.orders++; total.orderTotalCents += Math.round(Number(row['Order Total']) * 100)
  if (!row['Date Shipped'] && !/cancel|refund/i.test(row.Status)) unsent.push({ order: row['Order ID'], sold: `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`, total: row['Order Total'], country: row['Ship Country'] })
 }
 return { orders: seen.size, years, unsent }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
 const [from, to, warehouse] = process.argv.slice(2)
 if (!from || !to) { console.error('Usage: node examples/etsy-move-in/prepare.mjs <Etsy folder> <output folder> [Pier warehouse]'); process.exit(1) }
 const { market } = JSON.parse(await readFile(new URL('../../src/branding.json', import.meta.url), 'utf8')), names = await readdir(from)
 const file = names.find(name => /^EtsyListingsDownload.*\.csv$/i.test(name))
 if (!file) { console.error(`There is no EtsyListingsDownload.csv in ${from}. On Etsy: Shop Manager, Settings, Options, Download Data.`); process.exit(1) }
 const listings = readListings(await readFile(join(from, file), 'utf8')), sheet = join(to, 'pieces.csv')
 await mkdir(to, { recursive: true })
 const filled = await readFile(sheet, 'utf8').catch(error => { if (error.code !== 'ENOENT') throw error })
 if (filled === undefined) {
  const all = pieces(listings)
  await writeFile(sheet, lines(pieceColumns, all))
  console.log(`${listings.length} listings are ${all.length} things to count. Fill in Price and On the shelf where they are empty in ${sheet}, look at every row with a Check, write etsy under Move for a piece that is counted and stays for sale on Etsy alone, no for what has no shelf here, then run this again.`)
 } else {
  let ready
  try { ready = prepare(listings, filled, warehouse, market) } catch (error) { if (!error.wrong) throw error; console.error(error.message); process.exit(1) }
  const sold = sales(await Promise.all(names.filter(name => /^EtsySoldOrders\d.*\.csv$/i.test(name)).map(name => readFile(join(from, name), 'utf8'))))
  await writeFile(join(to, 'products.csv'), ready.products)
  for (const [kind, text] of Object.entries(ready.pier)) await writeFile(join(to, `pier-${kind}.csv`), text)
  await writeFile(join(to, 'report.json'), JSON.stringify({ totals: ready.totals, notMoved: ready.left, onlyOnEtsy: ready.onlyOnEtsy, textNamesEtsy: ready.mentions, correctOnEtsy: ready.corrections, pastSales: sold }, null, 1) + '\n')
  console.log(JSON.stringify({ ...ready.totals, staysOnEtsy: ready.left.length, onlyOnEtsy: ready.onlyOnEtsy.length, textNamesEtsy: ready.mentions.length, correctOnEtsy: ready.corrections.length, pastOrdersInTheFiles: sold.orders, etsyStillSends: sold.unsent.length }, null, 1))
 }
}
