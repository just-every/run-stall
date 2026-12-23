import { Buffer } from 'node:buffer'
import type { Bindings } from '../../auth.server'
import { canonicalJson, sha256, planD1Import,
 type D1Database, type D1ImportContext, type ImportPlan, type Json, type SourceBundle } from '../../modules/import-kit/src/d1/index'
import type { Actor, ProductValue } from '../model'
import { strictObject } from '../facts'
import { collectionValue } from '../collections'
import { checkListing, checkListingIdentity } from '../listing-checks'
import { sellables } from '../listing'
import { pierState } from '../pier'
import { parseCSV, productImportDestination } from './csv'
import { authorizeProductImport, importAuthority, productImportPrincipal } from './context'
import { shopifyCatalog, shopifyCatalogFile, shopifyPhotos, photoId } from './shopify'
import { wooCommerceCatalog, wooCommerceCatalogFile, wooCommercePhotos } from './woocommerce-catalog'
import { importError, stableId, validateProductValue } from './validation'
import { catalogTargets } from './native-targets'
import { nativeCatalogJob, createNativeCatalogJob, publishNativeCatalog } from './native-journal'

export const catalogMapping = 'stall-catalog-v1'
export type CatalogInput = { csv: string; namespace?: string; fingerprint?: string; excludedRows?: number[]; reviewedAt?: string }
/** Complete product exports from another shop, read into native catalog records. */
const shopExports = [
 { shop: 'Shopify', matches: shopifyCatalogFile, read: shopifyCatalog, photos: shopifyPhotos },
 { shop: 'WooCommerce', matches: wooCommerceCatalogFile, read: wooCommerceCatalog, photos: wooCommercePhotos },
]
const shopExport = (csv: unknown) => shopExports.find(({ matches }) => matches(csv))
/** Files this path reads: the native Kind,ID,Value catalog, and a product export as Shopify or WooCommerce downloads it. */
export const nativeCatalogFile = (csv: unknown) => typeof csv === 'string' &&
 (/^(?:\uFEFF)?(?:"Kind"|Kind),(?:"ID"|ID),(?:"Value"|Value)(?:\r\n|\r|\n|$)/.test(csv) || !!shopExport(csv))

