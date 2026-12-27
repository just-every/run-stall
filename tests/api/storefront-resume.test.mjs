// STALL_BUILT=1 exercises the emitted Worker with the same public and manager requests.
import test from 'node:test'
import assert from 'node:assert/strict'
import { installation } from './harness.mjs'
import { visitor } from './analytics-fixture.mjs'
import { deliverWebhook, publish, stripeEdge } from './network.mjs'
import { volumeStock } from './volume-stock.mjs'

const basket = '/api/stall/cart?storefront=1', checkout = '/api/stall/cart/checkout', confirm = '/api/stall/checkout/confirm'
const sku = 'MUG-BLUE', lines = [{ sku, quantity: 1 }]
const address = { name: 'Sam Lee', line1: '1 Maker Lane', city: 'Austin', state: 'TX', postal_code: '78702', country: 'US' }

async function shop(t) {
 const stock = volumeStock([sku]), secret = crypto.randomUUID()
 stock.setAvailable(sku, '4')
 // Simulate the provider's live-mode flag so the manager's normal sales report applies.
 const stripe = stripeEdge({ forward: stock.forward, livemode: true })
 let offline = false
 const h = await installation({
  built: process.env.STALL_BUILT === '1',
  bindings: { PIER_ORIGIN: 'https://stock.example.test', PIER_SESSION: 'test-stock-network-edge', PIER_CUSTOMER_ID: 'shop', STRIPE_SECRET_KEY: 'test-network-edge', STRIPE_WEBHOOK_SECRET: secret },
  outboundService: request => offline && new URL(request.url).hostname === 'api.stripe.com' ? new Response('', { status: 503 }) : stripe.handle(request),
 })
 t.after(() => h.close())
 await publish(h, sku, 'Blue mug', 1000)
 const report = () => h.api('/api/stall/analytics/report')
 const orders = async () => (await h.api('/api/stall/orders')).orders
 const available = async () => (await h.api('/api/stall/catalogue', undefined, { as: '' })).items[0].available
 const effects = () => ({
  creates: stripe.calls.filter(c => c.method === 'POST' && c.path === '/v1/checkout/sessions').length,
  sessions: stripe.sessions.size, paid: [...stripe.sessions.values()].filter(s => s.payment_status === 'paid').length,
  reservations: stock.orders.size, payments: stock.payments.size, shipments: stock.shipments.size,
 })
 return { h, stripe, stock, report, orders, available, effects, offline: value => { offline = value },
  notify: (session, options) => deliverWebhook(h, secret, session, options) }
}

async function start(buyer) {
 const { cart } = await buyer.call(basket, { lines, customerEmail: 'buyer@example.test', shopper: { address } })
 return reviewAndPay(buyer, cart)
}

async function reviewAndPay(buyer, cart, status = 200) {
 const ref = { cartId: cart.id, revision: cart.revision }
 const { reviewToken } = await buyer.call('/api/stall/cart/review', ref)
 return buyer.call(checkout, { ...ref, reviewToken }, { status })
}

// No old review, receipt, analytics cookies or order identifier. Only the guest cart survives.
async function returnToShop(h, original) {
 const cookie = original.cookie().split('; ').find(c => c.startsWith('stall_cart='))
 assert.ok(cookie)
 const buyer = visitor(h, cookie)
 await buyer.consent()
 await buyer.event('visit', '/shop?utm_source=return')
 const { cart, resumeToken } = await buyer.call(basket)
 assert.ok(cart.locked && resumeToken)
 const intent = { cartId: cart.id, revision: cart.revision, reviewToken: resumeToken }
 return { buyer, intent, resume: (status = 200) => buyer.call(checkout, intent, { status }) }
}

