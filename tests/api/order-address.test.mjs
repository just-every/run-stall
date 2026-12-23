// A customer typed the wrong house number. Staff mend it while the goods are still here, and never after.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import test from 'node:test'
import { installation } from './harness.mjs'
import { deliverWebhook, publish, purchase, stripeEdge } from './network.mjs'
import { volumeStock } from './volume-stock.mjs'

test('ORDER-001 staff correct the street of a paid order before it leaves and keep the address the customer paid with', { timeout: 120_000 }, async () => {
 const stock = volumeStock(['MUG-BLUE']), edge = stripeEdge({ forward: stock.forward }), secret = randomBytes(32).toString('hex')
 const h = await installation({ outboundService: edge.handle, bindings: {
  PIER_ORIGIN: 'https://stock.example.test', PIER_SESSION: 'test-stock-network-edge', PIER_CUSTOMER_ID: 'shop', STRIPE_SECRET_KEY: 'test-network-edge', STRIPE_WEBHOOK_SECRET: secret } })
 try {
  await publish(h, 'MUG-BLUE', 'Blue ceramic mug', 2450)
  const bought = await purchase(h, edge, { email: 'typo@example.test', skus: ['MUG-BLUE'], quantities: [1] })
  await deliverWebhook(h, secret, edge.pay(bought.session.id))
  const read = async () => (await h.api('/api/stall/state')).orders.find(order => order.id === bought.orderId)
  const paid = await read(), was = paid.shippingDetails
  const fix = { orderId: paid.id, revision: paid.revision, name: was.name, line1: '181 Corrected Street', line2: '', city: was.address.city }
  const correct = (change, options) => h.command('order.address.correct', { ...fix, ...change }, options)

  const { token } = await h.api('/api/stall/agent-token', {})
  await correct({}, { as: '', headers: { authorization: `Bearer ${token}` }, status: 403 })
  await correct({ line1: was.address.line1, line2: was.address.line2 }, { status: 400 })
  const mended = await correct({ postal_code: '00000', state: 'ZZ' })
  assert.deepEqual(mended.shippingDetails, { name: was.name, address: { ...was.address, line1: '181 Corrected Street', line2: '' } })
  assert.ok(mended.notes.at(-1).text.includes(was.address.line1), 'the address paid with stays on record')
  assert.deepEqual([mended.totalCents, mended.payment, mended.status], [paid.totalCents, paid.payment, 'reserved'])
  await correct({ line1: '5 Late Street' }, { status: 409 })

  // A payment notice that arrives again does not bring the old street back.
  await deliverWebhook(h, secret, edge.pay(bought.session.id))
  const ready = await read()
  assert.equal(ready.shippingDetails.address.line1, '181 Corrected Street')

  const draft = await h.command('shipment.prepare', { orderId: ready.id, revision: ready.revision, reference: 'USPS 9400 2222' })
  const sent = await h.command('shipment.approve', { orderId: draft.id, revision: draft.revision })
  assert.equal((await correct({ revision: sent.revision, line1: '5 Late Street' }, { status: 409 })).error.code, 'ADDRESS_FIXED')
 } finally { await h.close() }
})
