import { runtimeBindings, type Bindings } from '../auth.server'
import { createPortabilityHandler, boundedJson } from '@runeditrun/rer/modules/portability/http'
import type { MigrationReplay } from '@runeditrun/rer/modules/portability'
import { portabilityPolicy } from './portability-policy.mjs'
import { authorize } from './permissions'
import { withConnections } from './connections'
import { audit, commit, current, live } from './access'
import { businessExport } from './exports'
import { Problem, fail, requirePerson, requireSupplier } from './model'
import { authorizeProductImport } from './imports/context'
import { nativeCatalogFile, previewCatalog, applyCatalog, exportCatalog } from './imports/native-catalog'
import { dryRunProductImport, applyProductImport, listProductImports, getProductImport, undoProductImport, stagedWooCommerceFile } from './imports'
import { applyRedirects, previewRedirects } from './imports/redirects'

const json = (value: unknown, status = 200) => Response.json(value, { status, headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } })
export async function toolsResponse(request: Request, original: Bindings, migrations?: (db: D1Database) => Promise<MigrationReplay>): Promise<Response | null> {
 const path = new URL(request.url).pathname
 if (!path.startsWith('/api/stall/imports') && !path.startsWith('/api/stall/portability/') && !path.startsWith('/api/stall/exports/')) return null
 try {
  const env = runtimeBindings(original), actor = await current(request, env)
  requireSupplier(actor)
  if (!['GET', 'HEAD'].includes(request.method) && !actor.agent && request.headers.get('origin') !== env.AUTH_ORIGIN) fail('ORIGIN', 'Use this installation’s own page.', 403)
  if (path.startsWith('/api/stall/exports/')) {
   requirePerson(actor)
   if (actor.role !== 'owner') fail('FORBIDDEN', 'Only the owner may export business records.', 403)
   if (request.method !== 'GET') return json({ error: { code: 'NOT_FOUND', message: 'Download business exports with GET.' } }, 404)
   await live(env, actor)
   const kind = path.slice('/api/stall/exports/'.length)
   const response = await businessExport(env.DB, kind)
   await commit(env.DB, actor, [audit(env.DB, actor, kind, 'business.exported')])
   return response
  }
  if (path.startsWith('/api/stall/portability/')) {
   requirePerson(actor)
   if (actor.role !== 'owner') fail('FORBIDDEN', 'Only the owner may export or restore the installation.', 403)
   const response = await (await createPortabilityHandler({
    db: env.DB, policy: portabilityPolicy, appOrigin: env.AUTH_ORIGIN, basePath: '/api/stall/portability',
    migrations: migrations && (() => migrations(env.DB)),
    authorize: async () => { await live(env, actor); return actor.id },
   }))(request)
   if (response?.ok && path.endsWith('/download')) {
    const headers = new Headers(response.headers)
    headers.set('content-disposition', 'attachment; filename="stall.rer"')
    headers.set('x-content-type-options', 'nosniff')
    return new Response(response.body, { status: response.status, headers })
   }
   return response
  }
  if (request.method === 'POST' && (path === '/api/stall/imports/redirects/preview' || path === '/api/stall/imports/redirects/apply')) {
   requirePerson(actor)
   authorize(actor, 'admin')
   await live(env, actor)
   const input = await boundedJson(request, 1_000_000) as Parameters<typeof previewRedirects>[1]
   return json(await (path.endsWith('/preview') ? previewRedirects(env.DB, input) : applyRedirects(env.DB, actor, input)))
  }
  authorize(actor,'bulk')
  if (path === '/api/stall/imports' && request.method === 'GET') return json({ jobs: await listProductImports(env.DB, actor) })
  // Stock is checked at the Pier the owner connected in Settings.
  const stocked = async () => env.RER_DEMO === '1' ? env : withConnections(env)
  const catalogFile = async (input: any) => nativeCatalogFile(input.csv) && !await stagedWooCommerceFile(env.DB, input)
  if (path === '/api/stall/imports/preview' && request.method === 'POST') { const input = await boundedJson(request, 1_000_000) as any; return json(await (await catalogFile(input) ? previewCatalog(await stocked(),actor, input) : dryRunProductImport(env.DB, actor, input))) }
  requirePerson(actor)
  if (path === '/api/stall/imports/apply' && request.method === 'POST') { const input = await boundedJson(request, 1_000_000) as any; return json(await (await catalogFile(input) ? applyCatalog(await stocked(),actor, input) : applyProductImport(env.DB, actor, input))) }
  if (path === '/api/stall/imports/catalog.csv' && request.method === 'GET') { await authorizeProductImport(env.DB, actor); const response = await exportCatalog(env.DB); await commit(env.DB, actor, [audit(env.DB, actor, 'catalog', 'catalog.exported')]); return response }
  const match = /^\/api\/stall\/imports\/([^/]+)(\/undo)?$/.exec(path)
  if (match && match[2] && request.method === 'POST') return json(await undoProductImport(env.DB, actor, match[1]))
  if (match && !match[2] && request.method === 'GET') return json(await getProductImport(env.DB, actor, match[1]))
  return json({ error: { code: 'NOT_FOUND', message: 'Unknown endpoint.' } }, 404)
 } catch (error: any) {
  if (error instanceof Problem) return json({ error: { code: error.code, message: error.message } }, error.status)
  if (typeof error?.code === 'string' && /^(CATALOG_|PRODUCT_|IMPORT_|CSV_|FORBIDDEN|NATIVE_EDIT_CONFLICT)/.test(error.code)) return json({ error: { code: error.code, message: error.message } }, error.code === 'FORBIDDEN' ? 403 : 409)
  if (path.startsWith('/api/stall/imports/redirects/')) return json({ error: { code: 'IMPORT_CONFLICT', message: 'The redirect import could not finish. Run a fresh preview and try again.' } }, 409)
  return json({ error: { code: 'IMPORT_CONFLICT', message: 'The import could not finish. Preserve native edits, refresh the journal and review a new dry run.' } }, 409)
 }
}
