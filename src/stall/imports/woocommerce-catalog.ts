import { Buffer } from 'node:buffer'
import type { SourceBundle } from '../../modules/import-kit/src/d1/index'
import { currencyCode } from '../market'
import { legacyHandle } from '../redirect-paths'
import { parseCSV, productPriceCents } from './csv'
import { plainDescription } from './description'
import { photoId } from './shopify'
import { importError, stableId } from './validation'
import { sourceText, wooCommerceProductFile } from './woocommerce'

type Row = { row: number; at: (column: string) => string; attributes: { name: string; value: string }[] }
type Record_ = { id: string; row: number; value?: Record<string, unknown>; rejection?: string }
type Diagnostic = SourceBundle['diagnostics'][number]
export const maxWooCommerceBytes = 512 * 1024

const used = new Set(['ID', 'Type', 'SKU', 'Name', 'Published', 'Visibility in catalog', 'Short description', 'Description', 'Date sale price starts', 'Date sale price ends', 'Stock', 'Backorders allowed?', 'Sale price', 'Regular price', 'Categories', 'Tags', 'Images', 'Parent', 'Position', 'Cost of goods'])
const weights: Record<string, number> = { kg: 1000, g: 1, lbs: 453.59237, oz: 28.349523125 }
const list = (items: string[]) => items.length > 12 ? `${items.slice(0, 12).join(', ')} and ${items.length - 12} more` : items.join(', ')
/** WooCommerce joins several values with a comma and escapes a comma inside one of them. */
const several = (value: string) => value.split(/(?<!\\),/).map(item => item.replaceAll('\\,', ',').trim()).filter(Boolean)
const distinct = (items: string[]) => [...new Map(items.map(item => [item.toLowerCase(), item])).values()]

/** A product export that holds variable products: its variations live on rows of their own. */
export function wooCommerceCatalogFile(csv: unknown): csv is string {
 return typeof csv === 'string' && csv.length <= maxWooCommerceBytes && wooCommerceProductFile(csv, maxWooCommerceBytes) &&
  /(?:^|[\r\n])"?[1-9]\d*"?,"?(?:variable|variation)\b/.test(csv)
}

function read(csv: string) {
 if (Buffer.byteLength(csv, 'utf8') > maxWooCommerceBytes || Buffer.from(csv).toString('utf8') !== csv) importError('CSV_SIZE', 'Use a UTF-8 WooCommerce product export of at most 512 KiB. Export one product category at a time and import each file in turn.')
 const [head, ...body] = parseCSV(csv, true, 'products', 5000), header = head.cells.map(name => name.trim())
 for (const name of ['ID', 'Type', 'SKU', 'Name', 'Regular price', 'Parent']) if (!header.includes(name)) importError('CSV_HEADERS', `The WooCommerce product export is missing the column ${name}. Export all columns.`)
 const attributes = header.flatMap((name, index) => /^Attribute \d+ name$/.test(name) ? [[index, header.indexOf(name.replace(/ name$/, ' value(s)'))]] : [])
 const rows = body.map(({ cells, row }): Row => {
  if (cells.length !== header.length) importError('CSV_COLUMNS', `CSV row ${row} must have ${header.length} columns.`)
  const at = (column: string) => sourceText(cells[header.indexOf(column)] ?? '')
  return { row, at, attributes: attributes.flatMap(([name, value]) => cells[name]?.trim() ? [{ name: sourceText(cells[name]), value: sourceText(cells[value] ?? '') }] : []) }
 })
 return { header, body, rows }
}

