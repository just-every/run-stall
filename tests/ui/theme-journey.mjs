import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { chromium, expect } from '@playwright/test'
import { volumeStock } from '../api/volume-stock.mjs'

const exec = promisify(execFile)
const stock = volumeStock(['THEME-MUG'])
const product = 'Kiln mug', productPath = '/shop/kiln-mug'
const wrangler = 'node_modules/wrangler/bin/wrangler.js', config = 'dist/server/wrangler.json'
const env = { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false' }
const persist = await mkdtemp(join(tmpdir(), 'stall-theme-'))
const stockEdge = createServer(async (incoming, outgoing) => {
  try {
    assert.equal(incoming.method, 'GET')
    const response = await stock.forward(new Request('https://stock.example.test' + incoming.url))
    outgoing.writeHead(response.status, { 'content-type': 'application/json' })
    outgoing.end(await response.text())
  } catch { outgoing.writeHead(502).end() }
})

let browser, worker
try {
  // Exercise the emitted application with native auth and migrated D1. Only stock is simulated.
  await new Promise(done => stockEdge.listen(0, '127.0.0.1', done))
  const socket = createServer()
  await new Promise(done => socket.listen(0, '127.0.0.1', done))
  const { port } = socket.address()
  await new Promise(done => socket.close(done))
  const origin = `http://127.0.0.1:${port}`
  const setup = randomBytes(32).toString('hex')
  const bindings = {
    AUTH_ORIGIN: origin, AUTH_LOCAL: 'true', OWNER_EMAIL: 'theme-owner@example.test',
    SESSION_SECRET: randomBytes(32).toString('hex'), SETUP_TOKEN: setup, MAIL_PROVIDER: 'development',
    PIER_ORIGIN: `http://127.0.0.1:${stockEdge.address().port}`, PIER_SESSION: 'test-stock-network-edge', PIER_CUSTOMER_ID: 'shop',
  }
  await exec(process.execPath, [wrangler, 'd1', 'migrations', 'apply', 'foundation', '--local', '--persist-to', persist, '--config', config], { env })
  worker = spawn(process.execPath, [wrangler, 'dev', '--local', '--inspector-port', '0', '--persist-to', persist, '--config', config,
    '--ip', '127.0.0.1', '--port', String(port), ...Object.entries(bindings).flatMap(([key, value]) => ['--var', `${key}:${value}`]),
  ], { env, stdio: 'ignore' })
  await expect.poll(async () => {
    assert.equal(worker.exitCode, null, 'The emitted Worker quit before readiness')
    try { return (await fetch(origin + '/health')).status } catch { return 0 }
  }, { timeout: 40000 }).toBe(200)
  browser = await chromium.launch({ headless: true, args: ['--use-mock-keychain', '--password-store=basic'] })
  const staff = await browser.newContext({ baseURL: origin, extraHTTPHeaders: { origin } })
  const boot = await staff.request.post('/auth/bootstrap', { data: { token: setup, displayName: 'Studio owner' }, maxRedirects: 0 })
  if (boot.status() !== 303) {
    const body = await boot.json().catch(() => null)
    throw Error(`Owner bootstrap failed (${boot.status()}): ${body?.code ?? body?.error?.code ?? 'unclassified'}.`)
  }
  async function command(type, payload) {
    const response = await staff.request.post('/api/stall/commands', { data: { type, payload } })
    const body = await response.json()
    assert.ok(response.ok(), body.error?.message)
    return body.result
  }
  const created = await command('product.prepare', {
    sku: 'THEME-MUG', name: product, description: 'A hand-thrown mug.', unitCents: 2800, active: true, details: { handle: 'kiln-mug' },
  })
  await command('product.approve', { sku: 'THEME-MUG', revision: created.revision })
  const desk = await staff.newPage()
  await desk.goto('/app#storefront-theme')
  if (new URL(desk.url()).pathname === '/setup') {
    await desk.getByRole('checkbox').check()
    await desk.getByRole('button', { name: 'Finish setup' }).click()
    await desk.goto('/app#storefront-theme')
  }
  const editor = desk.locator('#storefront-theme')
  await expect(editor.getByLabel('Hero heading')).toHaveValue('Choose something good.')
  const errors = []
  desk.on('pageerror', error => errors.push(error.message))
  for (const width of [1440, 390]) {
    const viewport = { width, height: 900 }
    await desk.setViewportSize(viewport)
    const publicContext = await browser.newContext({ baseURL: origin, viewport })
    const shop = await publicContext.newPage()
    const title = `The kiln is open at ${width}`
    const startingTitle = width === 1440 ? 'Choose something good.' : 'The kiln is open at 1440'
    const rollbackTitle = width === 1440 ? 'Original Classic theme' : startingTitle
    const logo = width === 1440 ? '/brand/icon-192.png' : '/brand/icon-512.png'
    shop.on('pageerror', error => errors.push(error.message))
    if (width === 390) {
      await editor.getByRole('button', { name: `Roll back to ${rollbackTitle}`, exact: true }).click()
      await expect(editor.getByText('Previous theme restored.')).toBeVisible()
    }

    const heading = page => page.getByRole('heading', { level: 1 })
    const productLink = page => page.getByRole('link', { name: product, exact: true })
    const basket = page => page.locator('.st-lines').getByText(product + ' × 2')
    const noOverflow = async page => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `Horizontal overflow at ${width} on ${new URL(page.url()).pathname}`)
    assert.equal((await shop.goto('/shop')).status(), 200)
    await expect(heading(shop)).toHaveText(startingTitle)
    await expect(productLink(shop)).toHaveAttribute('href', productPath)
    await productLink(shop).click()
    await expect(heading(shop)).toHaveText(product)
    await shop.getByLabel('Quantity', { exact: true }).fill('2')
    const add = shop.getByRole('button', { name: 'Add to basket · $56.00', exact: true })
    await expect(add).toBeEnabled()
    const [validation] = await Promise.all([
      shop.waitForResponse(response => new URL(response.url()).pathname === '/api/stall/catalogue/validate'),
      add.click(),
    ])
    assert.equal(validation.status(), 200, `Basket quantity validation at ${width} px`)
    await shop.getByRole('link', { name: 'Review your basket and check out' }).click()
    await expect(basket(shop)).toBeVisible()

    await editor.getByLabel('Starter theme').selectOption(width === 1440 ? 'studio' : 'classic')
    await expect(editor.getByLabel('Typography')).toHaveValue(width === 1440 ? 'editorial' : 'modern')
    await editor.getByLabel('Logo image URL').fill(logo)
    await editor.getByLabel('Accent color').fill('#174581')
    await editor.getByLabel('Hero background').fill('#f1e1ce')
    await editor.getByLabel('Typography').selectOption('editorial')
    await editor.getByLabel('Hero heading').fill(title)
    await editor.getByLabel('Hero description').fill('Fresh from the studio.')
    await editor.getByLabel('Hero image URL').fill('/brand/cork.webp')
    await editor.getByRole('button', { name: 'Save draft' }).click()
    await expect(editor.getByText('Private draft saved.')).toBeVisible()
    await noOverflow(desk)

    const previewLink = editor.getByRole('link', { name: 'Preview saved draft' })
    const previewUrl = await previewLink.getAttribute('href')
    const previewRequest = new URL(previewUrl, origin)
    const previewRevision = previewRequest.searchParams.get('themePreview')
    const previewResponse = await publicContext.request.get('/api/stall/theme/preview?revision=' + previewRevision)
    assert.equal(previewResponse.status(), 401)
    assert.ok(!(await previewResponse.text()).includes(title))
    const anonymousDocument = await publicContext.request.get(previewUrl)
    assert.ok(!(await anonymousDocument.text()).includes(title))
    await shop.goto(previewUrl)
    await expect(shop.getByRole('alert')).toContainText('Sign in to manage the shop.')
    await expect(shop.getByText(title, { exact: true })).toHaveCount(0)
    const original = await shop.goto('/shop')
    assert.ok(!(await original.text()).includes(title), 'the draft is absent from published HTML')
    await expect(heading(shop)).toHaveText(startingTitle)
    await expect(basket(shop)).toBeVisible()

    const [preview] = await Promise.all([desk.waitForEvent('popup'), previewLink.click()])
    await preview.setViewportSize(viewport)
    preview.on('pageerror', error => errors.push(error.message))
    await expect(heading(preview)).toHaveText(title)
    await expect(preview.locator('.st-store')).toHaveClass(new RegExp(`st-theme-${width === 1440 ? 'studio' : 'classic'}`))
    await expect(preview.getByText('Fresh from the studio.')).toBeVisible()
    await expect(preview.locator('.st-store-heading')).toHaveCSS('background-color', 'rgb(241, 225, 206)')
    for (const [selector, src] of [['.st-store-heading img', '/brand/cork.webp'], ['.st-brand img', logo]]) {
      const image = preview.locator(selector)
      await expect(image).toHaveAttribute('src', src)
      await expect.poll(() => image.evaluate(node => node.naturalWidth)).toBeGreaterThan(0)
    }
    await noOverflow(preview)
    await preview.getByRole('combobox', { name: 'Search the shop' }).fill('Kiln')
    await preview.getByRole('combobox', { name: 'Search the shop' }).press('Enter')
    await expect(preview.locator('.st-result-count')).toContainText('1 product for “Kiln”')
    assert.equal(new URL(preview.url()).searchParams.get('themePreview'), previewRevision)
    await expect(productLink(preview)).toHaveAttribute('href', productPath + previewRequest.search)
    assert.equal((await preview.goto(productPath + previewRequest.search)).status(), 200)
    await expect(heading(preview)).toHaveText(product)
    await expect(heading(preview)).toHaveCSS('font-family', 'Georgia, "Times New Roman", serif')
    await expect(preview.getByRole('button', { name: /Add to basket/ })).toBeDisabled()
    await expect(preview.getByRole('link', { name: 'Back to the shop' })).toHaveAttribute('href', previewUrl)
    await noOverflow(preview)
    await preview.close()

    await desk.reload()
    await expect(editor.getByLabel('Hero heading')).toHaveValue(title)
    await editor.getByRole('button', { name: 'Publish draft' }).click()
    await expect(editor.getByText('Theme published.')).toBeVisible()
    const published = await shop.reload()
    assert.ok((await published.text()).includes(title), 'the published theme is in the document HTML')
    await expect(heading(shop)).toHaveText(title)
    await expect(productLink(shop)).toHaveAttribute('href', productPath)
    await expect(basket(shop)).toBeVisible()
    await noOverflow(shop)
    assert.equal((await shop.goto(productPath)).status(), 200)
    await expect(shop.locator('.st-brand img')).toHaveAttribute('src', logo)
    await expect(heading(shop)).toHaveCSS('font-family', 'Georgia, "Times New Roman", serif')
    await expect(shop.getByRole('button', { name: /Add to basket/ })).toHaveCSS('background-color', 'rgb(23, 69, 129)')
    await noOverflow(shop)

    await editor.getByText('Published revisions', { exact: true }).click()
    await editor.getByRole('button', { name: `Roll back to ${rollbackTitle}`, exact: true }).click()
    await expect(editor.getByText('Previous theme restored.')).toBeVisible()
    assert.equal((await shop.reload()).status(), 200)
    await expect(heading(shop)).toHaveText(product)
    await expect(shop.locator('.st-brand img')).toHaveAttribute('src', width === 1440 ? '/brand/mark.svg' : '/brand/icon-192.png')
    await shop.getByRole('link', { name: 'Back to the shop' }).click()
    await expect(heading(shop)).toHaveText(startingTitle)
    await expect(productLink(shop)).toHaveAttribute('href', productPath)
    await expect(basket(shop)).toBeVisible()
    await noOverflow(shop)
    await publicContext.close()
    console.log(`STORE-001 storefront journey passed at ${width} px`)
  }
  assert.deepEqual(errors, [])
  console.log('STORE-001 passed at 1440 and 390 px: private preview, published appearance, rollback, stable product URL and preserved basket')
} finally {
  await browser?.close()
  if (worker?.pid && worker.exitCode === null && worker.signalCode === null) {
    const stopped = new Promise(done => worker.once('exit', done))
    worker.kill('SIGTERM')
    await stopped
  }
  if (stockEdge.listening) {
    stockEdge.closeAllConnections()
    await new Promise(done => stockEdge.close(done))
  }
  await rm(persist, { recursive: true, force: true })
  await rm('dist/server/.wrangler', { recursive: true, force: true })
}
