import assert from 'node:assert/strict'
import { expect } from '@playwright/test'
import { startJourney } from './journey-kit.mjs'
import { addShopItem, fillShopAddress, routeStorefront, updateShopQuantity } from './storefront-kit.mjs'
import { deliverWebhook, publish } from '../api/network.mjs'

let journey, journeyError
try {
  journey = await startJourney({ name: 'storefront-cart', skus: ['TEE-S', 'TEE-M', 'MUG'] })
  const { h, browser, edge, secret, ready, capture } = journey
  const payload = {
    sku: 'TEE', name: 'Linen tee', description: 'A linen tee', unitCents: 2500, active: true,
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
    const context = await browser.newContext({ viewport: { width, height: 1000 } })
    const page = await context.newPage()
    page.on('pageerror', error => journey.errors.push(error.message))
    await routeStorefront(context, h)
    await context.route('**/signin?**', async route => {
      const url = new URL(route.request().url())
      const response = await h.request(url.pathname + url.search, { as: '' })
      await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) })
    })
    await context.route('https://checkout.stripe.com/**', route => route.fulfill({ status: 200, body: 'Test hosted checkout' }))
    return { context, page }
  }

  const guest = await shopper(390)
  await guest.page.goto(ready.url + '/shop')
  await addShopItem(guest.page, 'Ceramic mug', 2)
  const stored = await guest.context.cookies(ready.url)
  assert.equal(stored.find(cookie => cookie.name === 'stall_cart')?.httpOnly, true)
  const revisit = await shopper(390)
  await revisit.context.addCookies(stored.filter(cookie => cookie.name === 'stall_cart'))
  await guest.context.close()
  const mobile = revisit.page
  await mobile.goto(ready.url + '/shop')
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
  await expect(guestReview).toContainText('Gift cards · unavailable')
  await expect(guestReview).toContainText('Tax · no tax recorded')
  await expect(guestReview).toContainText('Enjoy the mug')
  await expect(guestReview.getByRole('heading')).toBeFocused()
  await capture('guest-review', mobile.locator('#basket'), mobile)
  await mobile.getByRole('button', { name: 'Pay $22.25 with Stripe', exact: true }).click()
  await mobile.waitForURL('https://checkout.stripe.com/**')
  const guestSession = [...edge.sessions.values()][0]
  assert.equal(guestSession.amount_total, 2225)
  assert.equal((await deliverWebhook(h, secret, edge.pay(guestSession.id))).response.status, 200)
  const guestOrder = (await h.api('/api/stall/state')).orders.find(order => order.id === guestSession.client_reference_id)
  assert.equal(guestOrder.shopper.address.line1, '1 Main St')
  assert.equal(guestOrder.shopper.answers.source, 'Friend')
  assert.equal(guestOrder.shopper.note, 'Please ring the bell')
  assert.equal(guestOrder.shopper.giftMessage, 'Enjoy the mug')
  assert.equal(guestOrder.shopper.giftReceipt, true)

  const { context, page } = await shopper(1440)
  await page.goto(ready.url + '/shop/linen-tee')
  await page.getByRole('button', { name: 'S', exact: true }).click()
  await page.getByRole('button', { name: /^Add to basket/ }).click()
  await page.getByRole('link', { name: 'Review your basket and check out' }).waitFor()
  await page.getByRole('button', { name: 'M', exact: true }).click()
  await page.getByRole('button', { name: /^Add to basket/ }).click()
  await page.getByRole('link', { name: 'Review your basket and check out' }).click()
  const basket = page.getByRole('region', { name: 'Your basket' })
  await expect(basket.getByRole('button', { name: /^Remove / })).toHaveCount(2)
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
  const guestCookie = (await context.cookies(ready.url)).find(cookie => cookie.name === 'stall_cart')
  assert.ok(guestCookie)
  async function signIn(mailbox) {
    const session = await h.signIn(mailbox), separator = session.indexOf('=')
    await context.addCookies([{ name: session.slice(0, separator), value: session.slice(separator + 1), url: ready.url, httpOnly: true, sameSite: 'Lax' }])
    await page.goto(ready.url + '/shop#basket')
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
  await move.click()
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
  await expect(basket.getByRole('alert')).toContainText(/changed/i)
  await expect(stale).toHaveCount(0)
  await expect(basket.getByRole('button', { name: /^Remove / })).toHaveCount(2)
  assert.equal(edge.sessions.size, 1, 'the stale review could not start payment')
  await capture('price-changed', basket, page)
  await basket.getByRole('button', { name: 'Review order', exact: true }).click()
  await expect(basket.getByLabel('Reviewed order totals')).toContainText('$64.25')
  await capture('fresh-review', basket, page)

  edge.loseNextCheckoutResponse()
  await basket.getByRole('button', { name: 'Pay $64.25 with Stripe', exact: true }).click()
  await expect(basket.getByRole('button', { name: 'Continue to Stripe' })).toBeVisible()
  await page.reload()
  await basket.getByRole('button', { name: 'Continue to Stripe' }).click()
  await page.waitForURL('https://checkout.stripe.com/**')
  assert.deepEqual([...edge.sessions.values()].map(session => session.amount_total), [2225, 6425], 'retry recovered one checkout at the fresh total')
  assert.deepEqual(journey.errors, [])
  await journey.dev.assertRunning()
  console.log('PASS CART-001 guest purchase, persistent browser cart, matching-account handoff, repricing and checkout recovery at desktop and phone widths')
} catch (error) { journeyError = error; throw error }
finally { await journey?.finish(journeyError) }
