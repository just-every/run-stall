import { Buffer } from 'node:buffer'
import { sha256, type SourceBundle } from '../../modules/import-kit/src/d1/index'
import { currencyCode } from '../market'
import { legacyHandle } from '../redirect-paths'
import { parseCSV, productPriceCents } from './csv'
import { plainDescription } from './description'
import { importError, stableId } from './validation'

// Shopify renamed its product columns; both spellings circulate and import back into Shopify.
const columns = {
 handle: ['handle', 'url handle'], title: ['title'], description: ['body (html)', 'description'], type: ['type'], tags: ['tags'],
 published: ['published', 'published on online store'], status: ['status'],
 option1: ['option1 name'], value1: ['option1 value'], option2: ['option2 name'], value2: ['option2 value'], option3: ['option3 name'], value3: ['option3 value'],
 sku: ['variant sku', 'sku'], price: ['variant price', 'price'], compareAt: ['variant compare at price', 'compare-at price'], cost: ['cost per item'],
 grams: ['variant grams', 'weight value (grams)'], tracker: ['variant inventory tracker', 'inventory tracker'], policy: ['variant inventory policy', 'continue selling when out of stock'],
 ships: ['variant requires shipping', 'requires shipping'], gift: ['gift card'],
 image: ['image src', 'product image url'], position: ['image position'], alt: ['image alt text'], variantImage: ['variant image', 'variant image url'],
 seoTitle: ['seo title'], seoDescription: ['seo description'],
} as const
type Column = keyof typeof columns
type Row = Record<Column, string> & { row: number }
export type ShopifyRecord = { id: string; row: number; value?: Record<string, unknown>; rejection?: string }
type Diagnostic = SourceBundle['diagnostics'][number]
export const maxShopifyBytes = 512 * 1024

