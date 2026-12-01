import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium, expect } from '@playwright/test'
import { serveHosted } from '../../node_modules/@runeditrun/rer/cli/hosted-output.mjs'
import { deliverWebhook, stripeEdge } from '../api/network.mjs'

// The emitted app and the browser use the same migrated shop. Only the
// external payment and mail edges are simulated.
const edge = stripeEdge(), secret = randomBytes(32).toString('hex'), setup = randomBytes(32).toString('hex')
const screenshots = process.env.STALL_SCREENSHOTS ?? 'test-results/made-to-order'
const hosted = await serveHosted(process.cwd(), {
  bindings: { SETUP_TOKEN: setup, STRIPE_SECRET_KEY: 'test-stock-003', STRIPE_WEBHOOK_SECRET: secret },
  outboundService: request => {
    const { hostname } = new URL(request.url)
    if (hostname === 'api.resend.com') return Response.json({ id: 'test-confirmation' })
    assert.equal(hostname, 'api.stripe.com')
    return edge.handle(request)
  },
})
const { origin } = hosted
let browser
try {
  await mkdir(screenshots, { recursive: true })
  const boot = await hosted.fetch('auth/bootstrap', {
    method: 'POST', headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({ token: setup, displayName: 'Studio owner' }),
  })
  assert.equal(boot.status, 303)
  const cookies = boot.headers.getSetCookie().map(value => value.split(';')[0])
  assert.ok(cookies.length)
  const setupDone = await hosted.fetch('setup', {
    method: 'POST', headers: { origin, cookie: cookies.join('; '), 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ confirm: 'yes' }),
  })
  assert.equal(setupDone.status, 303)
  const desk = async () => {
    const response = await hosted.fetch('api/stall/state', { headers: { cookie: cookies.join('; ') } })
    assert.equal(response.status, 200)
    return response.json()
  }
  assert.equal((await desk()).connections.pier, false)

  browser = await chromium.launch({ headless: true })
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' })
  await context.addCookies(cookies.map(value => {
    const separator = value.indexOf('=')
    return { name: value.slice(0, separator), value: value.slice(separator + 1), url: origin, httpOnly: true, secure: true }
  }))
  await context.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url())
    if (url.origin === 'https://checkout.stripe.com') return route.fulfill({ contentType: 'text/html', body: '<h1>Stripe checkout boundary</h1>' })
    if (url.origin !== origin) return route.abort()
    const response = await hosted.fetch(url.pathname.slice(1) + url.search, {
      method: request.method(), headers: await request.allHeaders(), body: request.postDataBuffer() ?? undefined,
    })
    const headers = Object.fromEntries([...response.headers].filter(([name]) => !['content-encoding', 'content-length'].includes(name)))
    return route.fulfill({ status: response.status, headers, body: Buffer.from(await response.arrayBuffer()) })
  })
  const page = await context.newPage(), errors = []
  page.on('pageerror', error => errors.push(error.message))
  async function capture(label) {
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 1000 })
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${label} overflow at ${width}`)
      await page.screenshot({ path: join(screenshots, `${label}-${width}.png`), fullPage: true })
    }
    await page.setViewportSize({ width: 1440, height: 1000 })
  }
  await page.goto(origin + '/app')
  await expect(page).toHaveURL(origin + '/app')
  await page.getByRole('link', { name: 'Products', exact: true }).click()
  await page.getByRole('button', { name: 'Prepare a product', exact: true }).click()
  await page.getByLabel('SKU', { exact: true }).fill('MUG-MADE')
  await page.getByLabel('Product name', { exact: true }).fill('Wheel-thrown mug')
  await page.getByLabel(/^Unit price/).fill('32.00')
  await page.locator('#product-editor > label textarea').fill('Thrown and glazed in our studio.')
  await page.locator('summary', { hasText: 'Options and variants' }).click()
  await page.getByRole('button', { name: 'Add an option', exact: true }).click()
  await page.getByLabel('Option 1 name', { exact: true }).fill('Glaze')
  await page.getByLabel('Option 1 values (comma separated)', { exact: true }).fill('Cobalt')
  await page.getByRole('button', { name: 'Generate variants from options', exact: true }).click()
  await page.getByLabel('Variant 1 stock mode').selectOption('untracked')
  await page.getByLabel('Variant 1 production lead time (days)').fill('7')
  await page.getByRole('button', { name: 'Prepare revision', exact: true }).click()
  await expect(page.locator('.st-note').getByText('Production lead time: 7 days', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: /Approve & publish revision/ }).click()
  await expect(page.locator('#products tbody tr', { hasText: 'Wheel-thrown mug' }).getByText('Published', { exact: true })).toBeVisible()

  await page.goto(origin + '/shop')
  await page.getByLabel(/^Available to buy/).check()
  await page.getByRole('link', { name: 'Choose options for Wheel-thrown mug' }).click()
  await page.getByRole('button', { name: 'Cobalt', exact: true }).click()
  await expect(page.getByText('Production lead time: 7 days', { exact: true })).toBeVisible()
  await capture('product')
  await page.getByRole('button', { name: /^Add to basket/ }).click()
  await page.getByRole('link', { name: 'Review your basket and check out' }).click()
  await page.getByLabel('Email for your order').fill('mug-buyer@example.test')
  await page.getByRole('button', { name: 'Review order', exact: true }).click()
  await expect(page.getByText('Production lead time: 7 days', { exact: true })).toBeVisible()
  await capture('review')
  await page.getByRole('button', { name: 'Pay $32.00 with Stripe', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Stripe checkout boundary' })).toBeVisible()
  const [session] = edge.sessions.values()
  assert.equal(session.amount_total, 3200)
  const webhook = { origin, mf: { dispatchFetch: (url, init) => hosted.fetch(new URL(url).pathname.slice(1), init) } }
  assert.equal((await deliverWebhook(webhook, secret, edge.pay(session.id))).response.status, 200)

  await page.goto(origin + '/app')
  await page.locator('#orders .st-order-id').first().click()
  await page.getByLabel('Shipping reference').fill('Studio shipment 1')
  await page.getByLabel('Carrier', { exact: true }).fill('USPS')
  await page.getByLabel('Carrier service', { exact: true }).fill('Ground Advantage')
  await page.getByLabel('Tracking number', { exact: true }).fill('94001234')
  await page.getByRole('button', { name: 'Prepare shipping for approval' }).click()
  await expect(page.getByText('USPS · Ground Advantage · 94001234')).toBeVisible()
  await page.getByRole('button', { name: /^Approve shipping/ }).click()
  await expect(page.getByText('Shipment recorded in Stall', { exact: false }).first()).toBeVisible()
  const { orders } = await desk()
  const [order] = orders
  assert.equal(order.status, 'shipped')
  assert.equal(order.shipment.dispatches.length, 1)
  await capture('shipment')
  assert.deepEqual(errors, [])
  console.log('STOCK-003 made-to-order browser journey passed')
} finally {
  await Promise.all([browser?.close(), hosted.close()])
}
