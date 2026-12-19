import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import surface from '../agent-surface.json' with { type: 'json' }
import { accessToken, autonomousPolicy, policyEnvelope, signJws } from '../src/modules/agent-door/conformance/crypto.mjs'
import { installation } from './api/harness.mjs'
import { deliverWebhook, publish, purchase, stripeEdge } from './api/network.mjs'
import { volumeStock } from './api/volume-stock.mjs'

test('Built Stall reconciles recorded sales only for sales:read, across retries and restart', async t => {
 const sku = 'MUG-BLUE', stock = volumeStock([sku]), secret = randomUUID()
 const edge = stripeEdge({ forward: stock.forward, livemode: true })
 const { privateKey, publicKey } = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify'])
 const kid = 'shop', keys = { [kid]: await crypto.subtle.exportKey('jwk', publicKey) }
 const issuer = 'https://business.example.test', installationId = randomUUID(), business = randomUUID()
 const person = { email: 'owner@example.test', sub: randomUUID() }
 let requests = 0
 const outboundService = request => { requests++; return edge.handle(request) }
 const shop = await installation({ built: true, outboundService, bindings: {
  PIER_ORIGIN: 'https://stock.example.test', PIER_SESSION: 'test-stock-network-edge', PIER_CUSTOMER_ID: 'shop',
  STRIPE_SECRET_KEY: 'test-network-edge', STRIPE_WEBHOOK_SECRET: secret,
  RER_OWNER_CLAIM_ISSUER: issuer, RER_OWNER_CLAIM_INSTALLATION_ID: installationId,
  RER_OWNER_CLAIM_PUBLIC_KEYS: JSON.stringify(keys),
  RER_BUSINESS_TRUST: JSON.stringify({ v: 1, issuer, audience: 'self-host', subject: installationId, email: person.email, keys }),
 } })
 t.after(() => shop.close())
 const iat = Math.floor(Date.now() / 1000)
 const settings = await signJws(privateKey, kid, 'rer-business-settings+jwt', {
  v: 1, iss: issuer, aud: 'self-host', sub: installationId, business, email: person.email, owner_id: person.sub,
  jti: randomUUID(), iat, exp: iat + 300, rev: 1, values: {}, logo: null, team: null,
 })
 await shop.api('/api/rer/business-settings', { settings }, { as: '' })
 const context = { signer: { privateKey, kid, issuer, installationId }, business, origin: shop.origin, person,
  surface, seq: 0, revision: 0, agentId: randomUUID(), consent: randomUUID() }
 const { policy } = await policyEnvelope(context, autonomousPolicy())
 await shop.api('/api/rer/agent-policy', { policy }, { as: '' })
 const catalog = await accessToken(context, { scope: 'catalog:read' })
 const sales = await accessToken(context, { scope: 'sales:read' })
 const rpc = (token, method, params, status = 200) => shop.api('/mcp', { jsonrpc: '2.0', id: 1, method, params }, {
  as: '', status, headers: { accept: 'application/json, text/event-stream', authorization: 'Bearer ' + token },
 })
 const name = 'stall.sales.reconcile'
 const list = async token => (await rpc(token, 'tools/list', {})).result.tools
 assert.deepEqual((await list(catalog)).map(tool => tool.name), ['stall.catalog.list', 'stall.catalog.read'])
 const both = await accessToken(context, { scope: 'catalog:read sales:read' })
 assert.deepEqual((await list(both)).map(tool => tool.name), surface.tools.map(tool => tool.name))
 const tools = await list(sales)
 assert.deepEqual(tools.map(tool => tool.name), [name])
 assert.equal(tools[0].annotations.readOnlyHint, true)
 assert.equal(tools[0]._meta['com.runeditrun/scope'], 'sales:read')
 const call = async args => (await rpc(sales, 'tools/call', { name, arguments: args })).result
 const window = { from: '2020-01-01', to: '2099-12-31' }
 const period = { ...window, timeZone: 'America/Chicago', start: '2020-01-01T06:00:00.000Z', endExclusive: '2100-01-01T06:00:00.000Z' }
 const check = async totals => {
  const before = [requests, shop.messages.length]
  const result = await call(window)
  assert.equal(result.isError, false)
  const expected = { period, currencies: totals ? [totals] : [] }
  assert.deepEqual(result.structuredContent, expected)
  assert.deepEqual(JSON.parse(result.content[0].text), expected)
  assert.deepEqual([requests, shop.messages.length], before)
 }
 for (const args of [{ ...window, from: '2025-02-29' }, { ...window, to: '2019-01-01' }, { to: window.to }]) {
  assert.equal((await call(args))._meta['com.runeditrun/error'].code, 'invalid_arguments')
 }
 await publish(shop, sku, 'Blue mug', 2450)
 const { orderId, session } = await purchase(shop, edge, { skus: [sku], quantities: [2] })
 await purchase(shop, edge, { skus: [sku] })
 await check()
 const paid = edge.pay(session.id)
 const event = await deliverWebhook(shop, secret, paid)
 assert.equal(event.value.status, 'reserved')
 const replay = async () => assert.equal((await deliverWebhook(shop, secret, paid, { id: event.id })).value.replayed, true)
 await replay()
 const sale = { currency: 'USD', paidOrders: 1, grossSalesCents: 4900, grossRecordedCents: 4900,
  successfulRefundsCents: 0, pendingRefundsCents: 0, netRecordedCents: 4900, dispatchedUnits: 0, outstandingReservedUnits: 2 }
 await check(sale)
 let order = (await shop.api('/api/stall/state')).orders.find(row => row.id === orderId)
 for (const reference of ['First', 'Second']) {
  order = await shop.command('shipment.prepare', { orderId, revision: order.revision, reference, lines: [{ sku, quantity: 1 }] })
  order = await shop.command('shipment.approve', { orderId, revision: order.revision })
  if (reference === 'First') await check({ ...sale, dispatchedUnits: 1, outstandingReservedUnits: 1 })
 }
 const shipped = { ...sale, dispatchedUnits: 2, outstandingReservedUnits: 0 }
 order = await shop.command('refund.prepare', { orderId, revision: order.revision, kind: 'goodwill', amountCents: 500, reason: 'Late delivery' })
 await check(shipped)
 edge.loseNextRefundResponse()
 await shop.command('refund.approve', { orderId, revision: order.revision }, { status: 503 })
 await check({ ...shipped, pendingRefundsCents: 500 })
 await shop.command('order.reconcile', { orderId })
 const final = { ...shipped, successfulRefundsCents: 500, netRecordedCents: 4400 }
 await check(final)
 await shop.restart()
 await replay()
 await check(final)
 const denied = await rpc(catalog, 'tools/call', { name, arguments: {} }, 403)
 assert.equal(denied.error.data.code, 'insufficient_scope')
 assert.equal(denied.result, undefined)
 const report = await shop.api('/api/stall/analytics/report?' + new URLSearchParams(window))
 assert.deepEqual(report.period, period)
 const { paidOrders, grossSalesCents, refundsCents, netCollectedCents } = report.totals
 assert.deepEqual([paidOrders, grossSalesCents, refundsCents, netCollectedCents],
  [final.paidOrders, final.grossSalesCents, final.successfulRefundsCents, final.netRecordedCents])
 assert.deepEqual((await call({})).structuredContent.currencies, [final])
 assert.deepEqual((await call({ from: '2019-01-01', to: '2019-01-01' })).structuredContent.currencies, [])
 assert.equal(edge.refunds.size, 1)
 assert.equal(stock.orders.size, 1)
 const [line] = stock.orders.values().next().value.lines
 assert.deepEqual([line.dispatched, line.reserved], ['2', '0'])
 t.diagnostic(JSON.stringify(final))
})
