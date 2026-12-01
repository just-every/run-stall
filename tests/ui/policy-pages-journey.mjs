import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'
import { execFile, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:net'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { promisify } from 'node:util'

// STORE-003: both browsers use the emitted Worker's real sessions, D1 and routes.
const exec = promisify(execFile)
const persist = await mkdtemp(join(tmpdir(), 'stall-policy-pages-'))
const config = 'dist/server/wrangler.json'
const env = { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false' }
const wrangler = ['node_modules/wrangler/bin/wrangler.js']
let worker, browser
try {
 await exec(process.execPath, [...wrangler, 'd1', 'migrations', 'apply', 'foundation', '--local', '--persist-to', persist, '--config', config], { env })
 const socket = createServer()
 await new Promise(resolve => socket.listen(0, '127.0.0.1', resolve))
 const port = socket.address().port, origin = `http://127.0.0.1:${port}`
 await new Promise(resolve => socket.close(resolve))
 const setup = randomBytes(32).toString('hex')
 const bindings = {
  AUTH_ORIGIN: origin, AUTH_LOCAL: 'true', RER_DEMO: '0', RER_DEV_ORIGIN: '',
  OWNER_EMAIL: 'policy-owner@example.test', SESSION_SECRET: randomBytes(32).toString('hex'), SETUP_TOKEN: setup, MAIL_PROVIDER: 'development',
 }
 worker = spawn(process.execPath, [...wrangler, 'dev', '--local', '--inspector-port', '0', '--ip', '127.0.0.1', '--port', String(port), '--persist-to', persist, '--config', config,
  ...Object.entries(bindings).flatMap(([name, value]) => ['--var', `${name}:${value}`])], { env, stdio: 'ignore' })
 let healthy = false
 for (let attempt = 0; attempt < 120; attempt++) {
  assert.equal(worker.exitCode, null, 'The emitted Worker stopped before readiness.')
  healthy = await fetch(origin + '/health').then(response => response.ok, () => false)
  if (healthy) break
  await pause(250)
 }
 assert.ok(healthy, 'The emitted Worker did not become healthy.')

 browser = await chromium.launch({ headless: true, args: ['--use-mock-keychain', '--password-store=basic'] })
 const staff = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' })
 const boot = await staff.request.post(origin + '/auth/bootstrap', { data: { token: setup, displayName: 'Policy owner' }, headers: { origin }, maxRedirects: 0 })
 assert.equal(boot.status(), 303)
 const desk = await staff.newPage()
 const shoppers = await browser.newContext({ viewport: { width: 390, height: 900 }, reducedMotion: 'reduce' })
 const shop = await shoppers.newPage(), errors = []
 for (const page of [desk, shop]) page.on('pageerror', error => errors.push(error.message))
 const title = 'Shipping from our workshop', text = 'We ship within two business days.'
 const inert = '<img src=x onerror=alert(1)>'
 const policy = origin + '/shop/pages/shipping'
 const footer = shop.getByRole('navigation', { name: 'Footer menu' })

 await desk.goto(origin + '/app')
 await desk.getByRole('checkbox', { name: 'I confirm this owner account is ready to use.' }).check()
 await desk.getByRole('button', { name: 'Finish setup', exact: true }).click()
 await desk.waitForURL(origin + '/app')
 await desk.getByRole('link', { name: 'Collections & search', exact: true }).click()
 await desk.getByRole('button', { name: 'Policies', exact: true }).click()
 await expect(desk.getByRole('button', { name: 'Shipping policy', exact: true })).toHaveAttribute('aria-current', 'true')
 await desk.getByLabel('Policy title').fill(title)
 await desk.getByLabel('Policy text').fill(text + '\n\n' + inert)
 await desk.getByRole('button', { name: 'Save draft', exact: true }).click()
 await expect(desk.getByRole('status').getByText('Draft saved.')).toBeVisible()
 await desk.getByRole('button', { name: 'Preview draft', exact: true }).click()
 const preview = desk.getByRole('region', { name: 'Private draft preview' })
 await expect(preview.getByRole('heading', { name: title })).toBeVisible()
 await expect(preview.getByText(text + ' ' + inert, { exact: true })).toBeVisible()
 assert.equal(await preview.locator('img').count(), 0)
 await desk.setViewportSize({ width: 390, height: 900 })
 assert.ok(await desk.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))

 const draft = await shop.goto(policy + '?preview=1')
 assert.equal(draft.status(), 404)
 assert.ok(!(await draft.text()).includes(title))
 assert.equal((await shoppers.request.get(origin + '/api/stall/policy-pages')).status(), 401)
 await shop.goto(origin + '/shop')
 await expect(footer.getByRole('link', { name: title })).toHaveCount(0)

 // datetime-local normalizes a time with zero seconds to minute precision.
 const scheduledAt = new Date(Date.now() + 15000).toISOString().slice(0, 19).replace(/:00$/, '')
 await desk.getByLabel('Publish at · UTC').fill(scheduledAt)
 await desk.getByRole('button', { name: 'Schedule publication' }).click()
 await expect(desk.getByText('Publication scheduled.', { exact: true })).toBeVisible()
 assert.equal((await shoppers.request.get(policy)).status(), 404)
 const pendingMenus = await (await shoppers.request.get(origin + '/api/stall/menus')).json()
 assert.ok(!pendingMenus.menus.footer.some(item => item.href === '/shop/pages/shipping'))
 await desk.getByLabel('Policy text').fill('Unscheduled draft edits stay private.')
 await desk.getByText('Preview scheduled policy', { exact: true }).click()
 const scheduledPreview = desk.locator('details').filter({ hasText: 'Preview scheduled policy' })
 await expect(scheduledPreview.getByRole('heading', { name: title })).toBeVisible()
 await expect(scheduledPreview.locator('article p')).toContainText(text)
 await expect(scheduledPreview.locator('article p')).not.toContainText('Unscheduled draft edits')

 await expect.poll(async () => (await shoppers.request.get(policy)).status(), { timeout: 25000 }).toBe(200)
 await expect(desk.getByRole('link', { name: 'View live policy' })).toHaveAttribute('href', '/shop/pages/shipping')
 await expect(desk.getByRole('button', { name: 'Cancel schedule' })).toHaveCount(0)
 await expect(desk.getByLabel('Policy text')).toHaveValue('Unscheduled draft edits stay private.')
 const { pages } = await (await staff.request.get(origin + '/api/stall/policy-pages')).json()
 const expiredCancellation = await staff.request.post(origin + '/api/stall/commands', {
  headers: { origin }, data: { type: 'policy.cancel', payload: { slug: 'shipping', revision: pages[0].revision } },
 })
 assert.equal(expiredCancellation.status(), 409)
 await shop.reload()
 await footer.getByRole('link', { name: title, exact: true }).click()
 await shop.waitForURL(policy)
 await expect(shop.getByRole('heading', { name: title, level: 1 })).toBeVisible()
 await expect(shop.locator('article p')).toContainText(text)
 assert.equal(await shop.locator('article img').count(), 0)
 assert.ok(await shop.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
 const live = await shoppers.request.get(policy)
 assert.match(live.headers()['cache-control'], /no-store/)
 assert.ok((await live.text()).includes(text), 'Published policy is present in the HTML response.')
 assert.equal((await shoppers.request.get(origin + '/shop/pages/returns')).status(), 404)

 await desk.getByRole('button', { name: 'Returns policy', exact: true }).click()
 await expect(desk.getByRole('button', { name: 'Returns policy', exact: true })).toHaveAttribute('aria-current', 'true')
 await desk.getByLabel('Policy text').fill('Returns are accepted within 30 days.')
 await desk.getByRole('button', { name: 'Save draft', exact: true }).click()
 await expect(desk.getByText('Draft saved.', { exact: true })).toBeVisible()
 await desk.getByRole('button', { name: 'Publish now', exact: true }).click()
 await expect(desk.getByText('Policy published.', { exact: true })).toBeVisible()
 await shop.reload()
 await footer.getByRole('link', { name: 'Returns policy', exact: true }).click()
 await expect(shop.getByRole('heading', { name: 'Returns policy', level: 1 })).toBeVisible()
 await expect(shop.locator('article p')).toHaveText('Returns are accepted within 30 days.')
 assert.deepEqual(errors, [])
 console.log('STORE-003 policy pages passed: private draft preview, public 404s, scheduled footer publication and independent returns publication.')
} finally {
 await browser?.close()
 if (worker?.exitCode === null && worker.signalCode === null) {
  worker.kill('SIGTERM')
  await new Promise(resolve => worker.once('exit', resolve))
 }
 await rm(persist, { recursive: true, force: true })
 await rm('dist/server/.wrangler', { recursive: true, force: true })
}
