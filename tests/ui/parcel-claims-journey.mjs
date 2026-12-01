import assert from 'node:assert/strict'
import { storedOrder } from '../api/parcel-claim-fixture.mjs'
import { startJourney } from './journey-kit.mjs'

let journey, failure
try {
 journey = await startJourney({ name: 'parcel-claims', skus: [] })
 const { h, page, ready } = journey
 const owner = (await h.api('/auth/session')).operator.id
 const order = await storedOrder(h, 'parcel-order')
 const draft = await h.command('refund.prepare', { orderId: order.id, revision: order.revision, kind: 'goodwill', amountCents: 500, reason: 'Parcel damage' })
 const approved = await h.command('refund.approve', { orderId: order.id, revision: draft.revision })
 const [refund] = approved.refunds

 await page.goto(ready.url + '/app#orders/' + order.id)
 const claims = page.getByRole('region', { name: 'Parcel claims' })
 await claims.getByText('Open a parcel claim', { exact: true }).click()
 const open = claims.getByRole('form', { name: 'Open a parcel claim' })
 await open.getByLabel('Issue').selectOption('damaged')
 await open.getByLabel('Responsible staff member').selectOption(owner)
 await open.getByLabel('Evidence').fill('Photograph showed a crushed carton.')
 await open.getByRole('button', { name: 'Open claim', exact: true }).click()
 await claims.getByRole('heading', { name: 'Damaged parcel · Open' }).waitFor()
 await claims.getByText('Edit claim', { exact: true }).click()
 const edit = claims.getByRole('form', { name: 'Update parcel claim' })
 await edit.getByLabel('Carrier claim reference').fill('CLAIM-824')
 await edit.getByLabel('Insurance reference').fill('POLICY-42')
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
 await journey.capture('closed-claim', claims)
 assert.deepEqual(journey.errors, [])
 await journey.dev.assertRunning()
 console.log('PASS ORDER-004 parcel claim opened, edited and closed from the order panel at 1440px and 390px')
} catch (error) {
 failure = error
 throw error
} finally {
 await journey?.finish(failure)
}
