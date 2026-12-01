import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'
import { execFile, spawn } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { volumeStock } from '../api/volume-stock.mjs'
import { solidPng } from '../api/network.mjs'
import { finishCleanup } from '../owned-dev.mjs'

// Run after `rer build`. The emitted Worker owns sessions, migrations and import data.
// Only the external stock desk is simulated; API coverage proves retired source media.
const exec = promisify(execFile), persist = await mkdtemp(join(tmpdir(), 'stall-review-import-'))
const screenshots = resolve(process.env.STALL_SCREENSHOTS ?? './test-results/reviews'), stock = volumeStock(['synthetic-stall-1511'])
stock.setAvailable('synthetic-stall-1511', '12')
let worker, browser, edge, page, journeyError, cleaning, workerError
const pause = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds))
function cleanup() {
  return cleaning ??= (async () => {
    await browser?.close()
    if (worker?.pid && worker.exitCode === null && worker.signalCode === null) {
      const exited = new Promise(resolve => worker.once('exit', resolve))
      worker.kill('SIGTERM')
      let timer
      try {
        if (!await Promise.race([exited.then(() => true), new Promise(resolve => { timer = setTimeout(() => resolve(false), 10000) })])) {
          worker.kill('SIGKILL')
          await exited
        }
      } finally { clearTimeout(timer) }
    }
    if (edge?.listening) { edge.closeAllConnections(); await new Promise((resolve, reject) => edge.close(error => error ? reject(error) : resolve())) }
    await rm(persist, { recursive: true, force: true })
  })()
}
const interrupted = () => { void cleanup().then(() => process.exit(1), () => process.exit(1)) }
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, interrupted)
try {
  await mkdir(screenshots, { recursive: true })
  // Each answer closes its socket: the Worker must never reuse one this server already timed out (keep-alive race).
  edge = createServer(async (incoming, outgoing) => {
    try {
      const options = { method: incoming.method }
      if (incoming.method === 'POST') {
        const chunks = []
        for await (const chunk of incoming) chunks.push(chunk)
        options.body = Buffer.concat(chunks)
      }
      const response = await stock.forward(new Request('https://stock.example.test' + incoming.url, options))
      outgoing.writeHead(response.status, { 'content-type': 'application/json', connection: 'close' }); outgoing.end(await response.text())
    } catch { outgoing.writeHead(502); outgoing.end('Stock edge request refused') }
  })
  await new Promise(resolve => edge.listen(0, '127.0.0.1', resolve))
  const edgeOrigin = `http://127.0.0.1:${edge.address().port}`
  const portSocket = createServer()
  await new Promise(resolve => portSocket.listen(0, '127.0.0.1', resolve))
  const port = portSocket.address().port
  await new Promise(resolve => portSocket.close(resolve))
  const origin = `http://127.0.0.1:${port}`, setup = randomBytes(32).toString('hex')
  const env = { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false' }, config = 'dist/server/wrangler.json'
  await exec(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'd1', 'migrations', 'apply', 'foundation', '--local', '--persist-to', persist, '--config', config], { env })
  const bindings = { AUTH_ORIGIN: origin, AUTH_LOCAL: 'true', RER_DEMO: '0', RER_DEV_ORIGIN: '', OWNER_EMAIL: 'synthetic-stall-1512@example.test', SESSION_SECRET: randomBytes(32).toString('hex'), SETUP_TOKEN: setup, MAIL_PROVIDER: 'development', PIER_ORIGIN: edgeOrigin, PIER_SESSION: 'synthetic-stall-1513', PIER_CUSTOMER_ID: 'shop' }
  const args = ['node_modules/wrangler/bin/wrangler.js', 'dev', '--inspector-port', '0', '--local', '--persist-to', persist, '--ip', '127.0.0.1', '--config', config, '--port', String(port), ...Object.entries(bindings).flatMap(([key, value]) => ['--var', `${key}:${value}`])]
  worker = spawn(process.execPath, args, { env, stdio: ['ignore', 'pipe', 'pipe'] })
  // Runtime output may contain synthetic credentials; consume it without logging it.
  worker.stdout.resume(); worker.stderr.resume(); worker.once('error', error => { workerError = error.code ?? 'spawn' })
  let ready = false
  for (let attempt = 0; attempt < 160; attempt++) {
    assert.ok(!workerError && worker.exitCode === null && worker.signalCode === null, 'The owned emitted Worker stopped before readiness')
    try { ready = (await fetch(origin + '/health')).ok } catch {}
    if (ready) break
    await pause(250)
  }
  assert.ok(ready, 'The emitted Worker did not become healthy')
  let cookie = ''
  async function request(path, { body, method = body === undefined ? 'GET' : 'POST', bytes, mime } = {}) {
    return fetch(origin + path, { method, redirect: 'manual', headers: { origin, ...(cookie ? { cookie } : {}), 'content-type': mime ?? 'application/json' }, ...(bytes ? { body: bytes } : body === undefined ? {} : { body: JSON.stringify(body) }) })
  }
  async function api(path, body, options) {
    const response = await request(path, { body, ...options }), value = await response.json()
    assert.ok(response.ok, `${path} failed (${response.status}): ${value.error?.code ?? 'unknown'}`)
    return value
  }
  const command = async (type, payload) => (await api('/api/stall/commands', { type, payload })).result
  const boot = await request('/auth/bootstrap', { body: { token: setup, displayName: 'Studio owner' } })
  assert.equal(boot.status, 303)
  cookie = boot.headers.getSetCookie().map(value => value.split(';')[0]).join('; ')
  assert.ok(cookie, 'Native owner bootstrap returned no session')
  const media = []
  for (const [index, color] of [[1, [155, 122, 83]], [2, [87, 128, 141]]]) {
    const uploaded = await request('/api/stall/media', { method: 'POST', bytes: solidPng(400, 400, color), mime: 'image/png' })
    assert.equal(uploaded.status, 200)
    media.push({ id: (await uploaded.json()).id, kind: 'image', alt: index === 1 ? 'Studio mug from the front' : 'Studio mug handle and glaze' })
  }
  const sku = 'synthetic-stall-1511'
  const productCSV = 'Handle,Title,Body (HTML),Variant SKU,Variant Price,Published\nstudio-mug,Studio mug,Hand-thrown mug,synthetic-stall-1511,28.00,TRUE\n'
  const productPreview = await api('/api/stall/imports/preview', { csv: productCSV })
  await api('/api/stall/imports/apply', { csv: productCSV, fingerprint: productPreview.fingerprint })
  const importedProduct = (await api('/api/stall/state')).products.find(row => row.id === sku)
  const product = await command('product.prepare', { sku, revision: importedProduct.revision, name: 'Studio mug', description: 'Hand-thrown mug', unitCents: 2800, active: true, details: { handle: 'studio-mug', media } })
  await command('product.approve', { sku, revision: product.revision })
  const native = await api('/api/stall/reviews', { productId: sku, rating: 4, title: 'Native review', body: 'Already here', reviewerName: 'Native shopper', date: '2024-01-01T00:00:00Z' })
  const publicReviews = async () => {
    const response = await fetch(origin + '/api/stall/reviews?handle=studio-mug')
    assert.equal(response.status, 200)
    return response.json()
  }
  const initial = await publicReviews()
  assert.equal(initial.reviews.length, 1)
  assert.equal(initial.reviews[0].id, native.id)

  browser = await chromium.launch({ ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}), headless: true, args: ['--no-sandbox', '--use-mock-keychain', '--password-store=basic'] })
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' })
  await context.addCookies(cookie.split('; ').map(value => {
    const split = value.indexOf('=')
    return { name: value.slice(0, split), value: value.slice(split + 1), url: origin, httpOnly: true, sameSite: 'Lax' }
  }))
  page = await context.newPage(); const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto(origin + '/app')
  await page.getByRole('checkbox', { name: 'I confirm this owner account is ready to use.' }).check()
  await page.getByRole('button', { name: 'Finish setup', exact: true }).click()
  await page.waitForURL(origin + '/app')

  async function capture(label, target, assertions = async () => {}) {
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 1000 })
      await assertions(width)
      await target.scrollIntoViewIfNeeded()
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${label} overflows at ${width}`)
      await target.screenshot({ path: join(screenshots, `${label}-${width}.png`) })
    }
  }
  async function tooltipProof(control, label) {
    const tooltip = page.getByRole('tooltip', { name: label, exact: true })
    await page.mouse.move(0, 0); await control.evaluate(element => element.blur())
    await expect(tooltip).toBeHidden()
    const started = Date.now()
    await control.hover()
    assert.equal(await tooltip.isVisible(), false, `${label} hover waits before appearing`)
    await expect(tooltip).toBeVisible({ timeout: 1500 })
    assert.ok(Date.now() - started >= 250, `${label} follows the shared hover delay`)
    await page.keyboard.press('Escape'); await page.mouse.move(0, 0)
    await expect(tooltip).toBeHidden()
    await control.evaluate(element => element.blur()); await control.focus()
    assert.equal(await tooltip.isVisible(), true, `${label} focus reveals the tooltip immediately`)
    await page.keyboard.press('Escape'); await control.evaluate(element => element.blur())
  }
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 1000 })
    await tooltipProof(page.getByRole('button', { name: 'Account menu for Studio owner', exact: true }), 'Account menu')
  }
  await page.getByRole('navigation', { name: 'Shop desk', exact: true }).getByRole('link', { name: 'Move in', exact: true }).click()
  const moveIn = page.locator('#move-in')
  const wooCSV = await readFile(new URL('../../fixtures/woocommerce-products.csv', import.meta.url))
  const wooUpload = moveIn.getByLabel('Choose a CSV file', { exact: true })
  const wooDryRun = moveIn.getByRole('button', { name: 'Run dry run', exact: true })
  await wooUpload.setInputFiles({ name: 'wc-product-export.csv', mimeType: 'text/csv', buffer: wooCSV })
  await wooDryRun.click()
  await moveIn.getByText('WooCommerce field coverage', { exact: true }).click()
  await expect(moveIn.getByText(/^“Images” stays in the original CSV/)).toBeVisible()
  const wooApply = moveIn.getByRole('button', { name: 'Apply reviewed import', exact: true })
  await expect(wooApply).toBeDisabled()
  await moveIn.getByRole('checkbox', { name: /^Exclude the 9 rejected CSV rows/ }).check()
  await wooApply.click()
  await expect(moveIn.getByRole('button', { name: 'Resume apply', exact: true })).toBeEnabled()
  await page.reload()
  const wooJobRow = moveIn.getByRole('row').filter({ hasText: 'stall-woocommerce-products-v1:woocommerce-products:' })
  await wooJobRow.getByRole('button', { name: 'View', exact: true }).click()
  const wooResume = moveIn.getByRole('button', { name: 'Resume apply from retained source', exact: true })
  await wooResume.click()
  await expect(wooJobRow).toContainText('20 / 21')
  await wooResume.click()
  await expect(wooJobRow).toContainText('Completed')
  const downloadPending = page.waitForEvent('download')
  await moveIn.getByRole('button', { name: 'Download original WooCommerce CSV', exact: true }).click()
  const download = await downloadPending
  assert.deepEqual(await readFile(await download.path()), wooCSV)
  const importedMug = (await api('/api/stall/state')).products.find(row => row.id === 'WC-MUG-ESP')
  assert.equal(importedMug.value.name, 'Café mug, "Lagoon"')
  assert.equal(importedMug.value.active, false)
  await wooUpload.setInputFiles({ name: 'wc-product-export.csv', mimeType: 'text/csv', buffer: wooCSV })
  await wooDryRun.click()
  await expect(moveIn.getByText(/This file already has a reviewed import in this namespace/)).toBeVisible()
  await expect(wooJobRow).toHaveCount(1)
  await expect(moveIn.getByRole('button', { name: 'Download original WooCommerce CSV', exact: true })).toBeVisible()
  const wooJob = (await api('/api/stall/imports')).jobs.find(job => job.mappingVersion === 'stall-woocommerce-products-v1')
  let undoneWooJob = await api(`/api/stall/imports/${wooJob.id}/undo`, {})
  if (undoneWooJob.state === 'undoing') undoneWooJob = await api(`/api/stall/imports/${wooJob.id}/undo`, {})
  assert.equal(undoneWooJob.state, 'undone')
  console.log('MIGRATE-004 emitted Worker journey passed: upload, coverage, review, journal resume, byte-exact download and replay.')


  const redirects = page.getByRole('region', { name: 'Import Shopify redirects', exact: true })
  const oldPaths = ['/products/old-studio-mug', '/shop/previous-studio-mug']
  const redirectCsv = [
    'Redirect from,Redirect to',
    oldPaths[0] + '/,/products/studio-mug',
    oldPaths[1] + ',/shop/studio-mug',
    '/products/missing,/shop/missing',
  ].join('\n')
  const previewRedirect = redirects.getByRole('button', { name: 'Preview redirects', exact: true })
  const applyRedirect = redirects.getByRole('button', { name: 'Apply reviewed redirects', exact: true })
  const reader = redirects.getByLabel('Shopify redirects CSV file')
  const redirectSource = redirects.getByLabel('Redirects CSV source')
  async function submitRedirects(action, button) {
    const [response] = await Promise.all([
      page.waitForResponse(response => new URL(response.url()).pathname === `/api/stall/imports/redirects/${action}` && response.request().method() === 'POST'),
      button.click(),
    ])
    assert.equal(response.status(), 200, `Shopify redirects ${action} must succeed`)
    return response.json()
  }
  await reader.setInputFiles({ name: 'redirects.csv', mimeType: 'text/csv', buffer: Buffer.from(redirectCsv) })
  await expect(redirectSource).toHaveValue(redirectCsv)
  assert.deepEqual((await submitRedirects('preview', previewRedirect)).counts, { ready: 2, unchanged: 0, errors: 1 })
  await expect(redirects.getByText('2 ready · 0 already applied · 1 rejected')).toBeVisible()
  const mugRedirect = redirects.getByRole('row').filter({ hasText: 'Stored as ' + oldPaths[0] })
  await expect(mugRedirect).toContainText(oldPaths[0] + '/')
  await expect(mugRedirect).toContainText('/products/studio-mug')
  await expect(mugRedirect).toContainText('Published URL /shop/studio-mug')
  await expect(redirects.getByRole('row').filter({ hasText: '/products/missing' })).toContainText('Choose a published Stall product')
  await reader.setInputFiles({ name: 'invalid.csv', mimeType: 'text/csv', buffer: Buffer.of(0xff) })
  await expect(redirects.getByText('Choose a CSV encoded in UTF-8.')).toBeVisible()
  await expect(redirectSource).toHaveValue(redirectCsv)
  await expect(applyRedirect).toBeDisabled()
  await redirects.getByRole('checkbox', { name: 'Skip the rejected rows and apply the valid redirects.' }).check()
  assert.deepEqual(await submitRedirects('apply', applyRedirect), { added: 2, unchanged: 0, rejected: 1 })
  await expect(redirects.getByText('Redirects applied. Added 2 · Already applied 0.')).toBeVisible()
  await reader.setInputFiles({ name: 'redirects.csv', mimeType: 'text/csv', buffer: Buffer.from(redirectCsv) })
  assert.deepEqual((await submitRedirects('preview', previewRedirect)).counts, { ready: 0, unchanged: 2, errors: 1 })
  await expect(redirects.getByText('0 ready · 2 already applied · 1 rejected')).toBeVisible()
  await expect(applyRedirect).toBeDisabled()
  await redirects.getByRole('checkbox', { name: 'Skip the rejected rows and apply the valid redirects.' }).check()
  assert.deepEqual(await submitRedirects('apply', applyRedirect), { added: 0, unchanged: 2, rejected: 1 })
  await expect(redirects.getByText('Redirects applied. Added 0 · Already applied 2.')).toBeVisible()
  for (const path of oldPaths) {
    const first = await fetch(origin + path, { redirect: 'manual' })
    assert.equal(first.status, 301, path)
    assert.equal(first.headers.get('location'), '/shop/studio-mug')
    const destination = await fetch(origin + first.headers.get('location'), { redirect: 'manual' })
    assert.equal(destination.status, 200, path + ' follows exactly one redirect')
    assert.match(await destination.text(), /Studio mug/)
  }
  assert.equal((await fetch(origin + '/products/missing', { redirect: 'manual' })).status, 404)
  console.log('MIGRATE-001 emitted Worker journey passed: reviewed redirect CSV and one hop to the published listing')

  const desk = page.getByRole('region', { name: 'Bring your reviews', exact: true })
  await desk.getByRole('heading', { name: 'Bring your reviews', exact: true }).waitFor()
  await desk.getByText('No review imports yet.', { exact: true }).waitFor()
  await expect(desk.getByRole('status', { name: '' }).filter({ hasText: 'Showing 0 of 0 review imports.' })).toBeVisible()
  const source = desk.getByLabel('Review source', { exact: true })
  const upload = desk.getByLabel('Choose a review CSV file', { exact: true })
  const run = desk.getByRole('button', { name: 'Run review dry run', exact: true })
  const apply = desk.getByRole('button', { name: 'Apply reviewed reviews', exact: true })
  const approval = desk.getByRole('checkbox', { name: /^I reviewed these rows, product matches and exclusions/ })
  const definitions = label => desk.locator('.st-counts > div').filter({ has: page.locator('dt', { hasText: new RegExp(`^${label}$`) }) }).locator('dd')
  const previewResponse = () => page.waitForResponse(response => new URL(response.url()).pathname === '/api/stall/review-imports/preview' && response.request().method() === 'POST')
  async function dryRun(action) {
    const pending = previewResponse()
    await action()
    const response = await pending
    assert.ok(response.ok(), `Review dry run failed (${response.status()})`)
    await expect(run).toBeEnabled()
    return response.json()
  }
  const imports = []
  const sources = [
    { id: 'judge-me', label: 'Judge.me', fixture: './fixtures/reviews-judge.csv', lead: 'Morning favourite', second: 'Solid everyday cup', orphan: 'Old collection', date: '2026-09-17', reply: 'Thank you for sharing.', verified: true },
    { id: 'yotpo', label: 'Yotpo', fixture: './fixtures/reviews-yotpo.csv', lead: 'Excellent glaze', second: 'Nice size', orphan: 'From the archive', date: '2026-09-20T09:30:00Z', reply: 'Thank you for the photo.', verified: true },
  ]
  for (const item of sources) {
    // Preserve the published fixture columns and multiline content. Media copying is
    // exercised by the API suite with a bounded external edge, never a live website.
    const csv = (await readFile(item.fixture, 'utf8')).replaceAll('https://reviews.example.test/photo.png', '')
    await source.selectOption(item.id)
    await upload.setInputFiles({ name: item.fixture.split('/').at(-1), mimeType: 'text/csv', buffer: Buffer.from(csv) })
    await expect(desk.getByRole('textbox', { name: 'Review CSV source', exact: true })).toHaveValue(csv)
    const before = await publicReviews()
    let preview = await dryRun(() => run.click())
    assert.deepEqual(preview.counts, { total: 3, mapped: 1, orphans: 2, duplicates: 0 })
    assert.deepEqual(await publicReviews(), before, 'A dry run leaves public reviews unchanged')
    await expect(apply).toBeDisabled(); await expect(approval).toBeDisabled()
    const row = title => desk.getByRole('article').filter({ has: page.getByRole('heading', { name: title, exact: true }) })
    await capture(`MIGRATE-007-${item.id}-dry-run`, desk, async () => {
      await source.focus(); await page.keyboard.press('Tab'); await expect(upload).toBeFocused()
      await page.keyboard.press('Tab'); await expect(desk.getByRole('textbox', { name: 'Review CSV source', exact: true })).toBeFocused()
      await page.keyboard.press('Tab'); await expect(run).toBeFocused()
      await expect(row(item.lead).locator('time')).toHaveAttribute('datetime', item.date)
      await expect(row(item.second).getByText('Needs a product', { exact: true })).toBeVisible()
      await expect(row(item.orphan).getByText('Needs a product', { exact: true })).toBeVisible()
      await expect(row(item.orphan).getByText('Kept private', { exact: false })).toBeVisible()
      await expect(desk.getByText('Columns that will be skipped', { exact: false })).toBeVisible()
      await expect(definitions('Orphans')).toHaveText('2')
    })
    const secondRow = preview.rows.find(entry => entry.title === item.second).row
    preview = await dryRun(() => desk.getByRole('combobox', { name: `Product for CSV row ${secondRow}`, exact: true }).selectOption(sku))
    assert.deepEqual(preview.counts, { total: 3, mapped: 2, orphans: 1, duplicates: 0 })
    await expect(approval).toBeDisabled()
    const orphanRow = preview.rows.find(entry => entry.title === item.orphan).row
    preview = await dryRun(() => desk.getByRole('checkbox', { name: `Exclude CSV row ${orphanRow} from this import.`, exact: true }).check())
    await expect(approval).toBeEnabled(); await expect(approval).not.toBeChecked()
    await expect(apply).toBeDisabled()
    await approval.check()
    await capture(`MIGRATE-007-${item.id}-reviewed`, desk, async () => {
      await expect(approval).toBeChecked(); await expect(apply).toBeEnabled()
      await expect(row(item.lead).getByText(item.verified ? `Verified purchase claimed by ${item.label}` : 'No verified purchase claim', { exact: true })).toBeVisible()
    })
    const applying = page.waitForResponse(response => new URL(response.url()).pathname === '/api/stall/review-imports/apply' && response.request().method() === 'POST')
    await apply.click()
    const applied = await applying
    assert.ok(applied.ok(), `Review import failed (${applied.status()})`)
    const job = await applied.json()
    imports.push({ ...item, job })
    await desk.getByText(`Imported 2 reviews from ${item.label}.`, { exact: true }).waitFor()
    const after = await publicReviews(), lead = after.reviews.find(review => review.title === item.lead)
    assert.equal(after.reviews.length, before.reviews.length + 2)
    assert.equal(lead.source, item.id); assert.equal(lead.imported, true)
    assert.equal(lead.sourceVerified, item.verified); assert.equal(lead.verifiedPurchase, false)
    assert.equal(lead.date, item.date); assert.equal(lead.reply, item.reply)
    assert.ok(!after.reviews.some(review => review.title === item.orphan), 'An excluded orphan is never published')
    if (item.id === 'judge-me') assert.equal(after.reviews.find(review => review.title === item.second).body, 'A useful size.\nThe colour matches our kitchen.')
    preview = await dryRun(() => run.click())
    assert.deepEqual(preview.counts, { total: 3, mapped: 0, orphans: 1, duplicates: 2 })
    await capture(`MIGRATE-007-${item.id}-duplicates`, desk, async () => {
      await expect(row(item.lead).getByText('Duplicate', { exact: true })).toBeVisible()
      await expect(row(item.second).getByText('Duplicate', { exact: true })).toBeVisible()
      await expect(apply).toBeDisabled(); await expect(approval).toBeDisabled()
      await expect(definitions('Duplicates')).toHaveText('2')
    })
    assert.deepEqual(await publicReviews(), after, 'Duplicate dry run preserves every review')
    await expect(desk.getByText(`Showing ${imports.length} of ${imports.length} review imports.`, { exact: true })).toBeVisible()
  }

  const all = await publicReviews()
  assert.equal(all.reviews.length, 5)
  assert.ok(all.reviews.every(review => review.verifiedPurchase === false))
  async function productDocument() {
    const response = await fetch(origin + '/shop/studio-mug'), html = await response.text()
    assert.equal(response.status, 200)
    const scripts = [...html.matchAll(/<script\b[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)].map(match => JSON.parse(match[1]))
    const structured = scripts.find(value => value['@type'] === 'Product')
    assert.ok(structured, 'Native product HTML emits Product structured data')
    return { html, structured }
  }
  const { html, structured } = await productDocument()
  assert.ok(html.includes('Imported from Judge.me') && html.includes('Imported from Yotpo'), 'Imported labels are emitted in the initial product HTML')
  assert.equal(structured.sku, sku)
  assert.equal(structured.aggregateRating['@type'], 'AggregateRating')
  assert.equal(structured.aggregateRating.reviewCount, all.reviews.length)
  assert.equal(structured.aggregateRating.ratingValue, all.aggregate.ratingValue)
  assert.equal(structured.review.length, all.reviews.length)
  for (const item of sources) {
    const review = structured.review.find(review => review.name === item.lead)
    assert.equal(review['@type'], 'Review'); assert.equal(review.datePublished, item.date)
    assert.equal(review.reviewRating.ratingValue, 5)
  }
  await page.goto(origin + '/shop/studio-mug')
  const reviews = page.locator('section.st-store-panel').filter({ has: page.getByRole('heading', { name: 'Customer reviews', exact: true }) })
  await capture('MIGRATE-007-imported-product', page.locator('main'), async () => {
    for (const item of sources) {
      const review = reviews.getByRole('article').filter({ has: page.getByRole('heading', { name: item.lead, exact: true }) })
      await expect(review.getByText(`Imported from ${item.label}${item.verified ? ` · Verified by ${item.label}` : ''}`, { exact: true })).toBeVisible()
      await expect(review.locator('time')).toHaveAttribute('datetime', item.date)
      await expect(review.getByText(item.reply, { exact: true })).toBeVisible()
    }
    await expect(reviews.getByText('Merchant-entered review', { exact: true })).toBeVisible()
    await expect(reviews.getByText('Already here', { exact: true })).toBeVisible()
    await expect(reviews.getByText('Verified purchase', { exact: true })).toHaveCount(0)
    const thumbnail = page.getByRole('button', { name: 'Show image 2: Studio mug handle and glaze', exact: true })
    await tooltipProof(thumbnail, 'Show image 2')
    await thumbnail.click()
    await expect(page.locator('.st-gallery > img')).toHaveAttribute('alt', 'Studio mug handle and glaze')
  })

  await page.goto(origin + '/app#move-in')
  await desk.getByRole('heading', { name: 'Bring your reviews', exact: true }).waitFor()
  for (const item of imports) {
    const history = desk.getByRole('article').filter({ has: page.getByRole('heading', { name: `${item.label} · 2 reviews`, exact: true }) })
    await history.getByRole('button', { name: /^Review undo/ }).click()
    const dialog = page.getByRole('dialog', { name: 'Undo this review import?', exact: true })
    const before = await publicReviews()
    await capture(`MIGRATE-007-${item.id}-undo-confirmation`, dialog, async () => {
      await expect(dialog.getByText(/Existing reviews from other imports remain/)).toBeVisible()
    })
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
    assert.deepEqual(await publicReviews(), before, 'Canceling undo preserves all reviews')
    await history.getByRole('button', { name: /^Review undo/ }).click()
    const undoing = page.waitForResponse(response => new URL(response.url()).pathname === `/api/stall/review-imports/${item.job.id}/undo`)
    await dialog.getByRole('button', { name: 'Undo review import', exact: true }).click()
    const undone = await undoing
    assert.ok(undone.ok(), `Review undo failed (${undone.status()})`)
    await expect(dialog).toBeHidden()
    await expect(history.getByRole('button', { name: /^Review undo/ })).toHaveCount(0)
    const remaining = await publicReviews()
    assert.deepEqual(remaining.reviews, before.reviews.filter(review => review.source !== item.id), 'Undo removes only the selected import')
    assert.deepEqual(remaining.reviews.find(review => review.id === native.id), initial.reviews[0], 'Undo preserves the original native review')
    await capture(`MIGRATE-007-${item.id}-undone`, desk, async () => {
      await expect(history.getByText('Undone', { exact: true })).toBeVisible()
    })
  }
  await page.goto(origin + '/shop/studio-mug')
  await capture('MIGRATE-007-native-review-preserved', reviews, async () => {
    await expect(reviews.getByRole('heading', { name: 'Native review', exact: true })).toBeVisible()
    await expect(reviews.getByRole('article')).toHaveCount(1)
    await expect(reviews.locator('time')).toHaveAttribute('datetime', '2024-01-01T00:00:00.000Z')
  })
  const hostile = '<img id=synthetic-stall-1521 src=x onerror=globalThis.x=1>'
  const hostileInput = { source: 'judge-me', csv: 'product_handle,rating,title,body,reviewer_name,reply,review_date\n' + ['studio-mug', 2, hostile, hostile, hostile, hostile, '2024-05-06'].join(',') + '\n' }
  const hostilePreview = await api('/api/stall/review-imports/preview', hostileInput)
  await api('/api/stall/review-imports/apply', { ...hostileInput, fingerprint: hostilePreview.fingerprint })
  await page.goto(origin + '/shop/studio-mug')
  await capture('MIGRATE-007-hostile-review-inert', reviews, async () => {
    const review = reviews.getByRole('article').filter({ has: page.getByRole('heading', { name: hostile, exact: true }) })
    await expect(review).toBeVisible()
    assert.equal(await review.textContent().then(text => text.split(hostile).length - 1), 4, 'Title, body, display name and reply stay literal')
    await expect(page.locator('#synthetic-stall-1521')).toHaveCount(0)
    assert.equal(await page.evaluate(() => globalThis.x), undefined)
  })
  for (let index = 0; index < 100; index++) {
    const input = { source: 'shopify', csv: 'id,product_handle,rating,body,created_at\nsynthetic-stall-ui-history-' + index + ',studio-mug,3,History window review,2024-06-07\n' }
    const preview = await api('/api/stall/review-imports/preview', input)
    await api('/api/stall/review-imports/apply', { ...input, fingerprint: preview.fingerprint })
  }
  await page.goto(origin + '/app#move-in')
  const historyCount = desk.getByText('Showing 100 of 103 review imports.', { exact: true })
  const older = desk.getByRole('button', { name: 'Show older review imports', exact: true })
  await capture('MIGRATE-007-history-count', historyCount, async () => {
    await expect(historyCount).toBeVisible(); await expect(older).toBeVisible()
  })
  await capture('MIGRATE-007-history-older-control', older)
  await older.click()
  await capture('MIGRATE-007-history-complete', desk.getByText('Showing 103 of 103 review imports.', { exact: true }), async () => {
    await expect(older).toHaveCount(0)
    for (const item of imports) await expect(desk.getByRole('heading', { name: `${item.label} · 2 reviews`, exact: true })).toBeVisible()
  })
  const productImport = page.locator('#move-in')
  const picker = productImport.getByLabel('Choose a CSV file', { exact: true })
  const fixture = await readFile(new URL('../../fixtures/squarespace-products.csv', import.meta.url), 'utf8')
  const squarespaceCSV = { name: 'squarespace-products.csv', mimeType: 'text/csv', buffer: Buffer.from('\uFEFF' + fixture.replaceAll('\n', '\r\n')) }
  const productDryRun = productImport.getByRole('button', { name: 'Run dry run', exact: true })
  const productApply = productImport.getByRole('button', { name: 'Apply reviewed import', exact: true })
  const exclusions = productImport.getByRole('checkbox', { name: /^Exclude the 8 rejected CSV rows/ })
  await picker.setInputFiles(squarespaceCSV)
  await productImport.getByLabel(/^Source namespace/).fill('studio:browser')
  await productDryRun.click()
  await expect(exclusions).toBeVisible()
  await expect(productApply).toBeDisabled()
  await exclusions.check()
  await picker.setInputFiles({ name: 'invalid.csv', mimeType: 'text/csv', buffer: Buffer.from([0xff]) })
  await expect(productImport.getByRole('alert').filter({ hasText: 'Choose a UTF-8 CSV file' })).toBeVisible()
  await expect(productApply).toHaveCount(0)
  await picker.setInputFiles(squarespaceCSV)
  await productDryRun.click()
  await expect(productImport.getByText(/Populated columns kept only.*Hosted Image URLs/)).toBeVisible()
  await exclusions.check()
  await productApply.click()
  await expect(productImport.getByRole('button', { name: 'Resume apply', exact: true })).toBeVisible()
  await page.reload()
  await picker.setInputFiles(squarespaceCSV)
  await productImport.getByLabel(/^Source namespace/).fill('studio:browser')
  await productDryRun.click()
  await expect(productImport.getByText(/This file already has an import job/)).toBeVisible()
  await productImport.getByRole('button', { name: 'Resume apply from retained source', exact: true }).click()
  await expect(productImport.getByText('Import completed.', { exact: true })).toBeVisible()
  await capture('MIGRATE-002-squarespace-history', productImport.getByRole('region', { name: 'Source coverage' }))
  const staged = (await api('/api/stall/state')).products.filter(item => item.id.startsWith('SQ-'))
  assert.equal(staged.length, 10)
  assert.ok(staged.every(item => !item.value.active))
  const previousRating = (await productDocument()).structured.aggregateRating
  const purchaseReview = 'The mug feels balanced and the glaze is beautiful.'
  await command('shipping.configure', { shippingCents: 0 })
  const order = await command('order.manual', {
    idempotencyKey: randomUUID(), customerEmail: bindings.OWNER_EMAIL, name: 'Studio shopper',
    address: { line1: '1 Studio Lane', city: 'Austin', state: 'TX', postal_code: '78702', country: 'US' },
    lines: [{ sku, quantity: 1 }], expectedTotalCents: 2800, amountCents: 2800, method: 'cash', receivedOn: '2025-01-01',
  })
  const prepared = await command('shipment.prepare', { orderId: order.id, revision: order.revision, reference: 'review-journey-shipment' })
  await command('shipment.approve', { orderId: order.id, revision: prepared.revision })
  const input = { orderId: order.id, sku, rating: 5, body: purchaseReview, reviewerName: 'Studio shopper' }
  await page.goto(origin + '/order')
  await page.getByText('Write a review for Studio mug', { exact: true }).click()
  await page.getByLabel('Star rating', { exact: true }).selectOption('5')
  await page.getByLabel('Public display name (optional)', { exact: true }).fill(input.reviewerName)
  await page.getByLabel('Written review', { exact: true }).fill(input.body)
  await capture('REVIEWS-001-order-history', page.getByRole('article', { name: `Order ${order.id}` }))
  await page.getByRole('button', { name: 'Submit review', exact: true }).click()
  await expect(page.getByText('Review submitted and awaiting moderation.', { exact: false })).toBeVisible()
  const duplicate = await request('/api/stall/account/reviews', { body: input })
  assert.equal(duplicate.status, 409)
  assert.equal((await duplicate.json()).error.code, 'REVIEW_DUPLICATE')
  const pendingProduct = await productDocument()
  assert.ok(!pendingProduct.html.includes(purchaseReview))
  assert.deepEqual(pendingProduct.structured.aggregateRating, previousRating)

  await page.goto(origin + '/app#reviews')
  await expect(page.getByRole('heading', { name: 'Review moderation', exact: true })).toBeVisible()
  const awaiting = page.getByRole('article').filter({ hasText: purchaseReview })
  await capture('REVIEWS-001-moderation', awaiting)
  await awaiting.getByRole('button', { name: 'Publish review', exact: true }).click()
  await expect(page.getByText('Review approved.', { exact: true })).toBeVisible()
  const publishedProduct = await productDocument()
  assert.match(publishedProduct.html, /<span class="st-badge">Verified purchase<\/span>/)
  const { aggregateRating, review } = publishedProduct.structured
  assert.equal(aggregateRating.reviewCount, previousRating.reviewCount + 1)
  assert.equal(aggregateRating.ratingValue, (await publicReviews()).aggregate.ratingValue)
  assert.ok(aggregateRating.ratingValue > previousRating.ratingValue)
  assert.equal(review.find(row => row.reviewBody === purchaseReview).reviewRating.ratingValue, 5)
  await page.goto(origin + '/shop/studio-mug')
  const verified = reviews.getByRole('article').filter({ hasText: purchaseReview })
  await capture('REVIEWS-001-verified-review', verified, async () => {
    await expect(verified.getByText('Verified purchase', { exact: true })).toBeVisible()
  })
  await page.goto(origin + '/order')
  await expect(page.getByText('Your review is approved.', { exact: false })).toBeVisible()
  assert.deepEqual(errors, [])
  console.log('PASS MIGRATE-002: Squarespace file upload, invalid replacement clears review, explicit exclusions, exact retained-source resume, replay and journal coverage.')
  console.log('PASS MIGRATE-007: emitted Worker, native sessions and public uploads, both CSV dry runs, explicit remap and orphan exclusion, reviewed apply, original dates and replies, source claims without native purchase verification, public Product, Review and AggregateRating data, duplicate rerun and scoped undo at 1440 and 390. Browser CSV uploads omit source photos; API coverage proves media copying after source retirement.')
  console.log('PASS REVIEWS-001: order history submission, private pending review, staff approval, verified purchase badge and updated Product JSON-LD at 1440 and 390.')
} catch (error) { journeyError = error; if (page) { console.log('Review journey failure at ' + new URL(page.url()).pathname + new URL(page.url()).hash); console.log(await page.locator('main select').evaluateAll(elements => elements.map(element => ({ label: element.labels?.[0]?.textContent, name: element.getAttribute('aria-label') })))); await page.screenshot({ path: join(screenshots, 'failure.png'), fullPage: true }).catch(() => {}) } throw error }
finally { try { await finishCleanup(cleanup, journeyError) } finally { for (const signal of ['SIGINT', 'SIGTERM']) process.off(signal, interrupted) } }
