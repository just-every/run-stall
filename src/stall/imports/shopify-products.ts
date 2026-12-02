import { canonicalJson, sha256, type Json, type SourceBundle } from '../../modules/import-kit/src/d1/index'
import { productCSVBytes, defaultProductNamespace } from './csv'
import { plainDescription } from './description'
import { cell, shopifyCents, shopifyRows, shopifyValueProblem, type ShopifyRow } from './shopify-csv'
import { importError, stableId, validateProductValue } from './validation'

export const shopifyProductsMapping = 'stall-shopify-admin-products-v1'
export function shopifyAdminProductsFile(csv: string) {
 const first = csv.replace(/^\uFEFF/, '').split(/[\r\n]/, 1)[0]?.toLowerCase() ?? ''
 return /(?:^|,)"?url handle"?(?:,|$)/.test(first) ||
  (/(?:^|,)"?handle"?(?:,|$)/.test(first) && /(?:^|,)"?status"?(?:,|$)/.test(first))
}

const aliases = {
 handle: ['URL handle', 'Handle'], description: ['Description', 'Body (HTML)'],
 sku: ['SKU', 'Variant SKU'], price: ['Price', 'Variant Price'],
 published: ['Published on online store', 'Published'], compareAt: ['Compare-at price', 'Variant Compare At Price'],
 weight: ['Weight value (grams)', 'Variant Grams'],
 image: ['Product image URL', 'Image Src'], variantImage: ['Variant image URL', 'Variant Image'],
}
const optionColumns = [1, 2, 3].map(number => [`Option${number} name`, `Option${number} value`])
const mapped = new Set([
 'Title', 'Status', 'Tags', 'Type', 'Product category', 'SEO title', 'SEO description', 'Cost per item',
 ...Object.values(aliases).flat(), ...optionColumns.flat(),
].map(column => column.toLowerCase()))
const splitTags = (value: string) => value.split(',').map(tag => tag.trim()).filter(Boolean)
const images = (row: ShopifyRow) => Number(!!cell(row, ...aliases.image)) + Number(!!cell(row, ...aliases.variantImage))
const isVariant = (row: ShopifyRow) => !!(cell(row, ...aliases.sku) || cell(row, ...aliases.price) ||
 optionColumns.some(([, value]) => cell(row, value)) || !images(row))

function productValue(handle: string, rows: ShopifyRow[], variants: ShopifyRow[]) {
 const first = rows[0], status = cell(first, 'Status').toLowerCase(), published = cell(first, ...aliases.published).toLowerCase()
 if (!['active', 'draft', 'archived'].includes(status) || (published && !['true', 'false'].includes(published)))
  importError('CSV_STATUS', 'A product needs a known Shopify status and publication state.')
 if (rows.filter(row => cell(row, 'Title')).length !== 1 || !cell(first, 'Title'))
  importError('CSV_PRODUCT', 'The handle needs exactly one product header row before its variants and images.')
 if (!variants.length) importError('CSV_PRODUCT', 'The product has no variant row.')
 const names = optionColumns.map(([name]) => cell(first, name))
 const defaultOption = variants.length === 1 && (!cell(variants[0], 'Option1 value') ||
  (names[0].toLowerCase() === 'title' && cell(variants[0], 'Option1 value').toLowerCase() === 'default title'))
 const options = defaultOption ? [] : names.flatMap((name, index) => name ? [{
  name, values: [...new Set(variants.map(row => cell(row, optionColumns[index][1])))],
 }] : [])
 if (!options.length && variants.length !== 1) importError('CSV_VARIANTS', 'Multiple variants require explicit Shopify option names.')
 const sku = stableId(cell(variants[0], ...aliases.sku), 'Shopify SKU')
 const localVariants = variants.map(row => {
  if (optionColumns.some(([name, value], index) => (cell(row, name) && cell(row, name) !== names[index]) ||
    (!defaultOption && !names[index] && cell(row, value))))
   importError('CSV_VARIANTS', 'Variant rows must use the same option names as the product.')
  if (/^false$/i.test(cell(row, 'Requires shipping', 'Variant Requires Shipping')) ||
      /^true$/i.test(cell(row, 'Gift card')) || cell(row, 'Fulfillment service', 'Variant Fulfillment Service') === 'gift_card')
   importError('CSV_PRODUCT_KIND', 'A non-shipping item or gift card needs a separately reviewed product setup in Stall.')
  const compare = cell(row, ...aliases.compareAt), cost = cell(row, 'Cost per item'), weight = cell(row, ...aliases.weight)
  const unitCents = shopifyCents(cell(row, ...aliases.price), 'Price')
  const compareAtCents = compare ? shopifyCents(compare, 'Compare-at price') : 0
  if (unitCents < 1 || (compareAtCents && compareAtCents <= unitCents))
   importError('CSV_PRICE', 'Stall needs a positive price and a compare-at price above the selling price.')
  return {
   sku: stableId(cell(row, ...aliases.sku), 'Shopify SKU'), unitCents,
   options: Object.fromEntries(names.flatMap((name, index) => name ? [[name, cell(row, optionColumns[index][1])]] : [])),
   ...(compareAtCents ? { compareAtCents } : {}), ...(cost ? { costCents: shopifyCents(cost, 'Cost per item') } : {}),
   ...(weight ? { weightGrams: Number(weight) } : {}),
  }
 })
 const { sku: _sku, unitCents, options: _options, ...singleFacts } = localVariants[0]
 const seoTitle = cell(first, 'SEO title'), seoDescription = cell(first, 'SEO description')
 const categories = [...new Set([cell(first, 'Product category'), cell(first, 'Type')].filter(Boolean))]
 return validateProductValue({
  sku, name: cell(first, 'Title'), description: plainDescription(cell(first, ...aliases.description)), unitCents, active: false,
  ...(status === 'archived' ? { archived: true } : {}),
  details: {
   handle, categories, tags: splitTags(cell(first, 'Tags')),
   ...(seoTitle || seoDescription ? { seo: { ...(seoTitle ? { title: seoTitle } : {}), ...(seoDescription ? { description: seoDescription } : {}) } } : {}),
   ...(options.length ? { options, variants: localVariants } : singleFacts),
  },
 }, true, true)
}

