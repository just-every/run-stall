import type { ApprovalSummary } from '../modules/agent-door/index.ts'
import { exactly, outdated, sum } from './agent-summary'
import { collections } from './collections'
import { countryName, shipsTo } from './market'
import type { ProductValue } from './model'
import { countryRates, simpleFlatCents, type CountryRate } from './shipping-charge'
import { shippingProfiles } from './shipping-profiles'
import { themeEditorState } from './theme.server'

// What the owner reads before they answer a held call about the shop itself: the old value beside the new one,
// and as `text` exactly the words the public will read.
type Args = Record<string, unknown>
type Terms = Pick<ProductValue, 'name' | 'description' | 'unitCents'>
const draftOnly = 'A yes only drafts this. Shoppers see it after a separate request to publish.'

const changedName = (now: Terms | undefined, next: Terms) => now && now.name !== next.name ? [`Name now: ${now.name}`] : []
const price = (now: number | undefined, next: number) => now === undefined ? `Price: ${sum(next)}` : now === next ? `Price stays ${sum(next)}` : `Price: ${sum(now)} now, ${sum(next)} after`
/** Only words that are new to shoppers are shown as the text. */
function terms(now: Terms | undefined, next: Terms, first: string, more: string[] = []): ApprovalSummary {
 const same = now?.description === next.description
 return { ...(same ? {} : { text: next.description }), items: [first, price(now?.unitCents, next.unitCents), ...changedName(now, next),
  same ? 'The description stays the same' : next.description ? 'The description is new' : 'No description', ...more] }
}

const readProduct = async (db: D1Database, sku: string) => {
 const row = await db.prepare('SELECT value_json,revision FROM st_products WHERE id=?').bind(sku).first<{ value_json: string; revision: string }>()
 return row ? { revision: row.revision, value: JSON.parse(row.value_json) as ProductValue } : null
}
/** What shoppers see today, if the product was ever published. */
const listed = (value: ProductValue) => value.approval ? value : undefined

export async function prepareSummary(db: D1Database, args: Args): Promise<ApprovalSummary> {
 const sku = String(args.sku), product = await readProduct(db, sku), next = args as unknown as Terms
 const target = { id: sku, name: `${next.name}, ${sku}` }
 if (product ? product.revision !== args.revision : args.revision !== undefined) return { target, items: [outdated('product', args.revision ?? 'no revision'), price(undefined, next.unitCents)] }
 return { target, ...(product ? terms(listed(product.value), next, exactly(draftOnly, args.revision)) : terms(undefined, next, draftOnly, ['A new product'])) }
}

const detailWords: Record<string, string> = { compareAtCents: 'compare-at price', costCents: 'cost', hsCode: 'customs code' }
function otherChanges(now: ProductValue | undefined, next: Omit<ProductValue, 'draft'>) {
 const before: Record<string, unknown> = { ...now?.details }, after: Record<string, unknown> = { ...next.details }
 const was = new Map((now?.details?.variants ?? []).map(variant => [variant.sku, variant.unitCents ?? now!.unitCents]))
 const variants = (next.details?.variants ?? []).map(variant => ({ sku: variant.sku, now: was.get(variant.sku), next: variant.unitCents ?? next.unitCents }))
 const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(key => JSON.stringify(before[key]) !== JSON.stringify(after[key]))
 return [...variants.filter(variant => variant.now !== variant.next).map(variant => `Option ${variant.sku}. ${price(variant.now, variant.next)}`),
  ...(keys.length ? [`Also changes: ${keys.map(key => detailWords[key] ?? key).join(', ')}`] : [])]
}

export async function publishSummary(db: D1Database, args: Args): Promise<ApprovalSummary> {
 const sku = String(args.sku), product = await readProduct(db, sku), draft = product?.value.draft
 if (!product || product.revision !== args.revision) return { target: { id: sku }, items: [outdated('product', args.revision)] }
 if (!draft) return { target: { id: sku, name: `${product.value.name}, ${sku}` }, items: [exactly('This product has no draft to publish, so a yes will do nothing.', args.revision)] }
 const now = listed(product.value)
 return { target: { id: sku, name: `${draft.name}, ${sku}` },
  ...terms(now, draft, exactly(now ? 'Shoppers see this change at once.' : 'Shoppers can buy this new product at once.', args.revision), otherChanges(now, draft)) }
}

export async function descriptionSummary(db: D1Database, args: Args): Promise<ApprovalSummary> {
 const sku = String(args.sku), product = await readProduct(db, sku)
 if (!product || product.revision !== args.revision) return { target: { id: sku }, items: [outdated('product', args.revision)] }
 return { target: { id: sku, name: `${product.value.name}, ${sku}` }, text: String(args.description), items: [exactly(draftOnly, args.revision), 'Only the description changes', price(product.value.unitCents, product.value.unitCents)] }
}

export async function storefrontSummary(db: D1Database, args: Args): Promise<ApprovalSummary> {
 const { published } = await themeEditorState(db), target = { id: String(args.publishedId), name: 'Shop page' }
 if (published.id !== args.publishedId) return { target, items: [outdated('shop page', args.publishedId)] }
 const { heroTitle, heroText } = published.theme
 return { target, text: `${args.heroTitle}\n\n${args.heroText}`, items: ['Shoppers see the new headline and text at once.', `Headline now: ${heroTitle}`, `Text now: ${heroText || 'none'}`] }
}

export async function shippingSummary(db: D1Database, args: Args): Promise<ApprovalSummary> {
 const [general] = await shippingProfiles(db), target = { id: 'shop', name: 'Shipping charge' }
 if (general.revision !== args.revision) return { target, items: [outdated('shipping charge', args.revision)] }
 const flat = simpleFlatCents(general.value), rates = countryRates(general.value)
 const change = (label: string, now: number | null | undefined, next: number) => `${label}: ${typeof now === 'number' ? `${sum(now)} now, ${sum(next)} after` : sum(next)}`
 const each = args.shippingRates as CountryRate[] | undefined
 const lines = each ? each.map(rate => change(countryName(rate.country), rates?.find(row => row.country === rate.country)?.shippingCents, rate.shippingCents))
  : args.shippingCents === undefined ? [] : [change(shipsTo.length > 1 ? 'Every delivery country' : 'Each order', flat, Number(args.shippingCents))]
 return { target, items: ['New orders pay this shipping charge at once.', ...lines] }
}

export async function collectionSummary(db: D1Database, args: Args): Promise<ApprovalSummary> {
 const handle = String(args.handle), prior = (await collections(db)).find(entry => entry.id === handle), skus = args.skus as string[]
 const target = { id: handle, name: String(args.title) }
 if (prior?.revision !== args.revision) return { target, items: [outdated('collection', args.revision ?? 'no revision')] }
 const had = prior?.value.skus ?? [], added = skus.filter(sku => !had.includes(sku)), removed = had.filter(sku => !skus.includes(sku))
 return { target, text: String(args.description), items: [prior ? exactly('Shoppers see this change at once.', args.revision) : 'Shoppers see this new collection at once.',
  ...(prior && prior.value.title !== args.title ? [`Title now: ${prior.value.title}`] : []),
  ...(prior && added.length ? [`Adds: ${added.join(', ')}`] : []), ...(removed.length ? [`Removes: ${removed.join(', ')}`] : []), `All products in order: ${skus.join(', ')}`] }
}
