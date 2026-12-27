import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { installation } from '../api/harness.mjs'
import { volumeStock } from '../api/volume-stock.mjs'
import { addShopItem, fillShopAddress, updateShopQuantity } from './storefront-kit.mjs'
import { deliverWebhook, publish, sendFile, stripeEdge } from '../api/network.mjs'

const stock = volumeStock(['TEE-S', 'TEE-M', 'MUG'])
let stockReadsUntilFailure = 0
const edge = stripeEdge({ forward: request => {
  if (new URL(request.url).pathname === '/api/pier/state' && stockReadsUntilFailure > 0 && --stockReadsUntilFailure === 0) {
    return Response.json({ error: { message: 'Stock provider temporarily unavailable' } }, { status: 503 })
  }
  return stock.forward(request)
} }), secret = randomUUID()
const evidence = process.env.STALL_SCREENSHOTS ?? 'test-results/storefront-cart', errors = []
let h, browser
try {
  // Serve the same emitted Worker and assets that run in a hosted installation.
  // Only the mail, stock and Stripe boundaries are test doubles.
  h = await installation({ built: true, bindings: {
    PIER_ORIGIN: 'https://stock.example.test', PIER_SESSION: 'test-stock-network-edge', PIER_CUSTOMER_ID: 'shop',
    STRIPE_SECRET_KEY: 'test-network-edge', STRIPE_WEBHOOK_SECRET: secret,
  }, outboundService: edge.handle })
  browser = await chromium.launch({ headless: true, args: ['--ignore-certificate-errors'] })
  await mkdir(evidence, { recursive: true })
  async function capture(label, target, page) {
    const viewport = page.viewportSize()
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 1000 })
      await target.scrollIntoViewIfNeeded()
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), label + ' overflows at ' + width)
      await page.screenshot({ path: `${evidence}/${label}-${width}.png`, fullPage: true })
    }
    await page.setViewportSize(viewport)
  }
  const payload = {
    sku: 'TEE', name: 'Linen tee', description: 'A linen tee\nWashed: 40 °C\n\n\nMade in Porto', unitCents: 2500, active: true,
    details: {
      handle: 'linen-tee', options: [{ name: 'Size', values: ['S', 'M'] }],
      variants: [{ sku: 'TEE-S', options: { Size: 'S' } }, { sku: 'TEE-M', options: { Size: 'M' }, unitCents: 2700 }],
    },
  }
  let tee = await h.command('product.prepare', payload)
  tee = await h.command('product.approve', { sku: tee.id, revision: tee.revision })
  await publish(h, 'MUG', 'Ceramic mug', 1600)
  await h.command('shipping.configure', { shippingCents: 625 })
  const fields = await h.api('/api/stall/checkout-fields')
  await h.api('/api/stall/checkout-fields', { revision: fields.revision, fields: [{ key: 'source', label: 'How did you hear about us?', type: 'choice', required: true, choices: ['Friend', 'Search'] }] })

  // Use fresh browser contexts to exercise the cookie, without the desk owner session.
  async function shopper(width) {
    const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width, height: 1000 } })
    const page = await context.newPage()
    page.on('pageerror', error => errors.push(error.message))
    await context.route('https://checkout.stripe.com/**', route => route.fulfill({ status: 200, body: 'Test hosted checkout' }))
    return { context, page }
  }

  const guest = await shopper(390)
  await guest.page.goto(h.origin + '/shop')
  await expect(guest.page.getByText('A linen tee')).toHaveJSProperty('innerText', 'A linen tee\nWashed: 40 °C\n\nMade in Porto')
  await addShopItem(guest.page, 'Ceramic mug', 2)
  const stored = await guest.context.cookies(h.origin)
  assert.equal(stored.find(cookie => cookie.name === 'stall_cart')?.httpOnly, true)
  const revisit = await shopper(390)
  await revisit.context.addCookies(stored.filter(cookie => cookie.name === 'stall_cart'))
  await guest.context.close()
  const mobile = revisit.page
  await mobile.goto(h.origin + '/shop')
  await mobile.getByText('Ceramic mug × 2', { exact: true }).waitFor()
  await updateShopQuantity(mobile, 'Ceramic mug', 1)
  await mobile.getByLabel('Email for your order').fill('guest@example.test')
  await fillShopAddress(mobile)
  await mobile.getByRole('button', { name: 'Review order', exact: true }).click()
  await expect(mobile.getByRole('heading', { name: 'Review your order', exact: true })).toHaveCount(0)
  assert.equal(edge.sessions.size, 0)
  await mobile.getByLabel('How did you hear about us? (required)').selectOption('Friend')
  await mobile.getByText('Order note and gift options', { exact: true }).click()
  await mobile.getByLabel('Order note').fill('Please ring the bell')
  await mobile.getByLabel('Gift message').fill('Enjoy the mug')
  await mobile.getByLabel('Request a gift receipt').check()
  await mobile.getByRole('button', { name: 'Review order', exact: true }).click()
  const guestReview = mobile.getByLabel('Reviewed order totals')
  await expect(guestReview).toContainText('1 Main St')
  await expect(guestReview).not.toContainText('Gift cards')
  await expect(guestReview).toContainText('Tax · no tax recorded')
  await expect(guestReview).toContainText('Enjoy the mug')
  await expect(guestReview.getByRole('heading')).toBeFocused()
  await capture('guest-review', mobile.locator('#basket'), mobile)
  await mobile.getByRole('button', { name: 'Pay $22.25 with Stripe', exact: true }).click()
  await mobile.waitForURL('https://checkout.stripe.com/**')
  const guestSession = [...edge.sessions.values()][0]
  assert.equal(guestSession.amount_total, 2225)
  const deliveryAddress = { line1: '1 Main St', line2: '', city: 'Austin', state: 'TX', postal_code: '78702', country: 'US' }
  assert.equal((await deliverWebhook(h, secret, edge.pay(guestSession.id, deliveryAddress))).response.status, 200)
  const guestOrder = (await h.api('/api/stall/state')).orders.find(order => order.id === guestSession.client_reference_id)
  assert.equal(guestOrder.shopper.address.line1, deliveryAddress.line1)
  assert.deepEqual(guestOrder.shippingDetails.address, deliveryAddress)
  assert.equal(guestOrder.shopper.answers.source, 'Friend')
  assert.equal(guestOrder.shopper.note, 'Please ring the bell')
  assert.equal(guestOrder.shopper.giftMessage, 'Enjoy the mug')
  assert.equal(guestOrder.shopper.giftReceipt, true)
  // The paid basket is finished, so the same shopper can buy again at once.
  await mobile.goto(h.origin + '/shop')
  await addShopItem(mobile, 'Ceramic mug')
  await mobile.getByText('Ceramic mug × 1', { exact: true }).waitFor()

  const { context, page } = await shopper(1440)
  await page.goto(h.origin + '/shop/linen-tee')
  await expect(page.getByText('A linen tee')).toHaveJSProperty('innerText', 'A linen tee\nWashed: 40 °C\n\nMade in Porto')
  await page.getByRole('button', { name: 'S', exact: true }).click()
  await page.getByRole('button', { name: /^Add to basket/ }).click()
  await page.getByRole('link', { name: 'Review your basket and check out' }).waitFor()
  await page.getByRole('button', { name: /^Add to basket/ }).click()
  await expect(page.getByText('2 already in your basket.', { exact: false })).toBeVisible()
  await page.getByRole('button', { name: 'M', exact: true }).click()
  await page.getByRole('button', { name: /^Add to basket/ }).click()
  await page.getByRole('link', { name: 'Review your basket and check out' }).click()
  const basket = page.getByRole('region', { name: 'Your basket' })
  await expect(basket.getByRole('button', { name: /^Remove / })).toHaveCount(2)
  const doubled = basket.getByRole('listitem').filter({ hasText: /× 2/ })
  await doubled.getByRole('spinbutton').fill('1')
  await doubled.getByRole('button', { name: /^Update / }).click()
  await expect(doubled).toHaveCount(0)
  await addShopItem(page, 'Ceramic mug')
  await basket.getByRole('button', { name: 'Remove Ceramic mug', exact: true }).click()
  await expect(basket.getByRole('button', { name: /^Remove / })).toHaveCount(2)
  const email = 'matching-account@example.test'
  await basket.getByLabel('Email for your order').fill(email)
  await fillShopAddress(page)
  await page.getByLabel('How did you hear about us? (required)').selectOption('Search')
  await basket.getByRole('button', { name: 'Save email and sign in' }).click()
  const login = url => url.pathname === '/signin' && url.searchParams.get('returnTo') === '/shop#basket'
  await page.waitForURL(login)
  await page.getByRole('button', { name: 'Email a sign-in link', exact: true }).waitFor()

  // The test Worker issues independently verified native sessions through the mail-link flow.
  const guestCookie = (await context.cookies(h.origin)).find(cookie => cookie.name === 'stall_cart')
  assert.ok(guestCookie)
  async function signIn(mailbox) {
    await h.signIn(mailbox)
    await page.goto(h.origin + '/signin?returnTo=%2Fshop%23basket')
    await page.getByLabel('Email', { exact: true }).fill(mailbox)
    const before = h.messages.length
    await page.getByRole('button', { name: 'Email a sign-in link', exact: true }).click()
    await page.waitForURL(url => url.searchParams.get('notice') === 'sent')
    const mail = h.messages.slice(before).find(message => JSON.stringify(message.to).includes(mailbox))
    const link = mail?.text?.match(/https?:\/\/[^\s<>]+\/auth\/confirm\?token=[^\s<>]+/)?.[0]
    assert.ok(link, 'the sign-in link was not delivered')
    try {
      await page.goto(link)
      await page.locator('button[type="submit"]').click()
      await page.waitForURL(url => url.pathname === '/shop')
    } catch {
      throw new Error('The native email-link confirmation did not return to the basket')
    }
    await basket.getByText('Signed in as ' + mailbox, { exact: true }).waitFor()
  }

  const guestCart = (await h.api('/api/stall/cart', undefined, { as: guestCookie.name + '=' + guestCookie.value })).cart
  await signIn('different-account@example.test')
  await expect(basket.getByRole('button', { name: /Move guest basket/ })).toHaveCount(0)
  await expect(basket.getByRole('button', { name: /^Remove / })).toHaveCount(0)
  await signIn(email)
  const move = basket.getByRole('button', { name: 'Move guest basket to your account' })
  await expect(move).toBeVisible()
  await expect(basket.getByRole('button', { name: /^Remove / })).toHaveCount(0)
  await capture('before-handoff', basket, page)
  const claim = page.waitForResponse(response => new URL(response.url()).pathname === '/api/stall/cart/claim')
  await move.click()
  assert.equal((await claim).status(), 200)
  await expect(basket.getByRole('button', { name: /^Remove / })).toHaveCount(2)
  await h.api('/api/stall/cart?cartId=' + guestCart.id, undefined, { as: guestCookie.name + '=' + guestCookie.value, status: 404 })
  await page.reload()
  await expect(basket.getByRole('button', { name: /^Remove / })).toHaveCount(2)
  await expect(basket.getByLabel('Email for your order')).toHaveValue(email)
  await expect(basket.getByLabel('Address line 1')).toHaveValue('1 Main St')
  await expect(basket.getByLabel('How did you hear about us? (required)')).toHaveValue('Search')
  await basket.getByRole('button', { name: 'Review order', exact: true }).click()
  const stale = basket.getByRole('button', { name: 'Pay $58.25 with Stripe', exact: true })
  await expect(stale).toBeVisible()

  tee = await h.command('product.prepare', { ...payload, revision: tee.revision, unitCents: 3100 })
  await h.command('product.approve', { sku: tee.id, revision: tee.revision })
  await stale.click()
  await expect(basket.getByRole('alert').filter({ hasText: /changed/i })).toBeVisible()
  await expect(stale).toHaveCount(0)
  await expect(basket.getByRole('button', { name: /^Remove / })).toHaveCount(2)
  assert.equal(edge.sessions.size, 1, 'the stale review could not start payment')
  await capture('price-changed', basket, page)
  await basket.getByRole('button', { name: 'Review order', exact: true }).click()
  await expect(basket.getByLabel('Reviewed order totals')).toContainText('$64.25')
  await capture('fresh-review', basket, page)

  // The first stock read verifies the review; the second occurs after the
  // cart locks but before the order is committed or Stripe is called.
  stockReadsUntilFailure = 2
  await basket.getByRole('button', { name: 'Pay $64.25 with Stripe', exact: true }).click()
  await expect(basket.getByRole('alert').filter({ hasText: 'Stock provider temporarily unavailable' })).toBeVisible()
  await expect(basket.getByRole('button', { name: /^Remove / })).toHaveCount(2)
  await expect(basket.getByLabel('Address line 1')).toHaveValue('1 Main St')
  assert.equal(edge.sessions.size, 1, 'a pre-order failure created no payment session')
  await basket.getByRole('button', { name: 'Review order', exact: true }).click()
  await expect(basket.getByLabel('Reviewed order totals')).toContainText('$64.25')

  edge.loseNextCheckoutResponse()
  await basket.getByRole('button', { name: 'Pay $64.25 with Stripe', exact: true }).click()
  await expect(basket.getByRole('button', { name: 'Continue to Stripe' })).toBeVisible()
  await page.reload()
  await basket.getByRole('button', { name: 'Continue to Stripe' }).click()
  await page.waitForURL('https://checkout.stripe.com/**')
  assert.deepEqual([...edge.sessions.values()].map(session => session.amount_total), [2225, 6425], 'retry recovered one checkout at the fresh total')
  const file = await sendFile(h, '/api/stall/digital-files?name=pattern.zip', Buffer.from('Private pattern'), 'application/zip')
  assert.equal(file.status, 200)
  const pattern = await h.command('product.prepare', {
    sku: 'PATTERN', name: 'Sewing pattern', description: 'A downloadable pattern', unitCents: 1250, active: true,
    details: {
      options: [{ name: 'Format', values: ['Download'] }],
      variants: [{ sku: 'PATTERN-ZIP', options: { Format: 'Download' }, digitalFile: await file.json() }],
    },
  })
  await h.command('product.approve', { sku: pattern.id, revision: pattern.revision })
  const digital = await shopper(390)
  await digital.page.goto(h.origin + '/shop/pattern')
  await digital.page.getByRole('button', { name: 'Download', exact: true }).click()
  await digital.page.getByRole('button', { name: /^Add to basket ·/ }).click()
  await digital.page.getByRole('link', { name: 'Review your basket and check out' }).waitFor()
  await digital.page.goto(h.origin + '/shop')
  await expect(digital.page.getByText('Sewing pattern — Download × 1', { exact: true })).toBeVisible()
  await expect(digital.page.getByRole('group', { name: 'Delivery address' })).toHaveCount(0)
  await digital.page.getByLabel('Email for your order').fill('pattern-buyer@example.test')
  await digital.page.getByLabel('How did you hear about us? (required)').selectOption('Friend')
  await digital.page.getByRole('button', { name: 'Review order', exact: true }).click()
  await digital.page.getByRole('button', { name: 'Pay $12.50 with Stripe', exact: true }).click()
  await digital.page.waitForURL('https://checkout.stripe.com/**')
  const digitalSession = [...edge.sessions.values()].at(-1)
  assert.equal(digitalSession.shipping_address_collection, null)
  assert.equal((await deliverWebhook(h, secret, edge.pay(digitalSession.id))).response.status, 200)
  await digital.page.goto(h.origin + '/order?checkout=success&orderId=' + digitalSession.client_reference_id)
  await expect(digital.page.getByRole('link', { name: 'Download pattern.zip' })).toBeVisible()
  await expect(digital.page.getByText('Order number: ' + digitalSession.client_reference_id.slice(0, 8), { exact: true })).toBeVisible()
  await digital.context.close()
  assert.deepEqual(errors, [])
  console.log('PASS CART-001 guest purchase, persistent browser cart, matching-account handoff, repricing, pre-order failure and checkout recovery at desktop and phone widths')
} finally {
  try { await browser?.close() }
  finally { await h?.close() }
}
