// A shopper who paid without an account gets back to the order by mail: see it, and ask for a return.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import test from 'node:test'
import { installation } from './harness.mjs'
import { deliverWebhook, publish, purchase, stripeEdge } from './network.mjs'
import { volumeStock } from './volume-stock.mjs'

test('RETURN-001 a paying guest asks for the order link by email and opens only that order', { timeout: 120_000 }, async () => {
 const stock = volumeStock(['MUG-BLUE']), edge = stripeEdge({ forward: stock.forward }), secret = randomBytes(32).toString('hex')
 let refuse = false
 const h = await installation({ outboundService: edge.handle, mailResponse: () => refuse ? new Response(null, { status: 422 }) : undefined, bindings: {
  PIER_ORIGIN: 'https://stock.example.test', PIER_SESSION: 'test-stock-network-edge', PIER_CUSTOMER_ID: 'shop', STRIPE_SECRET_KEY: 'test-network-edge', STRIPE_WEBHOOK_SECRET: secret } })
 try {
  await publish(h, 'MUG-BLUE', 'Blue ceramic mug', 2450)
  const buy = async (email, paid = true) => {
   const bought = await purchase(h, edge, { email, skus: ['MUG-BLUE'], quantities: [1] })
   if (paid) assert.equal((await deliverWebhook(h, secret, edge.pay(bought.session.id))).response.status, 200)
   return bought.orderId
  }
  const orderId = await buy('guest@example.test')
  await buy('other@example.test')
  await buy('unpaid@example.test', false)
  const ask = (email, status = 202) => h.api('/api/stall/guest-order/mail', { email }, { as: '', status })
  const open = (token, status = 200) => h.api('/api/stall/guest-order', undefined, { as: '', status, headers: { 'X-Stall-Order-Token': token } })
  const tokens = message => [...message.text.matchAll(/\/order#orderLink=([a-f0-9]{64})/g)].map(match => match[1])

  // The provider refused the first mail, so nothing is held back from the next request.
  const before = h.messages.length
  refuse = true
  const reply = await ask('guest@example.test')
  refuse = false
  assert.deepEqual(await ask('Guest@Example.test'), reply)
  const mail = h.messages.at(-1), [token, ...more] = tokens(mail)
  assert.deepEqual([[mail.to].flat(), more.length], [['guest@example.test'], 0])
  const shown = await open(token)
  assert.deepEqual([shown.orderId, shown.order.lines[0].quantity], [orderId, 1])

  // Strangers, unpaid orders and a second press get the same words and no mail.
  const count = h.messages.length
  assert.equal(count, before + 2)
  for (const email of ['stranger@example.test', 'unpaid@example.test', 'guest@example.test']) assert.deepEqual(await ask(email), reply)
  assert.equal(h.messages.length, count)
  assert.equal((await open(token)).orderId, orderId, 'the mailed link still works')
  await ask('no address', 400)
 } finally { await h.close() }
})
