import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium, expect } from '@playwright/test'
import { addShopItem, fillShopAddress } from './storefront-kit.mjs'
import { installation } from '../api/harness.mjs'
import { publish, stripeEdge } from '../api/network.mjs'
import { volumeStock } from '../api/volume-stock.mjs'

const stock = volumeStock(['MUG-BLUE']), edge = stripeEdge({ forward: stock.forward })
const screenshots = process.env.STALL_SCREENSHOTS ?? 'test-results/bank-transfer'
let h, browser
let loseReservationResponse = true
try {
  h = await installation({ built: true, bindings: {
    PIER_ORIGIN: 'https://stock.example.test', PIER_SESSION: 'test-stock-boundary', PIER_CUSTOMER_ID: 'shop',
    STRIPE_SECRET_KEY: 'test-payment-boundary', STRIPE_WEBHOOK_SECRET: 'test-webhook-boundary'
  }, outboundService: async request => {
    const command = new URL(request.url).hostname === 'stock.example.test' && request.method === 'POST'
      ? await request.clone().json() : undefined
    const response = await edge.handle(request)
    if (command?.type === 'order.create' && loseReservationResponse) {
      loseReservationResponse = false
      return Response.json({}, { status: 503 })
    }
    return response
  } })
  browser = await chromium.launch({ headless: true, args: ['--use-mock-keychain', '--password-store=basic'] })
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' })
  async function signInAs(cookie) {
    await context.clearCookies()
    if (cookie) await context.addCookies(cookie.split('; ').map(pair => {
      const separator = pair.indexOf('=')
      return { name: pair.slice(0, separator), value: pair.slice(separator+1), url: h.origin }
    }))
  }
  await signInAs(h.cookie)
  await context.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url()), body = request.postDataBuffer()
    if(url.origin!==h.origin) return route.abort()
    const response = await h.mf.dispatchFetch(request.url(), {
      method: request.method(), headers: await request.allHeaders(), redirect: 'manual', ...(body ? { body } : {})
    })
    const headers = Object.fromEntries(response.headers)
    delete headers['content-length']; delete headers['content-encoding']
    await route.fulfill({ status: response.status, headers, body: Buffer.from(await response.arrayBuffer()) })
  })
  const page = await context.newPage(), errors = []
  page.setDefaultTimeout(15000)
  const open = url => page.goto(url,{waitUntil:'domcontentloaded'})
  page.on('pageerror', error => errors.push(error.message))
  await mkdir(screenshots, { recursive: true })
  async function capture(name, target = page.locator('main')) {
    const viewport = page.viewportSize()
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 1000 })
      await target.scrollIntoViewIfNeeded()
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth+1), `${name} overflows at ${width}`)
      await page.screenshot({ path: join(screenshots, `${name}-${width}.png`), fullPage: true })
    }
    await page.setViewportSize(viewport)
  }
  const setup = await h.mf.dispatchFetch(h.origin+'/setup', { method: 'POST', redirect: 'manual',
    headers: { origin: h.origin, cookie: h.cookie, 'content-type': 'application/x-www-form-urlencoded' }, body: 'confirm=yes' })
  assert.equal(setup.status,303)

  await publish(h, 'MUG-BLUE', 'Blue ceramic mug', 2450)
  await h.command('shipping.configure', { shippingCents: 625 })
  const finance = await h.signIn('bank-finance@example.test')
  const { operator } = await h.api('/auth/session', undefined, { as: finance })
  await h.command('staff.configure', { actorId: operator.id, staffRole: 'finance' })

  await open(h.origin + '/app#settings')
  await page.getByLabel('Offer bank transfer at checkout').check()
  await page.getByLabel('Payment instructions', { exact: true }).fill('Synthetic test beneficiary\nInclude your order reference.')
  await page.getByRole('button', { name: 'Save bank transfer settings' }).click()
  await page.getByText('Saved. The latest recorded state is shown.').waitFor()

  await signInAs('')
  await open(h.origin + '/shop')
  await addShopItem(page, 'Blue ceramic mug')
  await page.getByLabel('Email for your order').fill('bank-shopper@example.test')
  await page.getByLabel('Payment method').selectOption('bank_transfer')
  await fillShopAddress(page, { name: 'Ana Ruiz', line1: '12 Cedar Lane' })
  await page.getByRole('button', { name: 'Review order', exact: true }).click()
  await capture('checkout', page.locator('.st-checkout'))
  assert.equal(await page.getByText('Synthetic test beneficiary').count(), 0)
  await page.getByRole('button', { name: 'Place $30.75 bank transfer order', exact: true }).click()

  const instructions = page.getByRole('region', { name: 'Bank transfer instructions' })
  await instructions.getByText(/Synthetic test beneficiary/).waitFor()
  await instructions.getByText('$30.75 USD', { exact: true }).waitFor()
  const orderUrl = new URL(page.url()), orderId = orderUrl.searchParams.get('orderId')
  await instructions.getByText(orderId.slice(0, 8), { exact: true }).waitFor()
  await capture('instructions', instructions)
  assert.equal(stock.orders.size, 0)

  const orderDesk = h.origin + '/app#orders/' + orderId
  await signInAs(finance)
  await page.setViewportSize({ width: 390, height: 1000 })
  await open(orderDesk)
  await page.getByText('Shipping opens once payment is confirmed and Pier holds the stock.').waitFor()
  assert.equal(await page.getByRole('button', { name: 'Prepare shipping for approval' }).count(), 0)
  await capture('receipt')
  await page.getByText('Match the transfer to order reference ' + orderId.slice(0, 8)).waitFor()
  await page.getByRole('button', { name: 'Stop waiting for this transfer' }).waitFor()
  const search = page.getByRole('searchbox', { name: 'Search orders, customers, items' })
  for (const [words, rows] of [[orderId.slice(0, 8), 1], [orderId, 1], ['zzzzzzzz', 0]]) { await search.fill(words); await expect(page.locator('.st-order-id')).toHaveCount(rows) }
  await search.fill('')
  await page.getByLabel('Amount received (USD)').fill('30.75')
  await page.getByLabel('Payment reference (optional)').fill('Private statement reference')
  await page.getByRole('button', { name: 'Record bank transfer receipt' }).click()
  const retry = page.getByRole('button', { name: 'Retry bank transfer reservation' })
  await retry.waitFor()
  assert.equal(stock.orders.size, 1)
  await page.reload({ waitUntil: 'domcontentloaded' })
  await retry.waitFor()
  assert.equal(await page.getByText('Private statement reference', { exact: true }).count(), 0)
  assert.equal(await page.getByLabel('Payment reference (optional)').count(), 0)
  await retry.click()
  await page.getByText('Saved. The latest recorded state is shown.').waitFor()
  assert.equal(await retry.count(), 0)

  await signInAs(h.cookie)
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: 'Prepare shipping for approval' }).waitFor()
  assert.equal(stock.orders.size, 1)

  await signInAs('')
  await open(orderUrl.href)
  await page.getByText('The shop recorded receipt of your bank transfer.').waitFor()
  assert.equal(await instructions.count(), 0)
  assert.equal(edge.sessions.size, 0)
  assert.deepEqual(errors, [])
  console.log('PAY-001 Bank transfer checkout, instructions and receipt passed at desktop and phone widths.')
} finally { await browser?.close(); await h?.close() }
