import {queuedEntrypoint} from '@runeditrun/rer/queued-entry';
const queued=await queuedEntrypoint(import.meta.url,'verify:runtime');if(queued!==null)process.exit(queued);
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const socket = createServer()
await new Promise(resolve => socket.listen(0, '127.0.0.1', resolve))
const port = socket.address().port
await new Promise(resolve => socket.close(resolve))
// The installed homepage reads the claim state from D1: run the emitted Worker
// on its own migrated store, never the checkout's local data.
const persist = await mkdtemp(join(tmpdir(), 'foundation-runtime-'))
let worker
try {
  const migration = spawn(process.execPath, [
    'node_modules/wrangler/bin/wrangler.js', 'd1', 'migrations', 'apply', 'foundation',
    '--local', '--persist-to', persist, '--config', 'dist/server/wrangler.json',
  ], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false' } })
  // Wrangler redraws its status table after each migration. Drain it without
  // buffering the full output, and keep both diagnostic tails for failures.
  const tailLength = 16_384
  let migrationOutput = '', migrationError = ''
  migration.stdout.setEncoding('utf8').on('data', chunk => {
    migrationOutput = (migrationOutput + chunk).slice(-tailLength)
  })
  migration.stderr.setEncoding('utf8').on('data', chunk => {
    migrationError = (migrationError + chunk).slice(-tailLength)
  })
  const [status, signal] = await once(migration, 'close')
  if (status !== 0) {
    const reason = signal ? `signal ${signal}` : `exit ${status}`
    throw new Error(`Local D1 migration failed (${reason}).
${migrationOutput.trimEnd()}
${migrationError.trimEnd()}`)
  }
  worker = spawn(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'dev', '--inspector-port', '0', '--local', '--persist-to', persist, '--ip', '127.0.0.1', '--config', 'dist/server/wrangler.json', '--port', String(port)], { stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  worker.stdout.on('data', chunk => { output += chunk })
  worker.stderr.on('data', chunk => { output += chunk })
  const origin = `http://127.0.0.1:${port}`
  let ready = false
  for (let attempt = 0; attempt < 120; attempt++) {
    if (worker.exitCode !== null) throw new Error(output)
    try { ready = (await fetch(`${origin}/health`)).ok } catch {}
    if (ready) break
    await new Promise(resolve => setTimeout(resolve, 250))
  }
  assert.ok(ready, output)
  const health = await (await fetch(`${origin}/health`)).json()
  assert.equal(health.status, 'ok')
  assert.equal(health.ok, true)
  assert.equal(health.database.ok, true)
  assert.ok(Number.isFinite(Date.parse(health.database.checkedAt)))
  const document = await fetch(origin)
  assert.equal(document.status, 200)
  const invoice = await fetch(origin + '/invoice')
  assert.equal(invoice.status, 200)
  assert.match(invoice.headers.get('cache-control') ?? '', /no-store/)
  assert.equal(invoice.headers.get('x-robots-tag'), 'noindex, nofollow')
  assert.equal(invoice.headers.get('referrer-policy'), 'no-referrer')
  for (const path of ['/missing', '/health/extra', '/api', '/api/missing', '/shop/no-such-product']) {
    assert.equal((await fetch(`${origin}${path}`)).status, 404, path)
  }
  console.log('OPS-001 / HTTP-001 passed against emitted local Worker: health, the installed homepage, HTTP and document 404s')
} finally {
  if (worker) {
    worker.kill('SIGTERM')
    await new Promise(resolve => worker.exitCode !== null ? resolve() : worker.once('exit', resolve))
  }
  await rm(persist, { recursive: true, force: true })
  // wrangler dev keeps its scratch (.wrangler/tmp) beside the config it runs, which here is the emitted Worker; the artifact producer refuses that folder in dist/server, so leave the build output as rer build wrote it.
  await rm('dist/server/.wrangler', { recursive: true, force: true })
}
