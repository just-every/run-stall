import { productPath } from '../shop-paths'
import { Buffer } from 'node:buffer'
import { audit, commit, digest } from '../access'
import { listingState } from '../listing'
import { handleOf } from '../listing-checks'
import { fail, type Actor } from '../model'
import { collections } from '../collections'
import { collectionPath, legacyHandle, legacyPath, productRedirectHandle, redirectPath, reservedRedirectSource } from '../redirect-paths'
import { products } from '../store'
import { parseCSV } from './csv'
import { importError } from './validation'

type Input = { csv?: unknown; fingerprint?: unknown; excludedRows?: unknown }
type Row = { row: number; from: string; to: string }
type Outcome = Row & (
 { status: 'error'; code: string; message: string } |
 { status: 'ready' | 'unchanged'; source: string; destination: string; productId: string }
)
export type RedirectPreview = Awaited<ReturnType<typeof previewRedirects>>

async function plan(db: D1Database, input: Input) {
 const csv = input?.csv
 if (typeof csv !== 'string' || Buffer.byteLength(csv) > 256 * 1024 || Buffer.from(csv).toString() !== csv) {
  importError('CSV_SIZE', 'Supply a UTF-8 redirects CSV of at most 256 KiB.')
 }
 const rows = parseCSV(csv, true, 'redirects')
 const headers = rows.shift()?.cells
 if (headers?.length !== 2 || headers[0] !== 'Redirect from' || headers[1] !== 'Redirect to') {
  importError('CSV_HEADERS', 'Use the Shopify headers Redirect from,Redirect to.')
 }
 if (!rows.length) importError('CSV_EMPTY', 'Supply at least one redirect.')

 const candidates = rows.map(({ cells, row }) => ({
  row, from: cells[0] ?? '', to: cells[1] ?? '', columns: cells.length,
  source: redirectPath(cells[0] ?? ''), target: redirectPath(cells[1] ?? ''),
 }))
 const sources = new Map<string, number>()
 for (const { source, columns } of candidates) {
  if (source && columns === 2) sources.set(source, (sources.get(source) ?? 0) + 1)
 }
 const [catalog, groups, saved] = await Promise.all([
  products(db),
  collections(db),
  db.prepare('SELECT from_path, product_id FROM st_shop_redirects WHERE from_path IN (SELECT value FROM json_each(?))')
   .bind(JSON.stringify([...sources.keys()])).all<{ from_path: string; product_id: string }>(),
 ])
 const existing = new Map(saved.results.map(row => [row.from_path, row.product_id]))
 const now = Date.now()
 const published = new Map<string, string>()
 const occupied = new Set<string>()
 for (const product of catalog) {
  const handle = handleOf(product.value)
  const state = listingState(product.value, now)
  if (state === 'published') published.set(handle, product.id)
  if (state === 'published' || state === 'scheduled') occupied.add(handle)
 }
 const outcomes = candidates.map(({ row, from, to, columns, source, target }): Outcome => {
  const value = { row, from, to }
  const error = (code: string, message: string): Outcome => ({ ...value, status: 'error', code, message })
  if (columns !== 2) return error('CSV_COLUMNS', 'Use two columns for this row.')
  if (!source || (to && !target)) return error('UNSAFE_PATH', 'Unsafe path. Use a single leading slash and omit query strings, fragments and dot segments.')
  if (reservedRedirectSource(source)) return error('SOURCE_CONFLICT', 'The source is reserved by Stall.')
  if (sources.get(source)! > 1) return error('SOURCE_CONFLICT', 'The source appears more than once in this CSV.')
  if (occupied.has(productRedirectHandle(source) ?? '')) return error('SOURCE_CONFLICT', 'A published or scheduled Stall product already uses the source.')
  const old = target && legacyPath(target)
  // The destination may be a collection. The saved value is then its storefront path instead of a product ID.
  if (old && old.kind === 'collection') {
   const name = old.name === 'all' ? 'all' : legacyHandle(old.name)
   if (name !== 'all' && !groups.some(group => group.id === name && group.value.published)) return error('MISSING_DESTINATION', 'Publish a Stall collection with this handle first.')
   const destination = name === 'all' ? '/shop' : collectionPath(name), saved = existing.get(source)
   if (saved && saved !== destination) return error('SOURCE_CONFLICT', 'The source already redirects somewhere else.')
   return { ...value, source, status: saved ? 'unchanged' : 'ready', destination, productId: destination }
  }
  const handle = target && (old ? legacyHandle(old.name) : productRedirectHandle(target))
  const productId = handle ? published.get(handle) : undefined
  if (!handle || !productId) return error('MISSING_DESTINATION', 'Choose a published Stall product at /shop/<handle>, or a matching Shopify /products/<handle>.')
  const savedId = existing.get(source)
  if (savedId && savedId !== productId) return error('SOURCE_CONFLICT', 'The source already redirects to a different product.')
  return { ...value, source, status: savedId ? 'unchanged' : 'ready', destination: productPath(handle), productId }
 })
 const fingerprint = await digest(JSON.stringify([csv, outcomes.map(outcome =>
  outcome.status === 'unchanged' ? { ...outcome, status: 'ready' } : outcome)]))
 const counts = {
  ready: outcomes.filter(row => row.status === 'ready').length,
  unchanged: outcomes.filter(row => row.status === 'unchanged').length,
  errors: outcomes.filter(row => row.status === 'error').length,
 }
 return { preview: { rows: outcomes, counts, fingerprint }, catalog, groups }
}

export async function previewRedirects(db: D1Database, input: Input) {
 return (await plan(db, input)).preview
}

export async function applyRedirects(db: D1Database, actor: Actor, input: Input) {
 const { preview, catalog, groups } = await plan(db, input)
 if (preview.fingerprint !== input.fingerprint) fail('IMPORT_REVIEW', 'Run a fresh redirect preview before applying.', 409)
 const errors = preview.rows.filter(row => row.status === 'error').map(row => row.row)
 const exclusions = input.excludedRows ?? []
 if (!Array.isArray(exclusions) || exclusions.length !== errors.length || errors.some(row => !exclusions.includes(row))) {
  fail('IMPORT_REVIEW', 'Confirm exactly the rejected redirect rows before applying.', 409)
 }
 if (!preview.counts.ready && !preview.counts.unchanged) fail('IMPORT_REVIEW', 'There are no valid redirects to apply.', 409)
 const writes = preview.rows.flatMap(row => row.status === 'ready' ? [[row.source, row.productId]] : [])
 if (writes.length) {
  // Recheck the catalog and the source primary keys in the same batch as the write.
  await commit(db, actor, [
   db.prepare(`INSERT INTO st_guard(value)
    SELECT CASE WHEN (SELECT json_group_array(json_array(id,revision))
    FROM (SELECT id,revision FROM st_products ORDER BY id)) = ? AND (SELECT json_group_array(json_array(id,revision))
    FROM (SELECT id,revision FROM st_collections ORDER BY id)) = ? THEN 1 ELSE 0 END`)
    .bind(...[catalog, groups].map(rows => JSON.stringify(rows.map(row => [row.id, row.revision])))),
   db.prepare(`INSERT INTO st_shop_redirects(from_path, product_id)
    SELECT json_extract(value,'$[0]'), json_extract(value,'$[1]') FROM json_each(?)`).bind(JSON.stringify(writes)),
   audit(db, actor, preview.fingerprint, 'redirects.imported'),
  ])
 }
 return { added: preview.counts.ready, unchanged: preview.counts.unchanged, rejected: errors.length }
}
