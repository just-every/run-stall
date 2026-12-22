import { currencyCode } from '../market'
import { productPath } from '../shop-paths'
import type { Bindings } from '../../auth.server'
import { sellables } from '../listing'
import { handleOf } from '../listing-checks'
import { catalogue, decimal } from '../pier'
import { Problem, type ProductValue } from '../model'
import type { Feed, FeedItem } from './model'

const variantFields = new Set(['color', 'size', 'material', 'pattern', 'age_group', 'gender'])
const allowedValues = new Map([
 ['age_group', new Set(['newborn', 'infant', 'toddler', 'kids', 'adult'])],
 ['gender', new Set(['female', 'male', 'unisex'])]
])
const invalidXml = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uD800-\uDFFF\uFFFE\uFFFF]/u
const needsStock = 'Availability needs current connected inventory evidence before channel submission.'

export function googleAttributes(attributes: FeedItem['attributes']) {
 return Object.entries(attributes ?? {}).flatMap(([name, value]) => {
  const field = name.toLowerCase().replace(/\s+/g, '_')
  return variantFields.has(field) ? [[field, allowedValues.has(field) ? value.toLowerCase() : value] as const] : []
 })
}

export function channelMapping(value: Omit<ProductValue, 'draft'>, origin: string) {
 const image = value.details?.media?.find(entry => entry.kind === 'image')
 const link = `${origin}${productPath(handleOf(value))}`
 const items: FeedItem[] = sellables(value).map(item => ({
  id: item.sku, item_group_id: value.sku, title: item.label ? `${value.name} — ${item.label}` : value.name,
  description: value.description, price: `${(item.unitCents / 100).toFixed(2)} ${currencyCode}`,
  link: item.variant ? `${link}?${new URLSearchParams({ variant: item.sku })}` : link,
  ...(image ? { image_link: `${origin}/api/stall/media/${item.variant?.mediaId ?? image.id}` } : {}),
  ...(item.variant ? { attributes: item.variant.options } : {})
 }))
 const errors = new Map<string, string[]>()
 const combinations = new Map<string, string[]>()
 for (const item of items) {
  const reasons: string[] = []
  errors.set(item.id, reasons)
  if (!origin.startsWith('https://')) reasons.push('Channel links require an HTTPS shop address.')
  if (!item.image_link) reasons.push('A product image is required.')
  if (!item.description.trim()) reasons.push('A product description is required.')
  if ([...item.id].length > 50 || (item.attributes && [...item.item_group_id].length > 50)) reasons.push('Google Shopping limits item and group IDs to 50 characters.')
  if ([...item.title].length > 150) reasons.push('Google Shopping limits titles to 150 characters.')
  if ([...item.description].length > 5000) reasons.push('Google Shopping limits descriptions to 5,000 characters.')
  const attributes = googleAttributes(item.attributes)
  if ([item.id, item.item_group_id, item.title, item.description, ...attributes.map(([, choice]) => choice)].some(field => invalidXml.test(field))) reasons.push('Remove unsupported characters from the product or variant fields.')
  if (!item.attributes) continue
  if (!attributes.length) reasons.push('Add a Google Shopping variant attribute such as color, size, material or pattern.')
  if (new Set(attributes.map(([name]) => name)).size < attributes.length) reasons.push('Use each Google Shopping variant attribute only once.')
  for (const [name, choice] of attributes) {
   const allowed = allowedValues.get(name)
   if (allowed && !allowed.has(choice)) reasons.push(`Google Shopping ${name.replaceAll('_', ' ')} must be one of ${[...allowed].join(', ')}.`)
  }
  if (reasons.length) continue
  const combination = JSON.stringify(attributes.sort().map(([name, choice]) => [name, choice.toLowerCase()]))
  const skus = combinations.get(combination) ?? []
  skus.push(item.id)
  combinations.set(combination, skus)
 }
 for (const skus of combinations.values()) {
  if (skus.length < 2) continue
  for (const sku of skus) errors.get(sku)!.push('Multiple variants share these Google Shopping attributes. Use distinct color, size, material or pattern values.')
 }
 return { items, errors }
}

export function channelFeed(value: Omit<ProductValue, 'draft'>, origin: string): Feed {
 const { items, errors } = channelMapping(value, origin)
 const mappingErrors = items.length
  ? items.flatMap(item => errors.get(item.id)!.map(reason => `${item.id}: ${reason}`))
  : ['There are no active variants to map.']
 return { channel: 'google_product', connected: false, valid: false, errors: [needsStock, ...mappingErrors], warnings: ['Draft validation only. Upload the download manually in Merchant Center.'], items }
}

export function feedAvailability(available: string): NonNullable<FeedItem['availability']> {
 return decimal(available) >= decimal('1') ? 'in_stock' : 'out_of_stock'
}

/** Availability is an observation from the connected stock authority, never agent copy. */
export async function validateFeedInventory(env: Bindings, feed: Feed): Promise<Feed> {
 try {
  const stock = await catalogue(env), missing: string[] = []
  const items = feed.items.map((item): FeedItem => {
   const current = stock.items.find(entry => entry.sku === item.id && entry.productSku === item.item_group_id)
   if (!current || current.digital) { missing.push(item.id); return item }
   return { ...item, availability: feedAvailability(current.available), inventoryEvidence: { source: 'Pier', observedAt: stock.observedAt, available: current.available } }
  })
  const errors = feed.errors.filter(error => error !== needsStock)
  for (const sku of missing) errors.push(`No current stock evidence for ${sku}. Publish and map the product before preparing its channel draft.`)
  return { ...feed, items, errors, valid: errors.length === 0, warnings: [...feed.warnings, 'Inventory is a timestamped validation observation. Revalidate before any future channel submission.'] }
 } catch (error) {
  if (!(error instanceof Problem)) throw error
  return { ...feed, valid: false, errors: [...feed.errors, `Stock authority validation failed: ${error.code}. No availability was inferred.`] }
 }
}
