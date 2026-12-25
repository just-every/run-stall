import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { resolve } from 'node:path'
import { chromium, expect } from '@playwright/test'
import { installation } from '../api/harness.mjs'
import { deliverWebhook, publish, purchase, stripeEdge } from '../api/network.mjs'
import { volumeStock } from '../api/volume-stock.mjs'

// The production build uses a fresh native shop. Only the provider and browser
// transport boundaries are simulated.
const stock = volumeStock(['MUG-BLUE']), edge = stripeEdge({ forward: stock.forward }), secret = randomBytes(32).toString('hex')
let unavailable = false
const h = await installation({
  entry: resolve('dist/server/index.js'), outboundService: async request => {
    if (unavailable && new URL(request.url).origin === 'https://stock.example.test' && request.method === 'POST'
      && (await request.clone().json()).type === 'dispatch.create') {
      unavailable = false
      return new Response('Temporarily unavailable', { status: 503 })
    }
    return edge.handle(request)
  },
  bindings: { PIER_ORIGIN: 'https://stock.example.test', PIER_SESSION: 'test-stock-network-edge', PIER_CUSTOMER_ID: 'shop',
    STRIPE_SECRET_KEY: 'test-network-edge', STRIPE_WEBHOOK_SECRET: secret },
})
let browser
try {
  await publish(h, 'MUG-BLUE', 'Blue ceramic mug', 2450)
  const buy = quantity => purchase(h, edge, { skus: ['MUG-BLUE'], quantities: [quantity] })
  const paid = [await buy(2), await buy(3)], unpaid = await buy(1)
  for (const order of paid) assert.equal((await deliverWebhook(h, secret, edge.pay(order.session.id))).response.status, 200)
  const label = order => order.orderId.slice(0, 4).toUpperCase()
  const setup = await h.mf.dispatchFetch(h.origin + '/setup', {
    method: 'POST', redirect: 'manual', headers: { origin: h.origin, cookie: h.cookie, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ confirm: 'yes' }),
  })
  assert.equal(setup.status, 303)
  browser = await chromium.launch({ headless: true })
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } }), page = await context.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await context.route(`${h.origin}/**`, async route => {
    const req = route.request(), url = new URL(req.url())
    if (/^\/(assets|brand|stall)\//.test(url.pathname)) {
      await route.fulfill({ path: resolve('dist/client', '.' + url.pathname) })
      return
    }
    const response = await h.mf.dispatchFetch(url.href, {
      method: req.method(), redirect: 'manual',
      headers: { origin: h.origin, cookie: h.cookie, ...(req.headers()['content-type'] ? {'content-type': req.headers()['content-type']} : {}) },
      ...(req.postDataBuffer() ? { body: req.postDataBuffer() } : {}),
    })
    await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) })
  })
  await page.goto(h.origin + '/app')
  await page.getByRole('button', { name: 'All', exact: true }).click()
  await page.getByRole('button', { name: 'Batch packing', exact: true }).click()
  const panel = page.getByRole('region', { name: 'Batch packing' })
  for (const order of [...paid, unpaid]) await page.getByRole('checkbox', { name: `Pack order ${label(order)}` }).check()
  await panel.getByRole('button', { name: 'Review batch', exact: true }).click()
  await expect(panel.getByText(`Order ${label(unpaid)} · Payment has not been recorded or verified.`)).toBeVisible()
  // One number for two orders is pointed out on both of them before anything is dispatched.
  const repeated = panel.getByText('has this tracking number too', { exact: false })
  for (const references of [['USPS 9400 1000 0000 0000 0000 01', '9400100000000000000001'], ['USPS DEMO-1', 'USPS DEMO-2']]) {
    for (const [index, order] of paid.entries()) await panel.getByLabel(`Tracking reference for order ${label(order)}`).fill(references[index])
    await panel.getByRole('button', { name: 'Review tracking references' }).click()
    await expect(panel.getByRole('button', { name: 'Approve dispatch' })).toBeVisible()
    await expect(repeated).toHaveCount(references[0].includes('DEMO') ? 0 : 2)
    if (await repeated.count()) await panel.getByRole('button', { name: 'Edit tracking references' }).click()
  }
  await expect(panel.getByText('USPS DEMO-1', { exact: false })).toBeVisible()
  await page.setViewportSize({ width: 390, height: 1000 })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'Batch review fits a 390px viewport')

  const opened = context.waitForEvent('page')
  await panel.getByRole('link', { name: /Print pick list and packing slips/ }).click()
  const print = await opened
  await expect(print.getByRole('heading', { name: 'Batch pick list' })).toBeVisible()
  await expect(print.getByRole('heading', { name: 'Packing slip', exact: true })).toHaveCount(2)
  await expect(print.getByRole('row', { name: 'MUG-BLUE Blue ceramic mug 5' })).toBeVisible()
  assert.equal((await print.pdf()).subarray(0, 5).toString(), '%PDF-')
  await print.close()

  // The first dispatch is temporarily unavailable. Stall records the batch
  // approval, but the browser loses its response and staff reload the desk.
  unavailable = true
  await page.route('**/api/stall/commands', async route => {
    const payload = route.request().postDataJSON()
    if (payload?.type !== 'shipment.batch.approve') return route.fallback()
    const response = await h.request('/api/stall/commands', { method: 'POST', body: payload })
    assert.equal(response.status, 200)
    assert.deepEqual((await response.json()).result.outcomes.map(order => order.status), ['pending', 'shipped'])
    await route.abort('failed')
  }, { times: 1 })
  await panel.getByRole('button', { name: 'Approve dispatch' }).click()
  await expect(panel.getByRole('alert')).toContainText('Could not reach Stall')
  await page.reload()
  await page.getByRole('button', { name: 'Batch packing', exact: true }).click()
  await panel.getByRole('button', { name: 'Packing history', exact: true }).click()
  await panel.getByRole('button', { name: /^Batch .* · 2 orders/ }).click()
  await expect(panel.getByText(`Order ${label(paid[0])} · Awaiting dispatch`)).toBeVisible()
  await expect(panel.getByText(`Order ${label(paid[1])} · Dispatched`)).toBeVisible()
  await expect(panel.getByRole('link', { name: /Print pick list and packing slips/ })).toBeVisible()
  await panel.getByRole('button', { name: 'Retry dispatch' }).click()
  for (const order of paid) await expect(panel.getByText(`Order ${label(order)} · Dispatched`)).toBeVisible()
  await expect(panel.getByRole('button', { name: 'Retry dispatch' })).toHaveCount(0)
  assert.equal(edge.pierCalls.filter(call => call.type === 'dispatch.create').length, 2)
  assert.deepEqual(errors, [])
  console.log('Batch selection, printing, and retry passed in Chromium at desktop and mobile widths.')
} finally {
  // The desk may still be reading. The end of those requests no longer matters, and their Worker goes next.
  for (const context of browser?.contexts() ?? []) await context.unrouteAll({ behavior: 'ignoreErrors' })
  await browser?.close()
  await h.close()
}
