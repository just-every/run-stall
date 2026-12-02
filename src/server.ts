import { withDemo } from './modules/demo/index.mjs'
import { withFirstRun } from '@runeditrun/rer/modules/first-run'
import firstRun from 'virtual:stall-first-run'
import { rejectedResponse } from './base/rejected-response'
import start from '@tanstack/react-start/server-entry'
import { Hono } from 'hono'
import { dispatch } from './base/dispatch'
import { staticAssetResponse } from './base/static-assets'
import { deploymentHealth } from './base/deployment-health'
import { lobbyResponse } from './base/lobby'
import { admitted, baseOwnerClaim, setupStateResponse } from './base/setup-state'
import { authResponse, runtimeBindings, type Bindings } from './auth.server'
import { identity } from './identity'
import { stallResponse, stallScheduled } from './stall/api'
import { toolsResponse } from './stall/tools'
import { databaseReadiness } from './stall/operations'
import { seedDemo } from './demo'
import { shopRedirect, unknownProductPage } from './stall/shop-pages'
import { applyFirstRun } from './stall/first-run.server'

const firstRunContent = firstRun.content
import { portabilityPolicy } from './stall/portability-policy.mjs'

const api = new Hono<{ Bindings: Bindings }>()
api.get('/health', async (context) => {
  const database = await databaseReadiness(context.env)
  return context.json({ ...deploymentHealth(context.env), ok: database.ok, status: database.ok ? 'ok' : 'unavailable', database: { ok: database.ok, checkedAt: database.checkedAt } }, database.ok ? 200 : 503)
})

// Start documents keep their own cache policy and add no-transform, so no proxy
// rewrites the HTML React hydrates (Cloudflare's email address obfuscation
// honours it; src/base/hydration/README.md).
function noTransform(response: Response): Response {
  const headers = new Headers(response.headers), policy = headers.get('cache-control')
  headers.set('cache-control', policy ? `${policy}, no-transform` : 'no-transform')
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
}

async function archiveMigrations(db: D1Database) {
  const [{ default: evidence }, { workerMigrations }] = await Promise.all([
    import('virtual:rer-legacy-migration-evidence'),
    import('@runeditrun/rer/modules/portability/worker-history'),
  ])
  return workerMigrations(db, portabilityPolicy, evidence)
}

const worker = {
  async fetch(request, env, execution) {
    const asset = await staticAssetResponse(request, env)
    if (asset) return asset
    const tools = await toolsResponse(request, env, archiveMigrations)
    if (tools) return tools
    const stall = await stallResponse(request, env)
    if (stall) return stall
    const auth = await authResponse(request, env)
    if (auth) return auth
    // Company setup opens the public shop once the installation has an owner.
    // Local dev serves the saved origin's data at its own port (RER_DEV_ORIGIN).
    const bindings = runtimeBindings(env)
    const state = await setupStateResponse(request, bindings)
    if (state) return state
    if (firstRunContent && env.RER_DEMO !== '1' && new URL(request.url).pathname === '/'
      && (request.method === 'GET' || request.method === 'HEAD') && admitted(request, bindings.AUTH_ORIGIN)
      && await baseOwnerClaim(env.DB)) {
      return new Response(null, { status: 302, headers: { location: '/shop', 'cache-control': 'no-store' } })
    }
    const lobby = await lobbyResponse(request, bindings, identity)
    if (lobby) return lobby
    return rejectedResponse(request, await dispatch(request, () => api.fetch(request, env, execution), async () => {
      const redirect = await shopRedirect(request, bindings)
      if (redirect) return redirect
      const document = noTransform(await start.fetch(request))
      return await unknownProductPage(request, bindings) ? new Response(document.body, { status: 404, headers: document.headers }) : document
    }))
  },
  // Every minute: reconcile payments, then process due cart reminders and shop work.
  async scheduled(event, env, execution) { execution.waitUntil(stallScheduled(env, event.scheduledTime)) },
} satisfies ExportedHandler<Bindings>

export default withDemo<Bindings, ExportedHandler<Bindings>>(
  withFirstRun<Bindings, typeof worker>(worker, { content: firstRunContent, apply: applyFirstRun }),
  { seed: seedDemo },
)
