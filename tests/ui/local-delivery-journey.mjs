import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { installation } from '../api/harness.mjs'
import { startJourney } from './journey-kit.mjs'

const email = 'owner@example.test', instructions = 'Leave at the studio door'
const reason = 'The gate was locked'

let journey, journeyError
try {
 journey = await startJourney({
  name: 'local-delivery',
  skus: ['SC-MUG-SALT'],
  installationFactory: () => installation({
   entry: resolve('tests/api/demo-worker.ts'),
   bindings: { RER_DEMO: '1' },
   outboundService: () => { throw new Error('Demo requests must stay local') },
  }),
 })
 const { h, page, ready, capture } = journey
 await h.command('shipping.place', { kind: 'delivery', value: { zipPrefixes: ['875'], feeCents: 500, minimumCents: 0, instructions } })
 const item = (await h.api('/api/stall/catalogue')).items.find(item => item.sku === 'SC-MUG-SALT')
 assert.ok(item && Number(item.available) >= 2)

 await page.goto(ready.url + '/shop')
 await page.getByLabel('Quantity for ' + item.name, { exact: true }).fill('2')
 await page.getByLabel('Email for your order', { exact: true }).fill(email)
 await page.getByLabel('ZIP code for shipping options', { exact: true }).fill('87501')
 await page.getByRole('radio', { name: /^Local delivery · \$5\.00/ }).check()
 await page.getByRole('button', { name: 'Review order', exact: true }).click()
 await page.getByRole('button', { name: /^Pay .* with Stripe$/ }).click()
 await page.waitForURL(url => url.pathname === '/order')
 const orderId = new URL(page.url()).searchParams.get('orderId')
 assert.ok(orderId)
 await page.getByRole('link', { name: 'View delivery progress', exact: true }).click()
 await page.getByRole('article', { name: 'Order ' + orderId, exact: true }).getByText('Awaiting local delivery', { exact: false }).waitFor()
 const openDesk = async () => {
  await page.goto(ready.url + '/app#orders')
  await page.getByRole('navigation', { name: 'Order status' }).getByRole('button', { name: /^Local delivery/ }).click()
  await page.getByRole('table', { name: 'Orders', exact: true }).getByRole('button', { name: 'Order ' + orderId.replaceAll('-', '').slice(0, 4).toUpperCase(), exact: true }).click()
  await page.getByRole('region', { name: 'Local delivery progress', exact: true }).waitFor()
 }
 const progress = page.getByRole('region', { name: 'Local delivery progress', exact: true })
 const shopperProgress = async label => {
  await page.goto(ready.url + '/order')
  const card = page.getByRole('article', { name: 'Order ' + orderId, exact: true })
  await card.getByText(label, { exact: false }).first().waitFor()
  await card.getByText('Delivery, refunds and requests', { exact: true }).click()
  await progress.getByText(instructions, { exact: false }).waitFor()
  assert.equal(await card.getByRole('link', { name: 'Track shipment' }).count(), 0)
  assert.ok(!(await card.innerText()).includes(reason))
  return card
 }
 const dispatches = async () => {
  const { pierWork } = await h.api('/api/stall/operations')
  return pierWork.records.filter(work => work.orderId === orderId && work.kind === 'dispatch.create')
 }
 await openDesk()
 const address = progress.getByLabel('Delivery address', { exact: true })
 assert.match(await address.innerText(), /412 Agua Fria Street\s+Santa Fe, NM 87501/)
 await progress.getByRole('button', { name: 'Mark out for delivery', exact: true }).click()
 await progress.getByRole('button', { name: 'Confirm delivery', exact: true }).waitFor()
 const firstDispatch = await dispatches()
 assert.equal(firstDispatch.length, 1)
 assert.equal(firstDispatch[0].attempts, 1)
 await shopperProgress('Out for delivery')

 await openDesk()
 await progress.getByRole('button', { name: 'Record failed attempt', exact: true }).click()
 await progress.getByLabel('Reason for the failed attempt').fill(reason)
 await progress.getByRole('button', { name: 'Save failed attempt', exact: true }).click()
 await progress.getByRole('button', { name: 'Send out for retry', exact: true }).waitFor()
 const retryRow = page.getByRole('table', { name: 'Orders', exact: true }).getByRole('row', { name: /Ready for retry/ })
 await retryRow.waitFor()
 await progress.getByText(reason, { exact: true }).waitFor()
 await capture('SHIP-007-ready-for-retry', progress)
 const retry = await shopperProgress('Ready for retry')
 await retry.getByText('Failed delivery attempt', { exact: false }).waitFor()
 await capture('SHIP-007-shopper-retry', retry)

 await openDesk()
 await progress.getByRole('button', { name: 'Send out for retry', exact: true }).click()
 await progress.getByRole('button', { name: 'Confirm delivery', exact: true }).click()
 await page.getByText('No open local deliveries.', { exact: true }).waitFor()
 const delivered = await shopperProgress('Delivered')
 assert.equal(await progress.getByText('Out for delivery', { exact: false }).count(), 2)
 await capture('SHIP-007-shopper-delivered', delivered)

 const final = (await h.api('/api/stall/state')).orders.find(order => order.id === orderId)
 assert.equal(final.localDelivery.status, 'delivered')
 assert.equal(final.status, 'shipped')
 assert.equal(final.shipment, undefined)
 assert.deepEqual(await dispatches(), firstDispatch)
 assert.equal(h.messages.length, 0)
 assert.deepEqual(journey.errors, [])
 await journey.dev.assertRunning()
 console.log('PASS SHIP-007 demo checkout, failed stop, retry and shopper history at 1440 and 390 with one stock dispatch')
} catch (error) {
 journeyError = error
 throw error
} finally {
 if (journey) await journey.finish(journeyError)
}
