import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { chromium, expect } from '@playwright/test'
import { installation } from '../api/harness.mjs'
import { publish } from '../api/network.mjs'
import { volumeStock } from '../api/volume-stock.mjs'
import { finishCleanup } from '../owned-dev.mjs'

// Run after rer build. Only the outbound mail and stock providers are simulated.

const stock = volumeStock(['MUG'])
let h, browser, journeyError, stockAnswers = true
try {
  h = await installation({ built: true, bindings: { PIER_ORIGIN: 'https://stock.example.test', PIER_SESSION: 'test-stock-network-edge', PIER_CUSTOMER_ID: 'shop' },
    outboundService: request => stockAnswers && new URL(request.url).hostname === 'stock.example.test' ? stock.forward(request) : new Response(null, { status: 502 }) })
  const { origin } = h
  browser = await chromium.launch({ headless: true, args: ['--use-mock-keychain', '--password-store=basic', '--ignore-certificate-errors'] })
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
  const page = await context.newPage(), errors = []
  page.on('pageerror', error => errors.push(error.message))
  const apiPath = '/api/stall/contact'
  const checkWidths = async () => {
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 1000 })
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `Page overflows at ${width}px`)
    }
  }

  // Pier is connected and Stripe is not. A visitor learns only whether the shop takes orders.
  const shopFront = page.locator('main'), provider = /Pier|Stripe|provider|connect/i, closed = 'The shop does not take orders yet'
  await page.goto(origin + '/shop')
  await expect(page.getByRole('heading', { name: 'No products available yet' })).toBeVisible()
  await expect(shopFront).not.toContainText(closed)
  await expect(shopFront).not.toContainText(provider)
  await publish(h, 'MUG', 'Ceramic mug', 1600)
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Ceramic mug' })).toBeVisible()
  await expect(page.getByText(closed + '.', { exact: true })).toBeVisible()
  await expect(shopFront).not.toContainText(provider)
  await checkWidths()
  stockAnswers = false
  await page.getByRole('button', { name: 'Refresh availability' }).click()
  await expect(page.getByRole('alert')).toHaveText('Availability could not be refreshed. Please try again.')
  await page.reload()
  await expect(page.getByRole('heading', { name: closed })).toBeVisible()
  await expect(shopFront).not.toContainText(provider)
  await page.goto(origin + '/shop/ceramic-mug')
  await expect(page.getByRole('alert')).toHaveText(closed + '. Please try again later.')
  await expect(shopFront).not.toContainText(provider)
  stockAnswers = true

  await page.goto(origin + '/shop')
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Contact', exact: true }).click()
  await page.waitForURL(url => url.pathname === '/shop/contact')
  const document = await h.request('/shop/contact', { as: '' })
  assert.equal(document.status, 200)
  assert.match(await document.text(), /Contact the shop/)
  assert.equal((await h.request('/shop/contact/product', { as: '' })).status, 404)
  const form = page.getByRole('form', { name: 'Contact the shop' })
  await expect(form).toBeVisible()
  await checkWidths()
  const email = form.getByLabel('Your email'), reference = form.getByLabel('Order reference (optional)'), message = form.getByLabel('Message')
  await email.fill('shopper@example.test')
  await reference.fill('TEST-41')
  await message.fill('   ')
  const invalidSubmission = page.waitForRequest(request => new URL(request.url()).pathname === apiPath)
  await form.getByRole('button', { name: 'Send message' }).click()
  await expect(form.getByRole('alert')).toContainText('Message is required')
  await expect(reference).toHaveValue('TEST-41')
  await expect(email).toHaveValue('shopper@example.test')
  await message.fill('Can you help me find the tracking number?')
  const submitted = page.waitForResponse(response => new URL(response.url()).pathname === apiPath)
  await form.getByRole('button', { name: 'Send message' }).click()
  await expect(form.getByRole('status')).toHaveText('Your message was received.')
  await expect(message).toHaveValue('')
  const response = await submitted
  assert.equal(response.status(), 202)
  const valid = response.request().postDataJSON()
  assert.ok(valid.submissionId)
  assert.notEqual(valid.submissionId, (await invalidSubmission).postDataJSON().submissionId)
  const replay = await h.api(apiPath, valid, { as: '', status: 202 })
  assert.deepEqual(replay, { received: true })

  const spam = await page.evaluate(async path => {
    const send = async fields => {
      const id = crypto.randomUUID()
      const response = await fetch(path, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ submissionId: id, email: 'script@example.test', ...fields }),
      })
      return { id, status: response.status, body: await response.json() }
    }
    const trapped = []
    for (let i = 0; i < 3; i++) trapped.push(await send({ message: 'Script filled the hidden field', website: 'automated input' }))
    return [...trapped, await send({ message: '<img src=x onerror=alert(1)> Script exceeded the sender limit' })]
  }, apiPath)
  for (const item of spam) {
    assert.equal(item.status, 202)
    assert.deepEqual(item.body, { received: true })
  }
  assert.equal(h.messages.length, 1)
  const [mail] = h.messages
  assert.deepEqual(mail.to, ['owner@example.test'])
  assert.equal(mail.reply_to, 'shopper@example.test')
  assert.match(mail.text, /Order reference: TEST-41/)
  assert.match(mail.text, /Can you help me find the tracking number\?/)
  await h.api(apiPath + '/inbox', undefined, { as: '', status: 401 })

  await context.addCookies(h.cookie.split('; ').map(cookie => {
    const equals = cookie.indexOf('=')
    return { name: cookie.slice(0, equals), value: cookie.slice(equals + 1), url: origin }
  }))
  await page.goto(origin + '/setup')
  await page.getByRole('checkbox').check()
  await page.getByRole('button', { name: 'Finish setup' }).click()
  await page.waitForURL(url => url.pathname === '/app')
  // The owner is told exactly which connections are missing, and keeps the guides.
  await page.goto(origin + '/app#connections')
  const connections = page.locator('#connections')
  await expect(connections.getByText('Still to connect: Stripe checkout, Payment confirmations.', { exact: true })).toBeVisible()
  await expect(connections.getByRole('link', { name: 'Pier and Stripe connection guide' })).toBeVisible()
  await expect(connections.getByRole('link', { name: 'Stripe setup guide' })).toBeVisible()
  await page.goto(origin + '/app#requests')
  const inbox = page.getByRole('region', { name: 'Storefront messages' })
  const article = id => inbox.getByRole('article', { name: `Message ${id}`, exact: true })
  const clean = article(valid.submissionId)
  await expect(clean).toContainText('Order reference: TEST-41')
  await expect(clean).toContainText('Can you help me find the tracking number?')
  await expect(clean).toContainText('Email accepted by the mail provider')
  for (const item of spam) await expect(article(item.id)).toContainText('Held for spam review')
  await expect(article(spam[0].id)).toContainText('Hidden field filled')
  const overLimit = article(spam.at(-1).id)
  await expect(overLimit).toContainText('Sender submission limit reached')
  await expect(overLimit).toContainText('<img src=x onerror=alert(1)>')
  await expect(overLimit.locator('img')).toHaveCount(0)
  await expect(inbox.getByRole('article')).toHaveCount(5)
  await checkWidths()

  const older = randomUUID()
  const insert = h.db.prepare("INSERT INTO st_contact_messages(id,email,message,received_at,review_reason,mail_status) VALUES (?,?,?,?,'honeypot','held')")
  await h.db.batch(Array.from({ length: 96 }, (_, index) => insert.bind(index === 0 ? older : randomUUID(), 'script@example.test', 'Held message', Date.now() - 60000 + index)))
  await page.getByRole('button', { name: 'Refresh requests', exact: true }).click()
  await expect(article(older)).toHaveCount(0)
  await inbox.getByRole('button', { name: 'Load older storefront messages' }).click()
  await expect(article(older)).toContainText('Held for spam review')

  // Model a published listing whose handle predates the storefront contact route.
  await h.db.prepare('INSERT INTO st_products(id,value_json,revision) VALUES (?,?,?)').bind('CONTACT', JSON.stringify({
    sku: 'CONTACT', name: 'Contact notebook', description: 'A plain notebook', unitCents: 600, active: true,
    approval: { by: 'test-owner', at: new Date().toISOString(), revision: 'published', version: 1 },
  }), 'published').run()
  await page.goto(origin + '/shop/contact')
  await expect(form).toBeVisible()
  await page.getByRole('link', { name: 'View product: Contact notebook' }).click()
  await page.waitForURL(url => url.pathname === '/shop/contact/product')
  await expect(page).toHaveTitle('Contact notebook')
  const product = await h.request('/shop/contact/product', { as: '' })
  assert.equal(product.status, 200)
  assert.match(await product.text(), /"sku":"CONTACT"/)
  assert.deepEqual(errors, [])
  console.log('PASS STORE-003 storefront contact, one simulated email with Reply-To, paged spam review, and access to a published contact-handle product')
} catch (error) { journeyError = error; throw error }
finally { await finishCleanup(async () => { try { await browser?.close() } finally { await h?.close() } }, journeyError) }
