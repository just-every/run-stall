import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'
import { archive, installation, restore } from '../api/harness.mjs'
import { storedOrder } from '../api/parcel-claim-fixture.mjs'
import { preClaimsArchive } from '../api/pre-claims-archive.mjs'

const h = await installation({ built: true })
let browser
try {
 browser = await chromium.launch({ headless: true })
 const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' })
 // Serve the emitted Worker and its assets at the test installation's origin.
 await context.route(h.origin + '/**', async route => {
  const request = route.request(), method = request.method()
  const response = await h.mf.dispatchFetch(request.url(), {
   method, redirect: 'manual',
   headers: { ...request.headers(), host: new URL(h.origin).host, cookie: h.cookie },
   ...(!['GET', 'HEAD'].includes(method) ? { body: request.postDataBuffer() } : {}),
  })
  const headers = Object.fromEntries(response.headers)
  delete headers['content-encoding']
  delete headers['content-length']
  await route.fulfill({ status: response.status, headers, body: Buffer.from(await response.arrayBuffer()) })
 })
 const page = await context.newPage(), errors = []
 page.on('pageerror', error => errors.push(error.message))
 const owner = (await h.api('/auth/session')).operator.id
 const beforeClaims = await installation({ built: true, throughMigration: '0056_storefront_contact.sql' })
 let order
 try {
  order = await storedOrder(beforeClaims, 'parcel-order')
  assert.equal((await restore(h, await preClaimsArchive(beforeClaims))).phase, 'complete')
 } finally {
  await beforeClaims.close()
 }
 const restored = await h.api('/api/stall/orders/parcel-claims?orderId=' + order.id)
 assert.deepEqual(restored.claims, [])
 assert.deepEqual(restored.dispatches, [{ id: order.shipment.pierShipmentId, reference: order.shipment.reference }])
 const upgraded = await archive(h)
 const saved = upgraded.filter(record => record.kind === 'part').flatMap(part => part.items)
  .find(item => item.kind === 'row' && item.table === 'st_orders' && item.row.id === order.id)
 assert.deepEqual(JSON.parse(saved.row.value_json).shipment, order.shipment)
 const draft = await h.command('refund.prepare', { orderId: order.id, revision: order.revision, kind: 'goodwill', amountCents: 500, reason: 'Parcel damage' })
 const approved = await h.command('refund.approve', { orderId: order.id, revision: draft.revision })
 const [refund] = approved.refunds

 const setup = await h.mf.dispatchFetch(h.origin + '/setup', {
  method: 'POST', redirect: 'manual',
  headers: { 'content-type': 'application/x-www-form-urlencoded', origin: h.origin, cookie: h.cookie },
  body: 'confirm=yes',
 })
 assert.equal(setup.status, 303)
 await page.goto(h.origin + '/app#orders/' + order.id)
 const claims = page.getByRole('region', { name: 'Parcel claims' })
 await claims.getByText('Open a parcel claim', { exact: true }).click()
 const open = claims.getByRole('form', { name: 'Open a parcel claim' })
 await open.getByLabel('Issue').selectOption('damaged')
 await open.getByLabel('Responsible staff member').selectOption(owner)
 await open.getByLabel('Evidence').fill('Photograph showed a crushed carton.')
 await open.getByRole('button', { name: 'Open claim', exact: true }).click()
 await claims.getByRole('heading', { name: 'Damaged parcel · Open' }).waitFor()
 await page.setViewportSize({ width: 390, height: 1000 })
 await claims.getByText('Edit claim', { exact: true }).focus()
 await page.keyboard.press('Enter')
 const edit = claims.getByRole('form', { name: 'Update parcel claim' })
 await edit.getByLabel('Evidence').fill('My draft includes the packing slip.')
 await edit.getByLabel('Carrier claim reference').fill('CLAIM-824')
 await edit.getByLabel('Insurance reference').fill('POLICY-42')
 const [opened] = (await h.api('/api/stall/orders/parcel-claims?orderId=' + order.id)).claims
 await h.command('order.claim.update', { orderId: order.id, claimId: opened.id, revision: opened.revision, assigneeId: owner, evidence: 'Carrier inspected the carton.' })
 await edit.getByRole('button', { name: 'Save claim' }).click()
 await claims.getByRole('paragraph').filter({ hasText: 'Carrier inspected the carton.' }).waitFor()
 const confirmRevision = edit.getByRole('button', { name: 'Use current claim revision' })
 await confirmRevision.waitFor()
 assert.equal(await edit.getByRole('button', { name: 'Save claim' }).isDisabled(), true)
 assert.equal(await edit.getByLabel('Evidence').inputValue(), 'My draft includes the packing slip.')
 assert.equal(await edit.getByLabel('Carrier claim reference').inputValue(), 'CLAIM-824')
 assert.equal(await edit.getByLabel('Insurance reference').inputValue(), 'POLICY-42')
 await confirmRevision.click()
 await edit.getByRole('button', { name: 'Save claim' }).click()
 await claims.getByText('Carrier claim reference · CLAIM-824', { exact: true }).waitFor()
 await claims.getByText('Close claim', { exact: true }).click()
 const close = claims.getByRole('form', { name: 'Close parcel claim' })
 await close.getByLabel('Approved resolution').selectOption('refund:' + refund.id)
 await close.getByLabel('Decision').fill('Completed the agreed partial refund.')
 await close.getByRole('button', { name: 'Record resolution' }).click()
 await claims.getByRole('heading', { name: 'Damaged parcel · Closed' }).waitFor()

 await page.reload()
 await claims.getByText('Completed the agreed partial refund.', { exact: true }).waitFor()
 await claims.getByText('Insurance reference · POLICY-42', { exact: true }).waitFor()
 const current = (await h.api('/api/stall/orders')).orders.find(value => value.id === order.id)
 assert.deepEqual(current.shipment, order.shipment)
 assert.deepEqual(current.refunds, approved.refunds)
 for (const width of [1440, 390]) {
  await page.setViewportSize({ width, height: 1000 })
  await claims.getByRole('heading', { name: 'Damaged parcel · Closed' }).waitFor()
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `Order panel overflows at ${width}px`)
 }
 assert.deepEqual(errors, [])
 console.log('PASS ORDER-004 restored a pre-claim archive, opened a claim at 1440px, recovered a stale draft and closed the claim at 390px, then checked the saved claim at both widths')
} finally {
 await browser?.close()
 await h.close()
}
