import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { extractText } from 'unpdf'
import { installation } from './harness.mjs'
import { deliverWebhook, publish, stripeEdge } from './network.mjs'
import { taxAddress } from './tax-commerce.mjs'
import { taxEdge } from './tax-edge.mjs'
import { volumeStock } from './volume-stock.mjs'

test('MAIL-001 paid receipts keep the original purchase and require the buyer or a current private order link', async () => {
 const stock = volumeStock(['TEE-S', 'TEE-M']), stripe = stripeEdge({ forward: stock.forward }), tax = taxEdge()
 const secret = randomUUID()
 const h = await installation({
  bindings: { PIER_ORIGIN: 'https://stock.example.test', PIER_SESSION: 'test-stock-network-edge', PIER_CUSTOMER_ID: 'shop', STRIPE_SECRET_KEY: 'synthetic-stall-806', STRIPE_WEBHOOK_SECRET: secret },
  outboundService: request => {
   const { hostname, pathname } = new URL(request.url)
   return hostname === 'api.stripe.com' && (pathname.startsWith('/v1/tax/') || pathname === '/v1/account') ? tax.handle(request) : stripe.handle(request)
  },
 })
 try {
  const email = 'buyer@example.test', buyer = await h.signIn(email), other = await h.signIn('second@example.test')
  const name = 'Café tee (small)', shirt = await publish(h, 'TEE-S', name, 2500)
  await publish(h, 'TEE-M', 'Medium tee', 2700)
  await h.command('shipping.configure', { shippingCents: 625 })
  const promotionCode = 'SHIPFREE'
  await h.api('/api/stall/promotions', { code: promotionCode, startsAt: new Date(Date.now() - 3600000).toISOString(), endsAt: new Date(Date.now() + 3600000).toISOString(), minimumBasketCents: 2500, maxUsesPerCustomer: 2, maxTotalUses: 2, maxShippingDiscountCents: 1250 })
  const lines = [{ sku: 'TEE-S', quantity: 2 }, { sku: 'TEE-M', quantity: 1 }]
  const config = await h.api('/api/stall/tax/configuration')
  await h.api('/api/stall/tax/configuration', { revision: config.revision, value: { shipFrom: taxAddress, categories: lines.map(({ sku }) => ({ sku, taxCode: 'txcd_99999999' })), thresholds: [] } })
  const mode = await h.api('/api/stall/tax/commerce?review=1')
  await h.api('/api/stall/tax/commerce', { revision: mode.revision, enabled: true, consent: mode.consent })
  const postalCode = taxAddress.postal_code, { services } = await h.api('/api/stall/shipping/quote', { lines, postalCode }, { as: '' })
  const purchase = { customerEmail: email, lines, promotionCode, shipping: { service: services[0].code, quote: services[0].quote, postalCode } }
  const { shopperConsent } = await h.api('/api/stall/tax/mode', undefined, { as: '' })
  const quote = await h.api('/api/stall/tax/quote', { ...purchase, id: randomUUID(), destination: taxAddress, consent: shopperConsent }, { as: '' })
  assert.deepEqual([quote.taxCents, quote.totalCents], [637, 8337])
  const { orderId } = await h.api('/api/stall/checkout', { ...purchase, idempotencyKey: randomUUID(), taxQuoteId: quote.quoteId, expectedTotalCents: 8337 }, { as: '' })
  const account = '/api/stall/account/orders/' + orderId, receipt = account + '/receipt.pdf'
  const link = '/api/stall/account/guest-order-link', guest = '/api/stall/guest-order/receipt.pdf'
  const available = async () => (await h.api(account, undefined, { as: buyer })).order.receiptAvailable
  const guestRequest = token => ({ as: '', headers: { 'X-Stall-Order-Token': token } })
  assert.equal(await available(), false)
  await h.api(receipt, undefined, { as: buyer, status: 404 })
  await h.api(link, { orderId }, { as: buyer, status: 409 })

  const [session] = stripe.sessions.values()
  const paid = await deliverWebhook(h, secret, stripe.pay(session.id, taxAddress))
  assert.equal(paid.response.status, 200)
  assert.equal(await available(), true)
  const draft = await h.command('product.prepare', { sku: shirt.id, revision: shirt.revision, name: 'Replacement tee', description: '', unitCents: 9900, active: true })
  await h.command('product.approve', { sku: shirt.id, revision: draft.revision })

  async function contents(path, options) {
   const response = await h.request(path, options)
   assert.equal(response.status, 200)
   assert.equal(response.headers.get('content-type'), 'application/pdf')
   assert.equal(response.headers.get('content-disposition'), `attachment; filename="receipt-${orderId}.pdf"`)
   assert.match(response.headers.get('cache-control'), /no-store/)
   const { text } = await extractText(new Uint8Array(await response.arrayBuffer()), { mergePages: true })
   return text.replace(/\s+/g, ' ').trim()
  }
  const original = await contents(receipt, { as: buyer })
  for (const value of [orderId, name, 'TEE-S', '2 $25.00 $50.00', 'Medium tee', 'TEE-M', '1 $27.00 $27.00',
   'Subtotal $77.00', 'Shipping $6.25', 'Discounts -$6.25', 'Tax $6.37', 'Paid total (USD) $83.37']) {
   assert.ok(original.includes(value), 'Missing purchase fact: ' + value + ' in ' + original)
  }
  assert.doesNotMatch(original, /Replacement tee|\$99\.00/)
  await h.api(receipt, undefined, { as: other, status: 404 })
  await h.api(receipt, undefined, { as: '', status: 401 })
  await h.api(guest, undefined, { as: buyer, status: 404 })
  await h.api(link, { orderId }, { as: other, status: 404 })

  const issued = await h.api(link, { orderId }, { as: buyer })
  assert.equal(await contents(guest, guestRequest(issued.token)), original)
  await h.api(link, { orderId }, { method: 'DELETE', as: buyer })
  await h.api(guest, undefined, { ...guestRequest(issued.token), status: 404 })
  const short = await h.api(link, { orderId, expiresInSeconds: 1 }, { as: buyer })
  await new Promise(resolve => setTimeout(resolve, Math.max(0, Date.parse(short.expiresAt) - Date.now() + 20)))
  await h.api(guest, undefined, { ...guestRequest(short.token), status: 404 })
 } finally { await h.close() }
})