/** Read a WooCommerce product export into native catalog records. `photos` names the files this shop already holds. */
export function wooCommerceCatalog(csv: string, photos: Set<string>) {
 const { header, body, rows } = read(csv)
 const parents = rows.filter(row => row.at('Type') !== 'variation'), children = new Map<string, Row[]>()
 for (const row of rows) if (row.at('Type') === 'variation') children.set(row.at('Parent'), [...children.get(row.at('Parent')) ?? [], row])
 const variationsOf = (parent: Row) => [...(parent.at('SKU') ? children.get(parent.at('SKU')) ?? [] : []), ...children.get(`id:${parent.at('ID')}`) ?? []].sort((a, b) => Number(a.at('Position')) - Number(b.at('Position')))
 const name = (row: Row) => plainDescription(row.at('Name')), handleOf = (row: Row) => legacyHandle(name(row))
 const handles = new Map<string, string[]>(), users = new Map<string, string[]>()
 for (const parent of parents) {
  handles.set(handleOf(parent), [...handles.get(handleOf(parent)) ?? [], name(parent)])
  for (const row of parent.at('Type') === 'variable' ? variationsOf(parent) : [parent]) if (row.at('SKU')) users.set(row.at('SKU').toLowerCase(), [...users.get(row.at('SKU').toLowerCase()) ?? [], name(parent)])
 }
 const weightColumn = header.find(column => /^Weight \(/.test(column)) ?? '', weightUnit = weights[/\((\w+)\)/.exec(weightColumn)?.[1] ?? '']
 const missing = new Set<string>(), noted: Record<'oversell' | 'untracked' | 'shared' | 'sale' | 'hidden' | 'off' | 'tags', string[]> = { oversell: [], untracked: [], shared: [], sale: [], hidden: [], off: [], tags: [] }
 let wanted = 0

 function record(parent: Row): Record_ {
  const row = parent.row, title = name(parent), type = parent.at('Type'), variable = type === 'variable', handle = handleOf(parent)
  try {
   if (!variable && type !== 'simple') importError('WOOCOMMERCE_TYPE', `WooCommerce type "${type}" does not move. Only goods that are posted do: simple products and variable products.`)
   if (handles.get(handle)!.length > 1) importError('CSV_HANDLE', 'Two products have this name and would share one address. Rename one in WooCommerce.')
   const all = variable ? variationsOf(parent) : [parent], variants = variable ? all.filter(entry => entry.at('Published') === '1' || parent.at('Published') !== '1') : all
   if (variants.length < all.length) noted.off.push(`${title} (${all.length - variants.length})`)
   if (!variants.length) importError('WOOCOMMERCE_VARIATION', 'This variable product has no variation in the file. Export variable products and product variations together.')
   const options = variable ? variants[0].attributes.map(attribute => attribute.name) : []
   const chosen = (entry: Row, option: string) => entry.attributes.find(attribute => attribute.name === option)?.value.replaceAll('\\,', ',') ?? ''
   for (const entry of variants) {
    const label = options.map(option => chosen(entry, option)).filter(Boolean).join(' / '), sku = entry.at('SKU')
    const open = options.find(option => !chosen(entry, option))
    if (open) importError('WOOCOMMERCE_ANY', `CSV row ${entry.row}${label ? ` (${label})` : ''} is sold in any ${open} under one SKU. Give each ${open} its own variation and SKU, so its stock can be counted.`)
    if (!sku) importError('WOOCOMMERCE_SKU', `CSV row ${entry.row} has no SKU${label ? ` for ${label}` : ''}. Give it the SKU its stock is counted under.`)
    if (users.get(sku.toLowerCase())!.length > 1) importError('WOOCOMMERCE_SKU', `SKU ${sku} is used ${users.get(sku.toLowerCase())!.length} times. Give each its own SKU, here and in the stock count.`)
    try { stableId(sku) } catch { importError('WOOCOMMERCE_SKU', `SKU "${sku}" may use only letters, digits, dot, underscore, colon and dash. Rename it here and in the stock count.`) }
   }
   const facts = (entry: Row) => {
    const regular = productPriceCents(entry.at('Regular price'), `CSV row ${entry.row}: Regular price`), dated = !!(entry.at('Date sale price starts') || entry.at('Date sale price ends'))
    const sale = entry.at('Sale price') ? productPriceCents(entry.at('Sale price'), `CSV row ${entry.row}: Sale price`) : 0, reduced = sale > 0 && sale < regular && !dated
    if (sale && dated) noted.sale.push(entry.at('SKU'))
    // A variation without its own weight, picture or cost takes the parent's, as it does in WooCommerce.
    const grams = Math.round(Number(entry.at(weightColumn) || parent.at(weightColumn)) * (weightUnit ?? NaN)), cost = entry.at('Cost of goods') || parent.at('Cost of goods')
    return { unitCents: reduced ? sale : regular, ...(reduced ? { compareAtCents: regular } : {}), ...(Number(cost) > 0 ? { costCents: productPriceCents(cost, `CSV row ${entry.row}: Cost of goods`) } : {}), ...(grams >= 1 ? { weightGrams: grams } : {}) }
   }
   const own = (entry: Row) => variable ? several(entry.at('Images'))[0] : undefined
   const shown = [...new Set([...several(parent.at('Images')), ...variants.flatMap(entry => own(entry) ?? [])])].slice(0, 20)
   wanted += shown.length
   for (const url of shown) if (!photos.has(photoId(url))) missing.add(url)
   const media = shown.filter(url => photos.has(photoId(url))).map(url => ({ id: photoId(url), kind: 'image', alt: title }))
   const categories = distinct(several(parent.at('Categories')).flatMap(path => path.split('>').map(part => plainDescription(part)))).slice(0, 10)
   const tags = distinct(several(parent.at('Tags'))), kept = tags.filter(tag => tag.length <= 40).slice(0, 30)
   if (kept.length < tags.length) noted.tags.push(title)
   if (variants.some(entry => !['', '0'].includes(entry.at('Backorders allowed?')))) noted.oversell.push(title)
   if (variants.some(entry => entry.at('Stock') === 'parent')) noted.shared.push(`${title} (${parent.at('Stock')})`)
   else if (variants.some(entry => !entry.at('Stock'))) noted.untracked.push(title)
   const live = parent.at('Published') === '1', visible = parent.at('Visibility in catalog') !== 'hidden'
   if (live && !visible) noted.hidden.push(title)
   const { unitCents, ...rest } = facts(variants[0])
   // What describes the product without choosing a variation stays readable on its page.
   const plain = parent.attributes.filter(attribute => !options.includes(attribute.name) && attribute.value).map(attribute => ({ name: attribute.name, value: several(attribute.value).join(', ') }))
   const id = variable ? handle : parent.at('SKU')
   return { id, row, value: {
    sku: id, name: title, description: plainDescription(parent.at('Description')) || plainDescription(parent.at('Short description')), unitCents, stockMode: 'pier', publication: live && visible ? 'published' : 'draft',
    details: {
     handle, ...(categories.length ? { categories } : {}), ...(kept.length ? { tags: kept } : {}), ...(plain.length ? { attributes: plain } : {}), ...(media.length ? { media } : {}),
     ...(!variable ? rest : {
      options: options.map(option => ({ name: option, values: [...new Set(variants.map(entry => chosen(entry, option)))] })),
      variants: variants.map(entry => ({ sku: entry.at('SKU'), options: Object.fromEntries(options.map(option => [option, chosen(entry, option)])), ...facts(entry),
       ...(own(entry) && media.some(item => item.id === photoId(own(entry)!)) ? { mediaId: photoId(own(entry)!) } : {}) })),
     }),
    },
   } }
  } catch (error) {
   return { id: `csv-row-${row}`, row, rejection: `${title || `CSV row ${row}`}: ${error instanceof Error ? error.message : 'Invalid product.'}` }
  }
 }
 const records = parents.map(record), claimed = new Set(parents.filter(row => row.at('Type') === 'variable').flatMap(variationsOf))
 for (const row of rows) if (row.at('Type') === 'variation' && !claimed.has(row)) records.push({ id: `csv-row-${row.row}`, row: row.row, rejection: `${name(row)}: its variable product "${row.at('Parent')}" is not in this file. Export them together.` })

 const left = header.flatMap((column, index) => used.has(column) || column === weightColumn || /^Attribute \d+ /.test(column) ? [] : [[column, body.filter(({ cells }) => cells[index]?.trim()).length] as const]).filter(([, count]) => count)
 const say = (code: string, message: string): Diagnostic => ({ severity: 'warning', code, message })
 const diagnostics: Diagnostic[] = [
  say('WOOCOMMERCE_CURRENCY', `This file does not name its currency. Its prices are taken as ${currencyCode}, the currency this shop sells in, and nothing is converted. If WooCommerce's prices were entered with tax included, they still hold that tax.`),
  say('WOOCOMMERCE_STOCK', 'No quantity is read from this file. Stock lives in Pier: open it with WooCommerce’s Stock. WooCommerce has already taken out what its paid orders still have to send. When those orders also move, add their units back: each reserves its own share.'),
  say('WOOCOMMERCE_ADDRESSES', 'The file holds no web addresses. An old /product/… address leads to the product here when it is the product’s name. Compare the shop’s product list or sitemap, and import a redirect for every address that differs.'),
  ...(missing.size ? [say('WOOCOMMERCE_PHOTOS', `${missing.size} of ${wanted} photos are not in this shop yet. Copy them while the old site still answers, then preview again: products applied now arrive without them.`)] : []),
  ...(noted.shared.length ? [say('WOOCOMMERCE_SHARED_STOCK', `WooCommerce keeps one count for all variations of these. Count each variation for Pier; the shared count is in brackets: ${list(noted.shared)}.`)] : []),
  ...(noted.sale.length ? [say('WOOCOMMERCE_DATED_SALE', `These have a sale with dates, so they come at the regular price. Make the sale a promotion: ${list(noted.sale)}.`)] : []),
  ...(noted.oversell.length ? [say('WOOCOMMERCE_BACKORDERS', `WooCommerce keeps selling these when stock runs out; Stall stops at zero: ${list(noted.oversell)}.`)] : []),
  ...(noted.untracked.length ? [say('WOOCOMMERCE_UNTRACKED', `WooCommerce does not count these; Pier needs a quantity before anyone can buy them: ${list(noted.untracked)}.`)] : []),
  ...(noted.hidden.length ? [say('WOOCOMMERCE_HIDDEN', `Hidden from the old shop’s lists, so they arrive as drafts: ${list(noted.hidden)}.`)] : []),
  ...(noted.off.length ? [say('WOOCOMMERCE_OFF', `Switched-off variations stay behind: ${list(noted.off)}.`)] : []),
  ...(noted.tags.length ? [say('WOOCOMMERCE_TAGS', `Only the first 30 tags of at most 40 characters came across: ${list(noted.tags)}.`)] : []),
  ...(left.length ? [say('WOOCOMMERCE_COLUMNS', `Kept only in the retained file: ${left.map(([column, count]) => `${column} (${count})`).join(', ')}.`)] : []),
 ]
 return { records, diagnostics, missingPhotos: [...missing] }
}

/** Every photo address in the file, so one query finds the copies the shop already has. */
export const wooCommercePhotos = (csv: string) => [...new Set(read(csv).rows.flatMap(row => several(row.at('Images'))))]
