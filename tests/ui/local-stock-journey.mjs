import assert from 'node:assert/strict'
import { expect } from '@playwright/test'
import { startJourney } from './journey-kit.mjs'
import { installation } from '../api/harness.mjs'
import { deliverWebhook, purchase } from '../api/network.mjs'

let journey, journeyError
try {
 journey = await startJourney({
  name: 'local-stock',
  skus: [],
  installationFactory: kit => installation({
   bindings: { STRIPE_SECRET_KEY: 'sk_test_stock_fixture', STRIPE_WEBHOOK_SECRET: kit.secret },
   outboundService: kit.edge.handle,
  }),
 })
 const { h, page, ready, edge, secret } = journey
 const sku = 'LOCAL-BROWSER-CUP'
 await h.command('product.prepare', { sku, name: 'Local cup', description: '', unitCents: 2400, active: true })
 await page.goto(ready.url + '/app#products/' + sku)
 await page.getByText('Stock · Main stockroom', { exact: true }).click()
 const stock = page.getByRole('form', { name: 'Stock count for ' + sku })
 await stock.getByLabel('On hand').fill('1')
 await stock.getByLabel('Reason').selectOption('received')
 await stock.getByRole('button', { name: 'Start tracking in Stall' }).click()
 await expect(stock.getByText('1 on hand · 0 committed · 1 available')).toBeVisible()
 await page.getByRole('button', { name: /^Approve & publish revision/ }).click()
 await expect.poll(async () => (await h.api('/api/stall/catalogue')).items.length).toBe(1)

 await purchase(h, edge, { skus: [sku], quantities: [1] }).then(async order => {
  for (const width of [1440, 390]) {
   await page.setViewportSize({ width, height: 1000 })
   await page.goto(ready.url + '/shop')
   await expect(page.getByText(/Held at checkout · check again in about \d+ minutes/)).toBeVisible()
   await expect(page.getByRole('spinbutton', { name: 'Quantity for Local cup' })).toBeDisabled()
   assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
  }
  const expired = await deliverWebhook(h, secret, edge.expire(order.session.id), { type: 'checkout.session.expired' })
  assert.equal(expired.response.status, 200)
 })
 await page.getByRole('button', { name: 'Refresh availability' }).click()
 await expect(page.getByRole('spinbutton', { name: 'Quantity for Local cup' })).toBeEnabled()
 assert.deepEqual(journey.errors, [])
 await journey.dev.assertRunning()
 console.log('STOCK-003 browser journey passed: set and publish an opening count without Pier, show the hold at 1440 and 390, and make the unit buyable after release.')
} catch (error) { journeyError = error; throw error }
finally { await journey?.finish(journeyError) }