export function catalogContext(db: D1Database, actor: Actor, namespace: string, reversing = false): D1ImportContext {
 return { destination: productImportDestination, namespace, mappingVersion: catalogMapping, reversalPolicy: 'preserve-conflicts',
  batchSize: 10, maxBatches: 1, storage: { database: db, targets: catalogTargets(reversing) },
  authorization: { principalId: productImportPrincipal, predicate: action => importAuthority(actor, !['read', 'plan'].includes(action)) } }
}
export function catalogProduct(input: unknown, id: string): Omit<ProductValue, 'draft' | 'approval'> {
 const p = strictObject(input, ['sku', 'name', 'description', 'unitCents', 'details', 'publication', 'publishAt', 'stockMode'], 'Catalog product')
 if (p.sku !== id) importError('CATALOG_SKU', 'The product SKU must match its row ID.')
 if (p.stockMode !== 'pier') importError('CATALOG_STOCK', 'Only Pier-tracked stock is available. Quantity changes belong to the stock authority.')
 const plain = validateProductValue({ sku: id, name: p.name, description: p.description, unitCents: p.unitCents, active: false, ...(p.details === undefined ? {} : { details: p.details }) }, true)
 if (!['draft', 'published', 'scheduled', 'archived'].includes(p.publication as string)) importError('CATALOG_PUBLICATION', 'Choose draft, published, scheduled or archived.')
 const active = p.publication === 'published' || p.publication === 'scheduled'
 if (p.publication === 'scheduled' && (typeof p.publishAt !== 'string' || !Number.isFinite(Date.parse(p.publishAt)))) importError('CATALOG_PUBLICATION', 'A scheduled product needs a valid publish time.')
 if (p.publication !== 'scheduled' && p.publishAt !== undefined) importError('CATALOG_PUBLICATION', 'Only scheduled products carry a publish time.')
 return { ...plain, active, ...(p.publication === 'archived' ? { archived: true as const } : {}), ...(p.publication === 'scheduled' ? { publishAt: new Date(p.publishAt as string).toISOString() } : {}) }
}
type CatalogSource = SourceBundle & { missingPhotos?: string[] }
async function shopSource(db: D1Database, { shop, read, photos }: (typeof shopExports)[number], csv: string, namespace: string): Promise<CatalogSource> {
 const ids = photos(csv).map(photoId)
 const held = ids.length ? (await db.prepare('SELECT id FROM st_media WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(ids)).all<{ id: string }>()).results : []
 const { records, diagnostics, missingPhotos } = read(csv, new Set(held.map(row => row.id)))
 const hash = sha256(csv), artifact = `${shop.toLowerCase()}-products.csv`
 return { missingPhotos, records: records.map(({ id, row, value, rejection }) => {
  const payload = (rejection ? { rejection, kind: 'product', id } : { kind: 'product', id, value }) as Json
  return { namespace, kind: catalogMapping, sourceId: `product:${id}`, payload, payloadHash: sha256(canonicalJson(payload)), artifactHash: hash, location: { artifact, row } }
 }), diagnostics: [
  { severity: 'warning', code: 'CATALOG_REPLACEMENT', message: `Each product replaces the complete Stall record with the same ID. Applying this exact review publishes the products that are active and published in ${shop} and stocked in Pier.` }, ...diagnostics,
 ], artifacts: [{ name: artifact, sha256: hash, size: Buffer.byteLength(csv), original: { status: 'available', base64: Buffer.from(csv).toString('base64') } }] }
}
async function source(db: D1Database, input: CatalogInput): Promise<CatalogSource> {
 const exported = shopExport(input.csv)
 const { csv } = input, namespace = stableId(input.namespace ?? (exported ? exported.shop.toLowerCase() : 'stall-catalog'), 'namespace')
 if (exported) return shopSource(db, exported, csv, namespace)
 if (typeof csv !== 'string' || Buffer.byteLength(csv, 'utf8') > 256 * 1024 || Buffer.from(csv).toString('utf8') !== csv) importError('CSV_SIZE', 'Use a UTF-8 catalog file of at most 256 KiB.')
 const rows = parseCSV(csv, true), header = rows.shift()?.cells
 if (canonicalJson(header) !== canonicalJson(['Kind', 'ID', 'Value']) || !rows.length) importError('CSV_HEADERS', 'Use Kind,ID,Value with at least one record.')
 const hash = sha256(csv), artifact = 'stall-catalog.csv', seen = new Set<string>()
 const records = rows.map(({ cells, row }) => {
  if (cells.length !== 3) importError('CSV_COLUMNS', `CSV row ${row} must have three columns.`)
  const [kind, id, raw] = cells
  if (!['product', 'collection'].includes(kind)) importError('CATALOG_KIND', 'Each row is a product or collection.')
  stableId(id)
  const sourceId = `${kind}:${id}`
  if (seen.has(sourceId)) importError('CATALOG_DUPLICATE', 'List each product or collection once.')
  seen.add(sourceId)
  let payload: Json
  try { payload = { kind, id, value: JSON.parse(raw) } }
  catch { payload = { rejection: 'Value must be a JSON object.', kind, id } }
  return { namespace, kind: catalogMapping, sourceId, payload, payloadHash: sha256(canonicalJson(payload)), artifactHash: hash, location: { artifact, row } }
 })
 return { records, diagnostics: [
  { severity: 'warning', code: 'CATALOG_REPLACEMENT', message: 'Native catalog rows replace complete records, including prepared revisions. Publication is approved by this exact apply after current Pier validation. Tax and customs fields are merchant facts, not provider verification. Physical stock is tracked in Pier; no quantities change.' },
  { severity: 'warning', code: 'CATALOG_ASSETS', message: 'Catalog CSV carries media and private download references. Use a Stall archive to move their files and the order history to a new installation.' }
 ],
  artifacts: [{ name: artifact, sha256: hash, size: Buffer.byteLength(csv), original: { status: 'available', base64: Buffer.from(csv).toString('base64') } }] }
}
/** Identity and stock are checked for every record still to come; the files a listing shows only for the batch being written. */
async function validatePlan(env: Bindings, plan: ImportPlan, checkpoint = 0, batch = Infinity) {
 const native = await catalogTargets().list(env.DB, productImportDestination)
 const pending = plan.entries.slice(checkpoint).flatMap(e => e.effects)
 const products = native.filter(row => row.targetKind === 'product').map(row => ({ id: row.targetId, value: row.value as unknown as ProductValue, revision: row.revision }))
 const combined = products.filter(p => !pending.some(e => e.targetKind === 'product' && e.targetId === p.id))
 for (const effect of pending.filter(e => e.targetKind === 'product')) combined.push({ id: effect.targetId, value: effect.value as unknown as ProductValue, revision: 'reviewed' })
 let stock: any
 for (const [index, effect] of pending.entries()) {
  if (effect.targetKind === 'product') {
   const product = effect.value as unknown as ProductValue
   if (index < batch) await checkListing(env.DB, product, combined)
   else checkListingIdentity(product, combined)
   if (product.active) {
    const live = sellables(product)
    const physical = live.filter(entry => !entry.variant?.digitalFile)
    if (physical.length) stock ??= await pierState(env)
    if (!live.length || physical.some(({sku}) => !stock.items?.some((item: any) => item.sku === sku && !item.archived))) importError('CATALOG_STOCK', `${effect.targetId}: every physical variant must be active in Pier before publication.`)
   }
  } else collectionValue(effect.value, new Set(combined.map(p => p.id)))
 }
}

/** One product that cannot be listed must not hold up the rest of a shop: reject it, or bring it in as a draft. */
async function settleExport(env: Bindings, bundle: SourceBundle, native: { targetKind: string; targetId: string; value: unknown; revision: string }[]) {
 const payloads = bundle.records.map(record => record.payload as any).filter(payload => !payload.rejection)
 const incoming = new Set(payloads.map(payload => payload.id))
 const accepted = native.filter(row => row.targetKind === 'product' && !incoming.has(row.targetId)).map(row => ({ id: row.targetId, value: row.value as ProductValue, revision: row.revision }))
 const stock = new Set((await pierState(env)).items?.filter((item: any) => !item.archived).map((item: any) => item.sku)), unstocked: string[] = []
 for (const payload of payloads) {
  try {
   const { media, ...details } = payload.value.details
   const product = catalogProduct(payload.value, payload.id)
   // The files were found by one query above, so this check needs no query of its own.
   await checkListing(env.DB, { ...product, details }, accepted)
   const absent = sellables(product).filter(({ sku }) => !stock.has(sku)).map(({ sku }) => sku)
   if (payload.value.publication === 'published' && absent.length) { payload.value.publication = 'draft'; unstocked.push(`${payload.id} (${absent.join(', ')})`) }
   accepted.push({ id: payload.id, value: product as ProductValue, revision: 'reviewed' })
  } catch (error) {
   payload.rejection = `${payload.value.name}: ${error instanceof Error ? error.message : 'Invalid product.'}`
  }
 }
 if (unstocked.length) bundle.diagnostics.push({ severity: 'warning', code: 'PRODUCTS_NOT_IN_PIER', message: `${unstocked.length} published products arrive as drafts because Pier has no active item for a SKU. Add the items, then preview this file again: ${unstocked.slice(0, 12).join('; ')}${unstocked.length > 12 ? ` and ${unstocked.length - 12} more` : ''}.` })
}
const maxPlanBytes = 1_800_000

async function prepare(env: Bindings, actor: Actor, input: CatalogInput) {
 await authorizeProductImport(env.DB, actor)
 const bundle = await source(env.DB, input), { missingPhotos } = bundle
 const namespace = `${catalogMapping}:${bundle.records[0].namespace}:${bundle.artifacts[0].sha256}`
 const context = catalogContext(env.DB, actor, namespace)
 const native = await context.storage.targets.list(env.DB, productImportDestination)
 if (shopExport(input.csv)) await settleExport(env, bundle, native)
 const known = new Set([...native.filter(p => p.targetKind === 'product').map(p => p.targetId),
  ...bundle.records.filter(r => (r.payload as any).kind === 'product').map(r => (r.payload as any).id)])
 const reviewedAt = input.reviewedAt ?? new Date().toISOString()
 if (!Number.isFinite(Date.parse(reviewedAt)) || new Date(reviewedAt).toISOString() !== reviewedAt) importError('CATALOG_REVIEW', 'Use the time returned by the dry run.')
 const scope = sha256(canonicalJson(native))
 for (const record of bundle.records) {
  record.namespace = namespace
  const payload = record.payload as any
  const previous = native.find(p => p.targetKind === payload.kind && p.targetId === payload.id) ?? null
  try {
   if (payload.rejection) throw new Error(payload.rejection)
   let value: unknown
   if (payload.kind === 'product') {
    const product = catalogProduct(payload.value, payload.id)
    value = { ...product, ...(product.active || product.archived ? { approval: { by: actor.id, version: actor.version, ...(actor.scopeRevision ? { scopeRevision: actor.scopeRevision } : {}), at: reviewedAt, revision: previous?.revision ?? 'new-catalog-record' } } : {}) }
   } else {
    strictObject(payload.value, ['handle', 'title', 'description', 'kind', 'published', 'skus', 'match', 'rules', 'sort'], 'Catalog collection')
    if (typeof payload.value.published !== 'boolean') importError('CATALOG_COLLECTION', 'Collection publication must be true or false.')
    if (payload.value.handle !== payload.id) importError('CATALOG_COLLECTION', 'The collection handle must match its row ID.')
    value = collectionValue(payload.value, known)
   }
   record.payload = { kind: payload.kind, id: payload.id, value: value as Json, previous: previous as unknown as Json, scope }
  } catch (error) {
   record.payload = { kind: payload.kind, id: payload.id, rejection: error instanceof Error ? error.message : 'Invalid record.', previous: previous as unknown as Json, scope }
  }
  record.payloadHash = sha256(canonicalJson(record.payload))
 }
 const plan = await planD1Import(bundle, { version: catalogMapping, map(record) {
  const p = record.payload as any
  return p.rejection ? { effects: [], rejection: p.rejection } : { effects: [{ targetKind: p.kind, targetId: p.id, value: p.value, ...(p.previous ? { expectedRevision: p.previous.revision } : {}) }] }
 } }, context)
 if (Buffer.byteLength(canonicalJson(plan)) > maxPlanBytes) importError('CSV_SIZE', 'This review is too large to keep in one job. Split the file and import each part in turn.')
 // A shop's export has had its files and listings checked product by product.
 await validatePlan(env, plan, 0, shopExport(input.csv) ? 0 : Infinity)
 return { plan, context, reviewedAt, missingPhotos }
}
export async function previewCatalog(env: Bindings, actor: Actor, input: CatalogInput) {
 const { plan, reviewedAt, missingPhotos } = await prepare(env, actor, { ...input, reviewedAt: undefined })
 return { plan, reviewedAt, fingerprint: plan.fingerprint, counts: plan.counts, diagnostics: plan.diagnostics, ...(missingPhotos?.length ? { missingPhotos } : {}) }
}
export async function applyCatalog(env: Bindings, actor: Actor, input: CatalogInput) {
 await authorizeProductImport(env.DB, actor, true)
 if (typeof input.fingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(input.fingerprint)) importError('IMPORT_APPROVAL', 'Supply the exact reviewed fingerprint.')
 const prior = await nativeCatalogJob(env.DB, input.fingerprint, true)
 const bundle = await source(env.DB, input), namespace = `${catalogMapping}:${bundle.records[0].namespace}:${bundle.artifacts[0].sha256}`
 let plan: ImportPlan
 if (prior) {
  if (prior.job.namespace !== namespace) importError('IMPORT_REVIEW_CHANGED', 'Resume using the exact original source and namespace.')
  plan = prior.plan
 } else {
  if (!input.reviewedAt) importError('CATALOG_REVIEW', 'Supply the time returned by the dry run.')
  plan = (await prepare(env, actor, input)).plan
  if (plan.fingerprint !== input.fingerprint) importError('IMPORT_REVIEW_CHANGED', 'The source or catalog changed. Review a fresh dry run.')
 }
 const rejected = plan.entries.filter(e => e.rejection).map(e => e.source.location.row!).sort((a, b) => a - b)
 if (!Array.isArray(input.excludedRows ?? []) || canonicalJson([...(input.excludedRows ?? [])].sort((a, b) => a - b)) !== canonicalJson(rejected) || !plan.counts.mapped) importError('IMPORT_EXCLUSIONS', 'Exclude exactly the rejected rows shown in the dry run.')
 if (plan.diagnostics.some(d => d.severity === 'error' && d.code !== 'REJECTED')) importError('IMPORT_DIAGNOSTICS', 'Resolve catalog conflicts before applying.')
 if (prior?.job.state === 'completed') return prior.job
 await validatePlan(env, plan, prior?.job.checkpoint ?? 0, 10)
 return publishNativeCatalog(env, actor, prior ?? await createNativeCatalogJob(env, actor, plan))
}

export async function exportCatalog(db: D1Database) {
 const rows = await catalogTargets().list(db, productImportDestination)
 const cell = (value: string) => '"' + value.replaceAll('"', '""') + '"'
 const output = rows.map(row => {
  const p = row.value as unknown as ProductValue
  const value = row.targetKind === 'product' ? { sku: p.sku, name: p.name, description: p.description, unitCents: p.unitCents, stockMode: 'pier',
   publication: p.archived ? 'archived' : p.active && p.approval ? p.publishAt ? 'scheduled' : 'published' : 'draft', ...(p.publishAt ? { publishAt: p.publishAt } : {}), ...(p.details ? { details: p.details } : {}) } : row.value
  return [row.targetKind, row.targetId, JSON.stringify(value)].map(cell).join(',')
 })
 return new Response('Kind,ID,Value\n' + output.join('\n') + '\n', { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="stall-catalog.csv"', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } })
}