const names = (header: string[]) => header.map(name => name.trim().toLowerCase())
/** The export as Shopify downloads it: product options and a handle. The six-column subset keeps its own importer. */
export function shopifyCatalogFile(csv: unknown): csv is string {
 if (typeof csv !== 'string') return false
 const header = names(csv.slice(csv.startsWith('\uFEFF') ? 1 : 0, 10000).split(/\r|\n/, 1)[0].replaceAll('"', '').split(','))
 return header.includes('option1 name') && columns.handle.some(name => header.includes(name)) && columns.price.some(name => header.includes(name))
}
/** The same source address always means the same stored file, so a copied photo is found again by the next preview. */
export function photoId(url: string) {
 const hash = sha256(url)
 return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-8${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`
}
const list = (items: string[]) => items.length > 12 ? `${items.slice(0, 12).join(', ')} and ${items.length - 12} more` : items.join(', ')
const yes = (value: string) => /^(true|yes|1)$/i.test(value)

/** Read a full Shopify product export into native catalog records. `photos` names the files this shop already holds. */
export function shopifyCatalog(csv: string, photos: Set<string>) {
 if (Buffer.byteLength(csv, 'utf8') > maxShopifyBytes || Buffer.from(csv).toString('utf8') !== csv) importError('CSV_SIZE', 'Use a UTF-8 Shopify product export of at most 512 KiB. Export the products in smaller groups and import each file in turn.')
 const [head, ...body] = parseCSV(csv, true, 'products', 5000), header = names(head.cells)
 const at = Object.fromEntries(Object.entries(columns).map(([key, aliases]) => [key, header.findIndex(name => (aliases as readonly string[]).includes(name))])) as Record<Column, number>
 const known = new Set(Object.values(at)), left = new Map<string, Set<string>>()
 const groups = new Map<string, Row[]>()
 for (const { cells, row } of body) {
  if (cells.every(cell => !cell)) continue
  if (cells.length !== header.length) importError('CSV_COLUMNS', `CSV row ${row} must have ${header.length} columns.`)
  const entry = { row } as Row
  for (const key of Object.keys(columns) as Column[]) entry[key] = at[key] < 0 ? '' : cells[at[key]].trim()
  if (!entry.handle) importError('CSV_HANDLE', `CSV row ${row} has no handle, so its product is unknown. Use the file as Shopify exported it.`)
  cells.forEach((cell, index) => { if (cell && !known.has(index)) left.set(head.cells[index], (left.get(head.cells[index]) ?? new Set()).add(entry.handle)) })
  groups.set(entry.handle, [...groups.get(entry.handle) ?? [], entry])
 }
 if (!groups.size) importError('CSV_EMPTY', 'Supply at least one product.')

 // A SKU on two products, or two handles that become one, has no right answer here.
 const clean = (sku: string) => sku.replace(/^'/, '')
 const sold = (row: Row) => !!(row.value1 || row.sku || row.price)
 const users = new Map<string, Set<string>>(), handles = new Map<string, string[]>()
 for (const [handle, rows] of groups) {
  handles.set(legacyHandle(handle), [...handles.get(legacyHandle(handle)) ?? [], handle])
  for (const row of rows) if (row.sku) users.set(clean(row.sku), (users.get(clean(row.sku)) ?? new Set()).add(handle))
 }
 const missing = new Set<string>(), noted: Record<'renamed' | 'oversell' | 'untracked' | 'compare' | 'shipping' | 'tags' | 'status', string[]> = { renamed: [], oversell: [], untracked: [], compare: [], shipping: [], tags: [], status: [] }
 let wanted = 0
 const records = [...groups].map(([source, rows]): ShopifyRecord => {
  const first = rows[0], handle = legacyHandle(source), row = first.row
  try {
   const variants = rows.filter(sold)
   if (yes(first.gift)) importError('SHOPIFY_GIFT_CARD', 'Gift cards do not move. Balances already sold stay in Shopify until they are spent or refunded.')
   if (!variants.length) importError('SHOPIFY_VARIANT', 'This product has no variant row.')
   if (handles.get(handle)!.length > 1) importError('CSV_HANDLE', `The handles ${handles.get(handle)!.join(' and ')} would share one address. Change one in the file.`)
   for (const variant of variants) {
    const sku = clean(variant.sku)
    if (!sku) importError('SHOPIFY_SKU', `CSV row ${variant.row} has no SKU${variant.value1 && variant.value1 !== 'Default Title' ? ` for ${[variant.value1, variant.value2, variant.value3].filter(Boolean).join(' / ')}` : ''}. Give it the SKU its stock is counted under.`)
    if (users.get(sku)!.size > 1) importError('SHOPIFY_SKU', `SKU ${sku} is on ${[...users.get(sku)!].join(' and ')}. Give each product its own SKU, in the file and in the stock count.`)
    try { stableId(sku) } catch { importError('SHOPIFY_SKU', `SKU "${sku}" may use only letters, digits, dot, underscore, colon and dash. Rename it here and in the stock count.`) }
   }
   const labels = [first.option1, first.option2, first.option3], values = (entry: Row) => [entry.value1, entry.value2, entry.value3]
   const simple = variants.length === 1 && (!labels[0] || (labels[0] === 'Title' && variants[0].value1 === 'Default Title'))
   const used = labels.flatMap((name, index) => name ? [{ name, index }] : [])
   const money = (entry: Row) => {
    let price: number
    try { price = productPriceCents(entry.price, 'Price') } catch { return importError('CSV_PRICE', `CSV row ${entry.row} is priced "${entry.price}". A listing needs a price above zero.`) }
    const compare = Number(entry.compareAt) > 0 ? productPriceCents(entry.compareAt, 'Compare-at price') : 0
    if (compare && compare <= price) noted.compare.push(clean(entry.sku))
    const grams = Math.round(Number(entry.grams))
    return { unitCents: price, ...(compare > price ? { compareAtCents: compare } : {}), ...(Number(entry.cost) > 0 ? { costCents: productPriceCents(entry.cost, 'Cost per item') } : {}), ...(grams >= 1 ? { weightGrams: grams } : {}) }
   }
   const images = rows.filter(entry => entry.image).sort((a, b) => Number(a.position) - Number(b.position))
   // A variant can show a photo that the gallery rows do not list.
   for (const variant of variants) if (variant.variantImage && !images.some(entry => entry.image === variant.variantImage)) images.push({ ...variant, image: variant.variantImage, alt: '' })
   const shown = images.filter((entry, index) => images.findIndex(other => other.image === entry.image) === index).slice(0, 20)
   wanted += shown.length
   for (const entry of shown) if (!photos.has(photoId(entry.image))) missing.add(entry.image)
   const media = shown.filter(entry => photos.has(photoId(entry.image))).map(entry => ({ id: photoId(entry.image), kind: 'image', alt: entry.alt.slice(0, 300) || first.title }))
   const tags = [...new Map(first.tags.split(',').map(tag => tag.trim()).filter(Boolean).map(tag => [tag.toLowerCase(), tag])).values()], kept = tags.filter(tag => tag.length <= 40).slice(0, 30)
   if (kept.length < tags.length) noted.tags.push(source)
   if (handle !== source) noted.renamed.push(`${source} → ${handle}`)
   if (variants.some(entry => /^(continue|true)$/i.test(entry.policy))) noted.oversell.push(source)
   if (variants.some(entry => at.tracker >= 0 && !entry.tracker)) noted.untracked.push(source)
   const unshipped = variants.some(entry => /^false$/i.test(entry.ships))
   if (unshipped) noted.shipping.push(source)
   const status = first.status.toLowerCase() || 'active'
   if (!['active', 'draft', 'archived'].includes(status)) noted.status.push(`${source} (${first.status})`)
   const base = money(variants[0])
   const id = simple ? clean(variants[0].sku) : handle
   const { unitCents, ...facts } = base
   return { id, row, value: {
    sku: id, name: first.title, description: plainDescription(first.description), unitCents, stockMode: 'pier',
    publication: status === 'archived' ? 'archived' : status === 'active' && !/^false$/i.test(first.published) && !unshipped ? 'published' : 'draft',
    details: {
     handle, ...(first.type ? { categories: [first.type] } : {}), ...(kept.length ? { tags: kept } : {}), ...(media.length ? { media } : {}),
     ...(first.seoTitle || first.seoDescription ? { seo: { ...(first.seoTitle ? { title: first.seoTitle } : {}), ...(first.seoDescription ? { description: first.seoDescription } : {}) } } : {}),
     ...(simple ? facts : {
      options: used.map(({ name, index }) => ({ name, values: [...new Set(variants.map(entry => values(entry)[index]))] })),
      variants: variants.map(entry => ({ sku: clean(entry.sku), options: Object.fromEntries(used.map(({ name, index }) => [name, values(entry)[index]])), ...money(entry),
       ...(entry.variantImage && media.some(item => item.id === photoId(entry.variantImage)) ? { mediaId: photoId(entry.variantImage) } : {}) })),
     }),
    },
   } }
  } catch (error) {
   return { id: `csv-row-${row}`, row, rejection: `${first.title || source}: ${error instanceof Error ? error.message : 'Invalid product.'}` }
  }
 })
 const say = (code: string, message: string): Diagnostic => ({ severity: 'warning', code, message })
 const diagnostics: Diagnostic[] = [
  ...(currencyCode === 'USD' ? [] : [say('SHOPIFY_CURRENCY', `This file does not say which currency its prices are in. They are taken as ${currencyCode}, the currency this shop sells in, and nothing is converted. Check that the Shopify shop sold in ${currencyCode}.`)]),
  say('SHOPIFY_STOCK', 'No quantity is read from this file. Stock lives in Pier: open it with Shopify’s Available count. When paid orders still to be sent also move, add the units in those orders: each reserves its own share, so what can be sold stays what Shopify calls Available.'),
  say('SHOPIFY_NOT_IN_EXPORT', 'Shopify leaves collection membership, product relations and other channels out of this file. Collections come in through a Kind,ID,Value catalog file.'),
  ...(missing.size ? [say('SHOPIFY_PHOTOS', `${missing.size} of ${wanted} photos are not in this shop yet. Copy them, then preview again: products applied now arrive without them.`)] : []),
  ...(noted.renamed.length ? [say('SHOPIFY_HANDLES', `Handles written the way Stall addresses need them. The old address still leads to the product: ${list(noted.renamed)}.`)] : []),
  ...(noted.oversell.length ? [say('SHOPIFY_OVERSELL', `Shopify keeps selling these when stock runs out; Stall stops at zero: ${list(noted.oversell)}.`)] : []),
  ...(noted.untracked.length ? [say('SHOPIFY_UNTRACKED', `Shopify does not count these; Pier needs a quantity before anyone can buy them: ${list(noted.untracked)}.`)] : []),
  ...(noted.compare.length ? [say('SHOPIFY_COMPARE_AT', `The compare-at price is not above the price, so it was left off: ${list(noted.compare)}.`)] : []),
  ...(noted.shipping.length ? [say('SHOPIFY_NOT_SHIPPED', `Marked as not needing shipping, so they arrive as drafts: ${list(noted.shipping)}.`)] : []),
  ...(noted.tags.length ? [say('SHOPIFY_TAGS', `Only the first 30 tags of at most 40 characters came across: ${list(noted.tags)}.`)] : []),
  ...(noted.status.length ? [say('SHOPIFY_STATUS', `A status other than active, draft or archived arrives as a draft: ${list(noted.status)}.`)] : []),
  ...(left.size ? [say('SHOPIFY_COLUMNS', `Kept only in the retained file: ${[...left].map(([name, products]) => `${name} (${products.size})`).join(', ')}.`)] : []),
 ]
 return { records, diagnostics, missingPhotos: [...missing] }
}
/** Every photo address in the file, so one query finds the copies the shop already has. */
export function shopifyPhotos(csv: string) {
 const [head, ...body] = parseCSV(csv, true, 'products', 5000), header = names(head.cells)
 const places = [...columns.image, ...columns.variantImage].map(name => header.indexOf(name)).filter(index => index >= 0)
 return [...new Set(body.flatMap(({ cells }) => places.map(index => (cells[index] ?? '').trim())).filter(Boolean))]
}
