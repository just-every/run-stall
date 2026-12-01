import {queuedEntrypoint} from '@runeditrun/rer/queued-entry';
const queued=await queuedEntrypoint(import.meta.url,'verify:runtime');if(queued!==null)process.exit(queued);
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { createServer as createHttpServer } from 'node:http'
import { createServer } from 'node:net'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { volumeStock } from './api/volume-stock.mjs'

const socket = createServer()
await new Promise(resolve => socket.listen(0, '127.0.0.1', resolve))
const port = socket.address().port
await new Promise(resolve => socket.close(resolve))
// The installed homepage reads the claim state from D1: run the emitted Worker
// on its own migrated store, never the checkout's local data.
const persist = await mkdtemp(join(tmpdir(), 'foundation-runtime-'))
const origin = `http://127.0.0.1:${port}`
const stock = volumeStock(['LIVE-MUG', 'SCHEDULED-MUG'])
const stockServer = createHttpServer(async (request, response) => {
  try {
    const result = await stock.forward(new Request(new URL(request.url, 'https://stock.example.test')))
    response.writeHead(result.status, { 'content-type': 'application/json' }).end(await result.text())
  } catch {
    response.writeHead(502).end()
  }
})
let worker
try {
  await new Promise(resolve => stockServer.listen(0, '127.0.0.1', resolve))
  const setup = randomBytes(32).toString('hex'), session = randomBytes(32).toString('hex')
  const bindings = {
    AUTH_ORIGIN: origin, AUTH_LOCAL: 'true', OWNER_EMAIL: 'owner@example.test', SETUP_TOKEN: setup, SESSION_SECRET: session,
    PIER_ORIGIN: `http://127.0.0.1:${stockServer.address().port}`, PIER_SESSION: 'runtime-stock-fixture', PIER_CUSTOMER_ID: 'shop',
  }
  execFileSync(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'd1', 'migrations', 'apply', 'foundation', '--local', '--persist-to', persist, '--config', 'dist/server/wrangler.json'], { stdio: 'pipe', env: { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false' } })
  worker = spawn(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'dev', '--inspector-port', '0', '--local', '--persist-to', persist, '--ip', '127.0.0.1', '--config', 'dist/server/wrangler.json', '--port', String(port), ...Object.entries(bindings).flatMap(([name, value]) => ['--var', `${name}:${value}`])], { stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  worker.stdout.on('data', chunk => { output += chunk })
  worker.stderr.on('data', chunk => { output += chunk })
  const workerLog = () => [setup, session, bindings.PIER_SESSION].reduce((log, value) => log.replaceAll(value, '[redacted]'), output)
  let ready = false
  for (let attempt = 0; attempt < 120; attempt++) {
    if (worker.exitCode !== null) throw new Error(workerLog())
    try { ready = (await fetch(`${origin}/health`)).ok } catch {}
    if (ready) break
    await pause(250)
  }
  assert.ok(ready, workerLog())
  const health = await (await fetch(`${origin}/health`)).json()
  assert.equal(health.status, 'ok')
  assert.equal(health.ok, true)
  assert.equal(health.database.ok, true)
  assert.ok(Number.isFinite(Date.parse(health.database.checkedAt)))
  const document = await fetch(origin)
  assert.equal(document.status, 200)
  for (const path of ['/missing', '/health/extra', '/api', '/api/missing', '/shop/no-such-product']) {
    assert.equal((await fetch(`${origin}${path}`)).status, 404, path)
  }
  console.log('OPS-001 / HTTP-001 passed against emitted local Worker: health, the installed homepage, HTTP and document 404s')

  const post = (path, body, cookie = '') => fetch(origin + path, {
    method: 'POST', redirect: 'manual', headers: { origin, 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body),
  })
  const boot = await post('/auth/bootstrap', { token: setup, displayName: 'Shop owner' })
  assert.equal(boot.status, 303)
  const cookie = boot.headers.getSetCookie().map(value => value.split(';')[0]).join('; ')
  assert.ok(cookie)
  async function command(type, payload) {
    const response = await post('/api/stall/commands', { type, payload }, cookie), value = await response.json()
    assert.ok(response.ok, `${type} failed (${response.status}): ${value.error?.code ?? 'unknown'}`)
    return value.result
  }
  const prepare = (sku, fields = {}) => command('product.prepare', { sku, name: sku, description: '', unitCents: 2400, active: true, ...fields })
  const approve = ({ id, revision }) => command('product.approve', { sku: id, revision })
  const live = '/shop/studio-mug', scheduled = '/shop/scheduled-mug', collection = '/shop?collection=123'
  const literalCollection = '/shop?collection=1e2'
  await approve(await prepare('LIVE-MUG', { details: { handle: 'studio-mug' } }))
  await prepare('DRAFT-MUG')
  const list = await command('collection.save', { handle: '123', title: 'Studio collection', description: '', kind: 'manual', skus: ['LIVE-MUG'] })
  await command('collection.save', { handle: '1e2', title: 'Numbered collection', description: '', kind: 'manual', skus: ['LIVE-MUG'] })
  await command('collection.save', { handle: 'hidden', title: 'Hidden collection', description: '', kind: 'manual', skus: [], published: false })

  async function canonical(path, status, expected, requestOrigin = origin) {
    const response = await fetch(requestOrigin + path)
    assert.equal(response.status, status, path)
    const head = (await response.text()).match(/<head>([\s\S]*?)<\/head>/)?.[1]
    assert.ok(head, path)
    const tags = [...head.matchAll(/<link\b[^>]*\brel="canonical"[^>]*>/g)]
    assert.deepEqual(tags.map(([tag]) => tag.match(/\bhref="([^"]*)"/)?.[1]), expected ? [origin + expected] : [], path)
  }
  async function sitemap(...paths) {
    const response = await fetch(origin + '/sitemap.xml')
    assert.equal(response.status, 200)
    assert.match(response.headers.get('content-type'), /^application\/xml\b/)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    const xml = await response.text()
    assert.match(xml, /<urlset xmlns="http:\/\/www.sitemaps.org\/schemas\/sitemap\/0.9">[\s\S]*<\/urlset>/)
    assert.deepEqual([...xml.matchAll(/<loc>([^<]*)<\/loc>/g)].map(([, url]) => url).sort(), paths.map(path => origin + path).sort())
  }

  const alternateOrigin = `http://localhost:${port}`
  const robots = await fetch(alternateOrigin + '/robots.txt')
  assert.equal(robots.status, 200)
  assert.match(robots.headers.get('content-type'), /^text\/plain\b/)
  assert.ok((await robots.text()).split('\n').includes(`Sitemap: ${origin}/sitemap.xml`))
  for (const path of ['/robots.txt', '/sitemap.xml']) {
    const response = await fetch(origin + path, { method: 'HEAD' })
    assert.equal(response.status, 200)
    assert.equal(await response.text(), '')
  }
  await canonical(live + '?utm_source=example', 200, live, alternateOrigin)
  await canonical(collection + '&sort=name&utm_source=example', 200, collection)
  await canonical(literalCollection + '&sort=name&utm_source=example', 200, literalCollection)
  await canonical(literalCollection + '&collection=123', 200, literalCollection)
  for (const query of ['collection=1e2', 'collection=1e2&collection=123']) {
    const response = await fetch(`${origin}/api/stall/discover?${query}`)
    assert.equal(response.status, 200)
    assert.equal((await response.json()).collection?.handle, '1e2')
  }
  await canonical('/shop?collection=hidden', 200)
  await canonical('/shop/draft-mug', 404)

  const publishAt = Date.now() + 3500
  const pending = await approve(await prepare('SCHEDULED-MUG', { publishAt: new Date(publishAt).toISOString() }))
  await sitemap(live, collection, literalCollection)
  await canonical(scheduled, 404)
  await pause(Math.max(0, publishAt - Date.now()) + 100)
  await sitemap(live, scheduled, collection, literalCollection)
  await canonical(scheduled, 200, scheduled)
  await approve(await prepare('SCHEDULED-MUG', { archived: true, revision: pending.revision }))
  await sitemap(live, collection, literalCollection)
  await canonical(scheduled, 404)
  await command('collection.save', { ...list.value, published: false, revision: list.revision })
  await sitemap(live, literalCollection)
  await canonical(collection, 200)
  console.log('STORE-003 passed against emitted local Worker: canonical HTML, robots, sitemap and live publication and withdrawal')
} finally {
  if (worker) {
    worker.kill('SIGTERM')
    await new Promise(resolve => worker.exitCode !== null ? resolve() : worker.once('exit', resolve))
  }
  if (stockServer.listening) {
    stockServer.closeAllConnections()
    await new Promise(resolve => stockServer.close(resolve))
  }
  await rm(persist, { recursive: true, force: true })
  // wrangler dev keeps its scratch (.wrangler/tmp) beside the config it runs, which here is the emitted Worker; the artifact producer refuses that folder in dist/server, so leave the build output as rer build wrote it.
  await rm('dist/server/.wrangler', { recursive: true, force: true })
}