export function shopifyAdminProductSource(csv: string, namespace = defaultProductNamespace): SourceBundle {
 stableId(namespace, 'namespace')
 const bytes = productCSVBytes(csv), artifact = 'shopify-products.csv', hash = sha256(bytes)
 const rows = shopifyRows(csv, [aliases.handle, ['Title'], aliases.description, aliases.sku, aliases.price, ['Status']], 2000, 'products')
 if (!rows.length) importError('CSV_EMPTY', 'Supply at least one Shopify product.')
 const products = new Map<string, ShopifyRow[][]>(), skus = new Map<string, number>()
 for (const row of rows) {
  const handle = cell(row, ...aliases.handle) || `(missing handle at row ${row.row})`
  const listings = products.get(handle) ?? []
  if (!listings.length || cell(row,'Title')) listings.push([])
  listings[listings.length-1].push(row)
  products.set(handle,listings)
  const sku = cell(row, ...aliases.sku)
  if (sku) skus.set(sku, (skus.get(sku) ?? 0) + 1)
 }
 const records: SourceBundle['records'] = [...products].flatMap(([handle, listings]) => listings.map(group => {
  const row = group[0].row, variants = group.filter(isVariant)
  const populated = new Set(group.flatMap(item => [...item.values.keys()]))
  const unmapped = [...populated].filter(column => !mapped.has(column)).map(field => ({
   field, reason: 'Retained in the export only. Stall does not adopt this Shopify field.',
  }))
  const published = cell(group[0], ...aliases.published).toLowerCase() === 'true' && cell(group[0], 'Status').toLowerCase() === 'active'
  if (published) unmapped.push({ field: 'publication', reason: 'Staged for the required Stall publication approval and Pier SKU validation.' })
  const description = cell(group[0], ...aliases.description)
  if (description !== plainDescription(description)) unmapped.push({ field: 'description', reason: 'Stall displays plain text. Original formatting and embedded links stay in the source.' })
  const imageCount = group.reduce((sum, item) => sum + images(item), 0)
  if (imageCount) unmapped.push({ field: 'media', reason: 'The CSV contains links only. Upload owned image files separately.' })
  const coverage = { variants: variants.length, images: imageCount, published: Number(published), unmapped }
  let kind = 'shopify-admin-product', payload: Json
  try {
   if (listings.length > 1) importError('CSV_PRODUCT','Multiple product headers use this Shopify handle. Resolve the duplicate in the source.')
   if (variants.some(item => (skus.get(cell(item, ...aliases.sku)) ?? 0) > 1))
    importError('CSV_SKU', 'A Shopify SKU appears on multiple variant rows. Resolve the duplicate SKU in Pier and Shopify.')
   payload = { product: productValue(handle, group, variants) as unknown as Json, coverage }
  } catch (error) {
   if (!shopifyValueProblem(error)) throw error
   kind += '-rejected'
   payload = { rejection: error.message, coverage }
  }
  return { namespace, kind, sourceId: listings.length > 1 ? `duplicate:${row}:${handle}` : handle, payload, payloadHash: sha256(canonicalJson(payload)), artifactHash: hash, location: { artifact, row } }
 }))
 return { records, diagnostics: [{ severity: 'warning', code: 'IMPORT_DRAFTS_ONLY', message: 'Active Shopify listings are staged. Archives stay archived. Pier stock and publication require a separate approval.' }], artifacts: [
  { name: artifact, sha256: hash, size: bytes.length, original: { status: 'available', base64: bytes.toString('base64') } },
 ] }
}