test('only confirmed expiry frees a basket for fresh review, then a lost checkout reply resumes and fulfils one order', async t => {
 const { h, stripe, stock, orders, effects, available, offline, notify, report } = await shop(t)
 const first = visitor(h)
 await first.consent()
 await first.event('visit', '/shop?utm_source=flyer')
 await start(first) // The shop returned a redirect, but the shopper never opened it.
 const previous = await returnToShop(h, first)
 const [expired] = stripe.sessions.values()
 assert.equal((await previous.resume()).url, expired.url)
 offline(true)
 assert.equal((await previous.resume(503)).error.code, 'STRIPE_UNAVAILABLE')
 assert.equal((await previous.buyer.call(basket)).cart.locked, true)
 assert.equal(await available(), '3')
 offline(false)
 expired.amount_total++
 assert.equal((await previous.resume(400)).error.code, 'PAYMENT_MISMATCH')
 expired.amount_total--
 stripe.expire(expired.id)
 assert.equal((await previous.resume(409)).error.code, 'CHECKOUT_EXPIRED')
 const { cart } = await previous.buyer.call(basket)
 assert.equal(cart.locked, false)
 assert.equal(cart.id, previous.intent.cartId)
 assert.notEqual(cart.revision, previous.intent.revision)
 assert.equal(await available(), '4')
 assert.equal((await notify(expired, { type: 'checkout.session.expired' })).response.status, 200)
 assert.ok((await orders())[0].checkoutExpiredAt)
 const sales = await report()
 assert.deepEqual([sales.funnel.checkouts, sales.funnel.payments, sales.totals.paidOrders], [1, 0, 0])
 assert.deepEqual(effects(), { creates: 1, sessions: 1, paid: 0, reservations: 0, payments: 0, shipments: 0 })

 // Review that same basket again. Only the new page may resume after a lost reply.
 assert.equal((await previous.resume(409)).error.code, 'REVIEW_CHANGED')
 stripe.loseNextCheckoutResponse()
 await reviewAndPay(first, cart, 503)
 const { buyer, resume, intent } = await returnToShop(h, first)
 assert.equal((await visitor(h).call(basket)).cart, null)
 await visitor(h).call(checkout, intent, { status: 404 })
 const opened = await resume()
 const session = [...stripe.sessions.values()].find(s => s.client_reference_id === opened.orderId)
 assert.notEqual(opened.orderId, expired.client_reference_id)
 assert.equal(opened.url, session.url)
 assert.deepEqual(await resume(), opened)
 assert.equal(await available(), '3')
 const pending = (await orders()).find(o => o.id === opened.orderId)
 assert.equal(pending.status, 'awaiting_payment')
 await h.command('shipment.prepare', { orderId: pending.id, revision: pending.revision, reference: 'Too soon' }, { status: 409 })
 assert.deepEqual(effects(), { creates: 2, sessions: 2, paid: 0, reservations: 0, payments: 0, shipments: 0 })
 assert.equal((await report()).totals.paidOrders, 0)

 const event = await notify(stripe.pay(session.id))
 assert.equal(event.value.status, 'reserved')
 const { orderId } = opened
 const paid = (await orders()).filter(o => o.payment)
 assert.equal(paid.length, 1)
 const [order] = paid
 assert.equal(order.id, orderId)
 assert.equal(order.reservation.id, [...stock.orders.keys()][0])
 assert.equal(order.payment.intentId, session.payment_intent)
 assert.equal([...stock.payments.values()][0].reference, session.payment_intent)
 const parcel = await h.command('shipment.prepare', { orderId, revision: order.revision, reference: 'Parcel one' })
 await h.command('shipment.approve', { orderId, revision: parcel.revision })
 assert.equal((await notify(session, { id: event.id })).value.replayed, true)
 assert.equal((await resume()).status, 'shipped')
 assert.equal((await buyer.call(confirm, { orderId })).shipped, true)
 assert.equal([...stock.orders.values()][0].lines[0].dispatched, '1')
 assert.deepEqual(effects(), { creates: 2, sessions: 2, paid: 1, reservations: 1, payments: 1, shipments: 1 })
 assert.equal(expired.payment_status, 'unpaid')
 assert.equal((await report()).orders[0].analytics.source, 'flyer')
})

