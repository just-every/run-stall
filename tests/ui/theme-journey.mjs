import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { createServer } from 'node:net'
import { resolve } from 'node:path'
import { chromium, expect } from '@playwright/test'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
import { unstable_splitSqlQuery } from 'wrangler'
import { volumeStock } from '../api/volume-stock.mjs'

// Exercise the emitted application with native auth and migrated D1.
const socket = createServer()
await new Promise(done => socket.listen(0, '127.0.0.1', done))
const { port } = socket.address()
await new Promise(done => socket.close(done))
const origin = `http://127.0.0.1:${port}`
const setup = randomBytes(32).toString('hex')
const stock = volumeStock(['THEME-MUG'])
const product = 'Kiln mug', productPath = '/shop/kiln-mug'
const built = JSON.parse(await readFile('dist/server/wrangler.json', 'utf8'))
const worker = new Miniflare(convertV4MiniflareOptions({
  host: '127.0.0.1', port, modules: true, modulesRoot: resolve('dist/server'),
  scriptPath: resolve('dist/server', built.main), compatibilityDate: built.compatibility_date,
  compatibilityFlags: built.compatibility_flags, d1Databases: ['DB'],
  assets: { directory: resolve('dist/server', built.assets.directory), binding: 'ASSETS', run_worker_first: true },
  bindings: {
    AUTH_ORIGIN: origin, AUTH_LOCAL: 'true', OWNER_EMAIL: 'theme-owner@example.test',
    SESSION_SECRET: randomBytes(32).toString('hex'), SETUP_TOKEN: setup, MAIL_PROVIDER: 'development',
    PIER_ORIGIN: 'https://stock.example.test', PIER_SESSION: 'test-stock-network-edge', PIER_CUSTOMER_ID: 'shop',
  },
  outboundService: stock.forward,
}))

let browser
try {
  await worker.ready
  const db = await worker.getD1Database('DB')
  const migrations = resolve('dist/server', built.d1_databases[0].migrations_dir)
  for (const file of (await readdir(migrations)).filter(name => name.endsWith('.sql')).sort()) {
    const sql = await readFile(resolve(migrations, file), 'utf8')
    await db.batch(unstable_splitSqlQuery(sql).map(statement => db.prepare(statement)))
  }
  browser = await chromium.launch({ headless: true, args: ['--use-mock-keychain', '--password-store=basic'] })
  const staff = await browser.newContext({ baseURL: origin, extraHTTPHeaders: { origin } })
  const boot = await staff.request.post('/auth/bootstrap', { data: { token: setup, displayName: 'Studio owner' }, maxRedirects: 0 })
  assert.equal(boot.status(), 303)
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
  for (const width of [1440, 390]) {
    const viewport = { width, height: 900 }
    await desk.setViewportSize(viewport)
    const publicContext = await browser.newContext({ baseURL: origin, viewport })
    const shop = await publicContext.newPage()
    const title = `The kiln is open at ${width}`
    const startingTitle = width === 1440 ? 'Choose something good.' : 'The kiln is open at 1440'
    const rollbackTitle = width === 1440 ? 'Original Classic theme' : startingTitle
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
    await shop.getByRole('button', { name: /Add to basket/ }).click()
    await shop.getByRole('link', { name: 'Review your basket and check out' }).click()
    await expect(basket(shop)).toBeVisible()

    await editor.getByLabel('Starter theme').selectOption(width === 1440 ? 'studio' : 'classic')
    await editor.getByLabel('Logo image URL').fill('/brand/icon-192.png')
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
    await expect(preview.getByText('Fresh from the studio.')).toBeVisible()
    await expect(preview.locator('.st-store-heading')).toHaveCSS('background-color', 'rgb(241, 225, 206)')
    await expect(preview.locator('.st-store-heading img')).toHaveAttribute('src', '/brand/cork.webp')
    await expect(preview.locator('.st-brand img')).toHaveAttribute('src', '/brand/icon-192.png')
    await noOverflow(preview)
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
    await expect(shop.locator('.st-brand img')).toHaveAttribute('src', '/brand/icon-192.png')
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
    if (width === 1440) await editor.getByText('Published revisions', { exact: true }).click()
  }
  assert.deepEqual(errors, [])
  console.log('STORE-001 passed at 1440 and 390 px: private preview, published appearance, rollback, stable product URL and preserved basket')
} finally {
  await browser?.close()
  await worker.dispose()
}
