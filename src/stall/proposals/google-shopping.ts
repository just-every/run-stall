import type { Bindings } from '../../auth.server'
import { listingState } from '../listing'
import { fail, Problem } from '../model'
import { catalogue } from '../pier'
import { products } from '../store'
import { channelMapping } from './changes'
import { feedAvailability } from './feed'
import type { FeedItem, GoogleShoppingFeed } from './model'

async function approvedVariants(db: D1Database) {
 const rows = await db.prepare(`
  SELECT sku, json_extract(value_json, '$.feed.items') AS items
  FROM st_merch_proposals
  WHERE json_extract(value_json, '$.status') = 'published'
    AND json_type(value_json, '$.approval') = 'object'
    AND EXISTS (
     SELECT 1 FROM json_each(value_json, '$.changes') AS change
     WHERE json_extract(change.value, '$.field') = 'channel'
       AND json_extract(change.value, '$.value') = 'google_product'
       AND json_extract(change.value, '$.id') IN (SELECT value FROM json_each(st_merch_proposals.value_json, '$.selected'))
    )
  ORDER BY rowid DESC`).all<{ sku: string; items: string | null }>()
 const approved = new Map<string, Set<string>>()
 for (const row of rows.results) {
  if (!approved.has(row.sku)) approved.set(row.sku, new Set((JSON.parse(row.items ?? '[]') as FeedItem[]).map(item => item.id)))
 }
 return approved
}

function variantSkus(value: Parameters<typeof channelMapping>[0]) {
 return value.details?.variants?.map(variant => variant.sku) ?? [value.sku]
}

const variantFields = new Set(['color', 'size', 'material', 'pattern', 'age_group', 'gender'])
function googleAttributes(attributes: FeedItem['attributes']) {
 return Object.entries(attributes ?? {}).map(([name, value]) => [name.toLowerCase().replaceAll(' ', '_'), value] as const).filter(([name]) => variantFields.has(name))
}
const invalidXml = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/

export async function googleShoppingFeed(env: Bindings): Promise<GoogleShoppingFeed> {
 const [saved, approved] = await Promise.all([products(env.DB), approvedVariants(env.DB)])
 const feed: GoogleShoppingFeed = { included: [], excluded: [], observedAt: null, stockUnavailable: false }
 const candidates: (FeedItem & { image_link: string })[] = []
 const now = Date.now()
 for (const { value, id } of saved) {
  const mapped = channelMapping(value, env.AUTH_ORIGIN), items = new Map(mapped.items.map(item => [item.id, item]))
  const liveSkus = new Set(variantSkus(value)), reviewed = approved.get(id), state = listingState(value, now)
  const draftSkus = new Set(value.draft ? variantSkus(value.draft) : [])
  const skus = new Set([...liveSkus, ...draftSkus, ...(reviewed ?? [])])
  for (const sku of skus) {
   const item = items.get(sku)
   const reasons: string[] = []
   if (!liveSkus.has(sku)) reasons.push(draftSkus.has(sku) ? 'Variant is awaiting product approval.' : 'Variant was removed from the product.')
   else if (!item) reasons.push('Variant is archived.')
   else if (state === 'archived') reasons.push('Product is archived.')
   else if (state === 'scheduled') reasons.push('Product is scheduled for future publication.')
   else if (state !== 'published') reasons.push(value.approval ? 'Product is unpublished.' : 'Product is awaiting approval.')
   else if (!reviewed?.has(sku)) reasons.push('Google Shopping mapping needs merchant approval for this SKU.')
   else {
    reasons.push(...mapped.errors)
    if ([...item.id].length > 50 || (item.attributes && [...item.item_group_id].length > 50)) reasons.push('Google Shopping limits item and group IDs to 50 characters.')
    if ([...item.title].length > 150) reasons.push('Google Shopping limits titles to 150 characters.')
    if (item.attributes && !googleAttributes(item.attributes).length) reasons.push('Add a Google Shopping variant attribute such as color, size, material or pattern.')
    if ([item.id, item.item_group_id, item.title, item.description, ...Object.values(item.attributes ?? {})].some(value => invalidXml.test(value))) reasons.push('Remove unsupported characters from the product or variant fields.')
   }
   if (reasons.length) feed.excluded.push({ productSku: id, sku, reasons })
   else if (item?.image_link) candidates.push({ ...item, image_link: item.image_link })
  }
 }
 if (!candidates.length) return feed
 try {
  const { items, observedAt } = await catalogue(env)
  feed.observedAt = observedAt
  const stock = new Map(items.map(item => [item.sku, item]))
  for (const item of candidates) {
   const current = stock.get(item.id)
   if (current?.productSku !== item.item_group_id) {
    feed.excluded.push({ productSku: item.item_group_id, sku: item.id, reasons: ['No current stock evidence for this SKU in Pier.'] })
   } else {
    feed.included.push({ ...item, availability: feedAvailability(current.available) })
   }
  }
 } catch (error) {
  if (!(error instanceof Problem)) throw error
  feed.stockUnavailable = true
  feed.observedAt = null
  feed.included = []
  for (const item of candidates) feed.excluded.push({ productSku: item.item_group_id, sku: item.id, reasons: ['Current Pier stock could not be verified.'] })
 }
 return feed
}

const xmlEntities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }
function escapeXml(value: string) {
 return value.replace(/[&<>"']/g, character => xmlEntities[character])
}

export function downloadGoogleShopping(env: Bindings, feed: GoogleShoppingFeed) {
 if (feed.stockUnavailable) fail('STOCK_UNAVAILABLE', 'Current Pier stock could not be verified. Refresh the review and retry the download.', 503)
 const items = feed.included.map(item => {
  const fields = [
   ['id', item.id], ['title', item.title], ['description', item.description], ['link', item.link],
   ['image_link', item.image_link], ['price', item.price], ['availability', item.availability],
   ...(item.attributes ? [['item_group_id', item.item_group_id], ...googleAttributes(item.attributes)] : [])
  ]
  return `<item>${fields.map(([name, value]) => `<g:${name}>${escapeXml(value)}</g:${name}>`).join('')}</item>`
 })
 const xml = ['<?xml version="1.0" encoding="UTF-8"?>', '<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">', '<channel>',
  `<title>Stall Google Shopping feed</title><link>${escapeXml(env.AUTH_ORIGIN)}/shop</link><description>Approved products from Stall</description>`,
  ...items, '</channel>', '</rss>'].join('\n')
 return new Response(xml, { headers: { 'content-type': 'application/xml; charset=utf-8', 'content-disposition': 'attachment; filename="google-shopping.xml"', 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' } })
}