test('explicit resume after payment goes to the receipt before the webhook, preserving checkout attribution', async t => {
 const { h, stripe, notify, report, effects, orders } = await shop(t)
 const first = visitor(h)
 await first.consent()
 await first.event('visit', '/shop?utm_source=flyer')
 await start(first) // Discard the redirect. Stripe accepted payment but has not notified Stall.
 const [session] = stripe.sessions.values()
 stripe.pay(session.id)
 const calls = stripe.calls.length
 const { buyer, resume } = await returnToShop(h, first)
 assert.equal(stripe.calls.length, calls, 'opening the basket does not resume payment')
 assert.equal((await orders())[0].status, 'awaiting_payment')
 assert.equal((await report()).totals.paidOrders, 0)
 const result = await resume()
 const { orderId } = result
 assert.deepEqual(result, { orderId, status: 'reserved', url: '/order?checkout=success&orderId=' + orderId })
 assert.equal(orderId, session.client_reference_id)
 assert.deepEqual(effects(), { creates: 1, sessions: 1, paid: 1, reservations: 1, payments: 1, shipments: 0 })
 assert.equal((await buyer.call(basket)).cart, null)
 assert.equal((await buyer.call(confirm, { orderId })).summary.totalCents, 1000)
 assert.deepEqual(await visitor(h).call(confirm, { orderId }), { status: 'paid' })
 const event = await notify(session)
 assert.equal(event.response.status, 200)
 assert.equal((await notify(session, { id: event.id })).value.replayed, true)
 assert.deepEqual(await resume(), result)
 const sales = await report()
 assert.deepEqual([sales.totals.paidOrders, sales.totals.conversionOrders, sales.funnel.visits, sales.funnel.checkouts, sales.funnel.payments], [1, 1, 2, 1, 1])
 assert.deepEqual(sales.traffic.source.map(s => [s.value, s.paidOrders]), [['flyer', 1], ['return', 0]])
 assert.equal(sales.orders[0].references.processor, session.payment_intent)
 assert.equal((await orders()).length, 1)
 assert.deepEqual(stripe.pierCalls.map(c => c.type), ['order.create', 'order.channelPayment'])

 // Same email and lines, but the shopper explicitly reviews a new basket.
 const next = await start(buyer)
 assert.notEqual(next.orderId, orderId)
 const second = [...stripe.sessions.values()].find(s => s.client_reference_id === next.orderId)
 assert.equal((await notify(stripe.pay(second.id))).value.status, 'reserved')
 assert.deepEqual(effects(), { creates: 2, sessions: 2, paid: 2, reservations: 2, payments: 2, shipments: 0 })
 assert.deepEqual((await report()).traffic.source.map(s => [s.value, s.paidOrders]), [['flyer', 1], ['return', 1]])
})

test('a processing debit stays held and payment can be confirmed while stock is offline', async t => {
 const { h, stripe, stock, notify, effects, orders, report, available } = await shop(t)
 const first = visitor(h)
 await first.consent(false)
 assert.equal((await first.event('visit', '/shop?utm_source=private')).captured, false)
 await start(first)
 const [session] = stripe.sessions.values()
 stripe.payByBank(session.id)
 const { resume, buyer } = await returnToShop(h, first)
 assert.equal((await resume(409)).error.code, 'PAYMENT_PENDING')
 assert.equal((await buyer.call(basket)).cart.locked, true)
 assert.equal(await available(), '3')
 assert.equal((await orders())[0].hold.bank, true)
 assert.deepEqual(effects(), { creates: 1, sessions: 1, paid: 0, reservations: 0, payments: 0, shipments: 0 })

 session.payment_status = 'paid'
 stock.silent = true
 const receipt = await resume()
 assert.equal(receipt.status, 'paid')
 assert.equal(receipt.url, '/order?checkout=success&orderId=' + receipt.orderId)
 assert.equal((await buyer.call(confirm, { orderId: receipt.orderId })).status, 'paid')
 assert.deepEqual(effects(), { creates: 1, sessions: 1, paid: 1, reservations: 0, payments: 0, shipments: 0 })
 stock.silent = false
 assert.equal((await notify(session, { type: 'checkout.session.async_payment_succeeded' })).value.status, 'reserved')
 assert.deepEqual(effects(), { creates: 1, sessions: 1, paid: 1, reservations: 1, payments: 1, shipments: 0 })
 const sales = await report()
 assert.equal(sales.orders[0].analytics, null, 'no source observed at checkout')
 assert.deepEqual([sales.totals.paidOrders, sales.totals.conversionOrders], [1, 0])
})
