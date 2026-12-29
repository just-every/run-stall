import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { checkNarrowGrants } from './agent-scopes.mjs'
import surface from '../agent-surface.json' with { type: 'json' }
import { accessToken, autonomousPolicy, policyEnvelope, renewalEnvelope, signJws } from '../src/modules/agent-door/conformance/crypto.mjs'
import { checkApprovalWait } from './agent-approval-wait.mjs'
import { checkSoldElsewhere } from './agent-elsewhere.mjs'
import { checkOwnerRequest } from './agent-owner-request.mjs'
import { checkCodeSales } from './agent-code-sales.mjs'
import { checkSettlement } from './agent-settlement.mjs'
import { checkPayouts } from './agent-payouts.mjs'
import { checkRefundTruth } from './agent-refund-truth.mjs'
import { installation } from './api/harness.mjs'
import { deliverWebhook, publish, purchase, stripeEdge } from './api/network.mjs'
import { volumeStock } from './api/volume-stock.mjs'

async function signedShop(t, onStock, clock, counts) {
 const sku = 'MUG-BLUE', stock = volumeStock([sku], counts), secret = randomUUID()
 const edge = stripeEdge({ forward: stock.forward, livemode: true })
 const { privateKey, publicKey } = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify'])
 const kid = 'shop', keys = { [kid]: await crypto.subtle.exportKey('jwk', publicKey) }
 const issuer = 'https://business.example.test', installationId = randomUUID(), business = randomUUID()
 const person = { email: 'owner@example.test', sub: randomUUID() }
 let requests = 0
 const outboundService = async request => {
  requests++
  if (onStock && new URL(request.url).pathname === '/api/pier/state') await onStock()
  return edge.handle(request)
 }
 const shop = await installation({ built: true, outboundService, clock, bindings: origin => ({
  PIER_ORIGIN: 'https://stock.example.test', PIER_SESSION: 'test-stock-network-edge', PIER_CUSTOMER_ID: 'shop',
  STRIPE_SECRET_KEY: 'test-network-edge', STRIPE_WEBHOOK_SECRET: secret,
  RER_OWNER_CLAIM_ISSUER: issuer, RER_OWNER_CLAIM_INSTALLATION_ID: installationId,
  RER_OWNER_CLAIM_PUBLIC_KEYS: JSON.stringify(keys),
  RER_BUSINESS_TRUST: JSON.stringify({ v: 1, issuer, audience: origin, subject: installationId, email: person.email, keys }),
 }) })
 t.after(() => shop.close())
 const iat = Math.floor(Date.now() / 1000)
 const settings = (extra = {}) => signJws(privateKey, kid, 'rer-business-settings+jwt', {
  v: 1, iss: issuer, aud: shop.origin, sub: installationId, business, email: person.email, owner_id: person.sub,
  jti: randomUUID(), iat, exp: iat + 300, rev: 1, values: {}, logo: null, team: null, ...extra,
 })
 await shop.api('/api/rer/business-settings', { settings: await settings() }, { as: '' })
 const context = { signer: { privateKey, kid, issuer, installationId }, business, origin: shop.origin, person,
  surface, seq: 0, revision: 0, agentId: randomUUID(), consent: randomUUID(), now: clock }
 const { policy } = await policyEnvelope(context, autonomousPolicy())
 await shop.api('/api/rer/agent-policy', { policy }, { as: '' })
 const catalog = await accessToken(context, { scope: 'catalog:read' })
 const sales = await accessToken(context, { scope: 'sales:read' })
 const rpc = (token, method, params, status = 200) => shop.api('/mcp', { jsonrpc: '2.0', id: 1, method, params }, {
  as: '', status, headers: { accept: 'application/json, text/event-stream', authorization: 'Bearer ' + token },
 })
 return { shop, stock, edge, sku, secret, context, settings, catalog, sales, rpc, requests: () => requests }
}

test('Built Stall reconciles recorded sales only for sales:read, across retries and restart', async t => {
 const { shop, stock, edge, sku, secret, context, settings, catalog, sales, rpc, requests } = await signedShop(t)
 await checkNarrowGrants({ shop, context, rpc, sales })
 const name = 'stall.sales.reconcile'
 const list = async token => (await rpc(token, 'tools/list', {})).result.tools
 assert.deepEqual((await list(catalog)).map(tool => tool.name), ['stall.catalog.list', 'stall.catalog.read'])
 const both = await accessToken(context, { scope: 'catalog:read sales:read' })
 assert.deepEqual((await list(both)).map(tool => tool.name), ['stall.catalog.list', 'stall.catalog.read', name])
 const read = 'stall.order.read', prepare = 'stall.refund.prepare'
 const reader = await accessToken(context, { scope: 'orders:read' })
 const writer = await accessToken(context, { scope: 'refunds:prepare' })
 assert.deepEqual((await list(reader)).map(t => t.name), [read])
 assert.deepEqual((await list(writer)).map(t => t.name), [prepare])
 const support = await accessToken(context, { scope: 'orders:read refunds:prepare' })
 assert.deepEqual((await list(support)).map(t => t.name), [read, prepare])
 const all = await accessToken(context, { scope: 'catalog:read catalog:publish catalog:refresh sales:read orders:read refunds:prepare' })
 assert.deepEqual((await list(all)).map(t => t.name), ['stall.catalog.inspect', 'stall.catalog.list', 'stall.catalog.publish',
  'stall.catalog.read', 'stall.catalog.refresh', 'stall.order.read', 'stall.refund.prepare', 'stall.sales.reconcile'])
 assert.deepEqual((await list(await accessToken(context))).map(t => t.name), surface.tools.map(t => t.name))
 const tools = await list(sales)
 assert.deepEqual(tools.map(tool => tool.name), [name])
 assert.equal(tools[0].annotations.readOnlyHint, true)
 assert.equal(tools[0]._meta['com.runeditrun/scope'], 'sales:read')
 const call = async args => (await rpc(sales, 'tools/call', { name, arguments: args })).result
 const window = { from: '2020-01-01', to: '2099-12-31' }
 const period = { ...window, timeZone: 'America/Chicago', start: '2020-01-01T06:00:00.000Z', endExclusive: '2100-01-01T06:00:00.000Z' }
 const check = async totals => {
  const before = [requests(), shop.messages.length]
  const result = await call(window)
  assert.equal(result.isError, false)
  const expected = { period, currencies: totals ? [totals] : [] }
  assert.deepEqual(result.structuredContent, expected)
  assert.deepEqual(JSON.parse(result.content[0].text), expected)
  assert.deepEqual([requests(), shop.messages.length], before)
 }
 for (const args of [{ ...window, from: '2025-02-29' }, { ...window, to: '2019-01-01' }, { to: window.to }]) {
  assert.equal((await call(args))._meta['com.runeditrun/error'].code, 'invalid_arguments')
 }
 await publish(shop, sku, 'Blue mug', 2450)
 const { orderId, session } = await purchase(shop, edge, { skus: [sku], quantities: [2] })
 const unpaid = await purchase(shop, edge, { skus: [sku] })
 await check()
 const paid = edge.pay(session.id)
 const event = await deliverWebhook(shop, secret, paid)
 assert.equal(event.value.status, 'reserved')
 const replay = async () => assert.equal((await deliverWebhook(shop, secret, paid, { id: event.id })).value.replayed, true)
 await replay()
 const sale = { currency: 'USD', paidOrders: 1, grossSalesCents: 4900, grossRecordedCents: 4900,
  successfulRefundsCents: 0, pendingRefundsCents: 0, netRecordedCents: 4900, paidElsewhereOrders: 0, paidElsewhereNetCents: 0, storeCreditOrders: 0, storeCreditNetCents: 0, stripeNetCents: 4900, refundsToRecordCents: 0, dispatchedUnits: 0, outstandingReservedUnits: 2,
  discountsCents: 0, shippingCollectedCents: 0, shippingCostCents: 0, dispatchedOrdersWithoutShippingCost: 0,
  paymentFeesCents: 0, cardOrdersWithoutFee: 1, taxCents: 0, ordersWithoutTaxRecord: 1,
  products: [{ sku, name: 'Blue mug', unitsSold: 2, unitsRefunded: 0, netSalesCents: 4900 }] }
 await check(sale)
 let order = (await shop.api('/api/stall/state')).orders.find(row => row.id === orderId)
 for (const reference of ['Handed to Pat Jones', 'Second']) {
  order = await shop.command('shipment.prepare', { orderId, revision: order.revision, reference, lines: [{ sku, quantity: 1 }] })
  order = await shop.command('shipment.approve', { orderId, revision: order.revision })
  if (reference !== 'Second') await check({ ...sale, dispatchedUnits: 1, outstandingReservedUnits: 1, dispatchedOrdersWithoutShippingCost: 1 })
 }
 const shipped = { ...sale, dispatchedUnits: 2, outstandingReservedUnits: 0, dispatchedOrdersWithoutShippingCost: 1 }
 const lookup = async (args = { orderId }) => (await rpc(reader, 'tools/call', { name: read, arguments: args })).result
 const propose = async args => (await rpc(writer, 'tools/call', { name: prepare, arguments: args })).result
 const error = result => result._meta['com.runeditrun/error']?.code
 const snapshot = { orderId, revision: order.revision, currency: 'USD', status: 'shipped',
  totalCents: 4900, netRecordedCents: 4900, pendingRefundsCents: 0, refunds: [], test: false,
  lines: [{ sku, quantity: 2, unitCents: 2450, refundedQuantity: 0 }],
  // The customer knows of neither parcel. What a person typed as the reference may name somebody, so it is not repeated.
  mail: [{ notice: 'confirmation', status: 'sent', at: order.confirmation.at }, ...order.shipment.dispatches.map(({ shippedAt }) => ({
   notice: 'tracking', status: 'not_sent', at: shippedAt, why: 'A person sent this parcel and Pier has no tracking code for it.',
   next: 'A person can send the customer its shipping reference from the order.' }))] }
 assert.equal(order.shipment.dispatches.length, 2)
 assert.equal(error(await lookup({ email: 'buyer@example.test' })), 'invalid_arguments')
 assert.equal(error(await lookup({ orderId: randomUUID() })), 'not_found')
 assert.equal(error(await lookup({ orderId: unpaid.orderId })), 'not_found')
 const before = await lookup()
 assert.deepEqual(before.structuredContent, snapshot)
 assert.deepEqual(JSON.parse(before.content[0].text), snapshot)
 const request = { orderId, revision: snapshot.revision, amountCents: 500, reason: 'Late delivery', idempotency_key: randomUUID() }
 for (const [token, tool, args] of [[sales, read, { orderId }], [both, prepare, request], [reader, prepare, request], [writer, read, { orderId }]]) {
  assert.equal((await rpc(token, 'tools/call', { name: tool, arguments: args }, 403)).error.data.code, 'insufficient_scope')
 }
 await rpc(await accessToken(context, { sub: randomUUID() }), 'tools/list', {}, 401)
 await rpc(support, 'tools/call', { name: 'stall.refund.approve', arguments: { orderId } }, 400)
 const effects = () => [requests(), shop.messages.length, edge.refunds.size, stock.shipments.size]
 const baseline = effects()
 const fresh = changes => ({ ...request, idempotency_key: randomUUID(), ...changes })
 assert.equal(error(await propose(fresh({ revision: randomUUID() }))), 'changed')
 assert.equal(error(await propose(fresh({ amountCents: 4901 }))), 'input')
 assert.equal(error(await propose(fresh({ kind: 'address_change' }))), 'invalid_arguments')
 const proposed = await propose(request)
 assert.equal(proposed.isError, false, error(proposed))
 const { refundId, revision } = proposed.structuredContent
 const draft = { refundId, amountCents: 500, status: 'draft' }
 assert.deepEqual(proposed.structuredContent, { orderId, revision, ...draft })
 assert.deepEqual((await propose(request)).structuredContent, proposed.structuredContent)
 assert.equal(error(await propose({ ...request, amountCents: 600 })), 'idempotency_conflict')
 assert.equal(error(await propose(fresh({ revision }))), 'refund_pending')
 assert.equal(error(await propose(fresh({}))), 'changed')
 assert.deepEqual((await lookup()).structuredContent, { ...snapshot, revision, refunds: [draft] })
 assert.deepEqual(effects(), baseline)
 const audit = await shop.db.prepare("SELECT actor FROM st_audit WHERE action='refund.prepared' AND subject=?").bind(orderId).all()
 assert.deepEqual(audit.results, [{ actor: 'agent:' + context.agentId }])
 await check(shipped)
 await shop.command('refund.approve', { orderId, revision: snapshot.revision }, { status: 409 })
 await shop.command('refund.approve', { orderId, revision }, { as: '', headers: { authorization: 'Bearer ' + support }, status: 401 })
 edge.loseNextRefundResponse()
 await shop.command('refund.approve', { orderId, revision }, { status: 503 })
 await check({ ...shipped, pendingRefundsCents: 500 })
 const pending = (await lookup()).structuredContent
 assert.deepEqual(pending, { ...snapshot, revision: pending.revision, pendingRefundsCents: 500, refunds: [{ ...draft, status: 'pending' }] })
 assert.equal(error(await propose(fresh({ revision: pending.revision }))), 'refund_pending')
 await shop.restart()
 assert.deepEqual((await propose(request)).structuredContent, proposed.structuredContent)
 assert.deepEqual((await lookup()).structuredContent, pending)
 order = await shop.command('order.reconcile', { orderId })
 await shop.command('refund.approve', { orderId, revision, refundId })
 assert.deepEqual((await lookup()).structuredContent, { ...snapshot, revision: order.revision, netRecordedCents: 4400,
  refunds: [{ ...draft, status: 'succeeded' }], mail: [...snapshot.mail, { notice: 'refund', status: 'sent', at: order.customerNotices[0].at }] })
 assert.equal(error(await propose(fresh({ revision: order.revision, amountCents: 4401 }))), 'refund_limit')
 const final = { ...shipped, successfulRefundsCents: 500, netRecordedCents: 4400, stripeNetCents: 4400, products: [{ ...sale.products[0], netSalesCents: 4400 }] }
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
 // Money given back this week for an older sale is named, or the week reads as better than it was.
 assert.equal((await call({})).structuredContent.earlierSaleRefunds, undefined)
 const placed = at => shop.db.prepare("UPDATE st_orders SET value_json=json_set(value_json,'$.createdAt',?) WHERE id=?").bind(at, orderId).run()
 await placed(new Date(Date.now() - 40 * 86_400_000).toISOString())
 const later = (await call({})).structuredContent
 // A payment that came in this week for an older order is named too, by the day staff received it.
 const paidLate = [{ currency: 'USD', count: 1, cents: 4900 }]
 assert.deepEqual([later.currencies, later.earlierSalePayments, later.earlierSaleRefunds], [[], paidLate, [{ currency: 'USD', count: 1, cents: 500 }]])
 const received = day => shop.db.prepare("UPDATE st_orders SET value_json=json_set(value_json,'$.manualPayment',json_object('receivedOn',?)) WHERE id=?").bind(day, orderId).run()
 await received(new Date(Date.now() - 40 * 86_400_000).toISOString().slice(0, 10))
 assert.equal((await call({})).structuredContent.earlierSalePayments, undefined)
 await shop.db.prepare("UPDATE st_orders SET value_json=json_remove(value_json,'$.manualPayment') WHERE id=?").bind(orderId).run()
 await placed(order.createdAt)
 assert.equal(edge.refunds.size, 1)
 assert.equal(stock.orders.size, 1)
 const [line] = stock.orders.values().next().value.lines
 assert.deepEqual([line.dispatched, line.reserved], ['2', '0'])
 const concurrent = await Promise.all([1, 2].map(() => propose(fresh({ revision: order.revision, amountCents: 100 }))))
 assert.equal(concurrent.filter(r => !r.isError).length, 1)
 assert.equal(error(concurrent.find(r => r.isError)), 'changed')
 const failed = concurrent.find(r => !r.isError).structuredContent
 edge.failNextRefund()
 await shop.command('refund.approve', { orderId, revision: failed.revision })
 const result = (await lookup()).structuredContent
 assert.deepEqual(result.refunds.at(-1), { refundId: failed.refundId, amountCents: 100, status: 'failed' })
 assert.equal(result.netRecordedCents, 4400)
 await check(final)
 assert.equal(result.refunds.length, 2)
 const paused = await policyEnvelope(context, autonomousPolicy(), { revision: 2, seq: 2, paused: true })
 await shop.api('/api/rer/agent-policy', { policy: paused.policy }, { as: '' })
 assert.deepEqual(await list(support), [])
 assert.equal(error(await propose(request)), 'agents_paused')
 const resumed = await policyEnvelope(context, autonomousPolicy(), { revision: 3, seq: 3 })
 await shop.api('/api/rer/agent-policy', { policy: resumed.policy }, { as: '' })
 assert.deepEqual((await lookup()).structuredContent, result)
 await shop.api('/api/rer/business-settings', { settings: await settings({ detached: true, rev: 2 }) }, { as: '' })
 await rpc(reader, 'tools/call', { name: read, arguments: { orderId } }, 401)
 await rpc(writer, 'tools/call', { name: prepare, arguments: request }, 401)
 await rpc(writer, 'tools/call', { name: prepare, arguments: fresh({ revision: result.revision }) }, 401)
 t.diagnostic(JSON.stringify(final))
})

async function publishingShop(t, onStock, clock, counts) {
 const fixture = await signedShop(t, onStock, clock, counts)
 const { context, shop, sku, rpc } = fixture
 const token = await accessToken(context, { scope: 'catalog:publish' })
 const name = 'stall.catalog.publish'
 const call = (args, bearer = token, status = 200) => rpc(bearer, 'tools/call', { name, arguments: args }, status)
 const inspect = async () => (await rpc(token, 'tools/call', { name: 'stall.catalog.inspect', arguments: { sku } })).result.structuredContent
 const prepare = (revision, opts) => shop.command('product.prepare', {
  sku, revision, name: 'Blue mug', description: 'Glazed stoneware', unitCents: 2450, active: true, details: { tags: ['Blue'] },
 }, opts)
 const args = revision => ({ sku, revision, idempotency_key: randomUUID() })
 const storefront = async () => (await shop.api('/api/stall/catalogue', undefined, { as: '' })).items
 let revision = 1, revoked, adopted
 // The Business signs the adopted policy again before the last envelope runs out.
 const renew = async () => {
  const next = await renewalEnvelope(context, adopted)
  await shop.api('/api/rer/agent-policy', { policy: next.policy }, { as: '' })
  adopted = next.payload
 }
 const policy = async (rules, options = {}) => {
  // A signed withdrawal stays in every later policy.
  revoked = options.revoked ?? revoked
  const document = autonomousPolicy()
  document.rules.push(...rules)
  if (rules.some(rule => rule.do === 'review')) document.reviewers = ['sponsor']
  const signed = await policyEnvelope(context, document, { revision: ++revision, seq: revision, ...(revoked ? { revoked } : {}), ...options })
  await shop.api('/api/rer/agent-policy', { policy: signed.policy }, { as: '' })
  adopted = signed.payload
 }
 const reconsent = scope => { context.consent = randomUUID(); return accessToken(context, { scope }) }
 const hold = async (request, bearer) => {
  const answer = await call(request, bearer)
  assert.equal(refusal(answer), 'approval_required')
  const path = '/agents/api/approvals/' + answer.result._meta['com.runeditrun/error'].approval.id
  const { approval } = await shop.api(path)
  return async () => (await shop.api(path + '/approve', { revision: approval.revision, summary_sha256: approval.summary_sha256 })).approval
 }
 return { hold, reconsent, ...fixture, token, name, call, inspect, prepare, args, storefront, policy, renew }
}
const refusal = answer => answer.result._meta['com.runeditrun/error']?.code

test('Built Stall publishes only the inspected person-prepared revision and recovers a lost reply after restart', async t => {
 const { shop, sku, context, stock, token, catalog, rpc, name, call, inspect, prepare, args, storefront, requests } = await publishingShop(t)
 const prior = await accessToken(context, { scope: 'catalog:read sales:read orders:read refunds:prepare' })
 assert.deepEqual((await rpc(prior, 'tools/list', {})).result.tools.map(tool => tool.name),
  ['stall.catalog.list', 'stall.catalog.read', 'stall.order.read', 'stall.refund.prepare', 'stall.sales.reconcile'])
 const listed = (await rpc(token, 'tools/list', {})).result.tools
 assert.deepEqual(listed.map(tool => tool.name), ['stall.catalog.inspect', name])
 assert.deepEqual(listed[1]._meta['com.runeditrun/classes'], ['external'])
 const grant = await shop.api('/api/stall/agent-token', {})
 const agent = { as: '', headers: { authorization: 'Bearer ' + grant.token } }
 const written = await prepare(undefined, agent)
 await shop.command('product.approve', args(written.revision), { ...agent, status: 403 })
 assert.equal((await inspect()).ready, false)
 assert.equal(refusal(await call(args(written.revision))), 'not_ready')
 const draft = await prepare(written.revision)
 const request = args(draft.revision)
 const before = await inspect()
 assert.deepEqual(before, { sku, revision: draft.revision, ready: true, draft: draft.value.draft, status: 'draft', publishedRevision: null })
 assert.equal((await call(request, catalog, 403)).error.data.code, 'insufficient_scope')
 await call(request, await accessToken(context, { business: randomUUID() }), 401)
 await call(request, await accessToken(context, { consent: undefined }), 401)
 assert.equal(refusal(await call(args(written.revision))), 'changed')
 assert.equal(refusal(await call({ ...args(before.revision), unitCents: 1 })), 'undeclared_arguments')
 stock.setAvailable(sku, '0')
 assert.equal(refusal(await call(args(before.revision))), 'no_stock')
 stock.setAvailable(sku, '3')
 stock.items[0].archived = true
 assert.equal(refusal(await call(args(before.revision))), 'pier_sku')
 stock.items[0].archived = false
 assert.deepEqual(await storefront(), [])
 await call(request) // Discard the reply.
 const count = requests()
 const receipt = (await call(request)).result.structuredContent
 assert.equal(receipt.publishedRevision, before.revision)
 await shop.restart()
 assert.deepEqual((await call(request)).result.structuredContent, receipt)
 assert.equal(requests(), count)
 assert.equal(refusal(await call({ ...request, revision: receipt.revision })), 'idempotency_conflict')
 assert.equal(refusal(await call(args(before.revision))), 'changed')
 assert.deepEqual(await inspect(), { ...receipt, ready: false, draft: null })
 const [item] = await storefront()
 assert.deepEqual([item.sku, item.description, item.unitCents, item.available], [sku, before.draft.description, 2450, '3'])
 const state = await shop.api('/api/stall/state')
 const events = state.audit.filter(row => row.action === 'product.published')
 assert.deepEqual(events.map(row => [row.actor, row.subject, row.id]), [['agent:' + context.agentId, sku, receipt.revision]])
 assert.equal(state.products[0].value.approval.by, events[0].actor)
 assert.deepEqual([stock.orders.size, stock.shipments.size, stock.payments.size, shop.messages.length], [0, 0, 0, 0])
})

test('Built Stall enforces review, revocation and Stop before storefront publication', async t => {
 const { shop, context, settings, call, args, prepare, policy, hold, reconsent, storefront } = await publishingShop(t)
 const draft = await prepare()
 const request = args(draft.revision)
 const external = { id: 'public', class: 'external', agent: context.agentId }
 await policy([{ ...external, do: 'blocked' }])
 assert.equal(refusal(await call(request)), 'policy_blocked')
 await policy([{ ...external, do: 'review' }])
 assert.equal(refusal(await call(request)), 'person_required')
 await policy([{ ...external, do: 'approval', approver: ['sponsor'], wait: 'PT1H' }])
 const approve = await hold(request)
 assert.deepEqual(await storefront(), [])
 const next = await prepare(draft.revision)
 assert.equal((await approve()).state, 'refused')
 await policy([], { paused: true })
 assert.equal(refusal(await call(args(next.revision))), 'agents_paused')
 await policy([], { revoked: { agents: [], consents: [context.consent] } })
 await call(args(next.revision), undefined, 401)
 assert.deepEqual(await storefront(), [])
 const dropped = await policyEnvelope(context, autonomousPolicy(), { revision: 99, seq: 99 })
 assert.equal((await shop.api('/api/rer/agent-policy', { policy: dropped.policy }, { as: '', status: 409 })).code, 'policy_stale')
 await policy([])
 await call(args(next.revision), undefined, 401)
 const renewed = await reconsent('catalog:publish')
 assert.equal(refusal(await call(args(randomUUID()), renewed)), 'changed')
 await shop.api('/api/rer/business-settings', { settings: await settings({ detached: true, rev: 2 }) }, { as: '' })
 await call(args(next.revision), renewed, 401)
 assert.deepEqual(await storefront(), [])
})

test('Built Stall executes an exact personal approval and counts that publication toward the agent daily limit', async t => {
 const { context, prepare, args, policy, hold, inspect, call, storefront } = await publishingShop(t)
 const draft = await prepare()
 const request = args(draft.revision)
 await policy([{ id: 'hold', class: 'external', do: 'approval', approver: ['sponsor'], wait: 'PT1H' }])
 const approve = await hold(request)
 assert.deepEqual(await storefront(), [])
 assert.equal((await approve()).state, 'executed')
 const receipt = (await call(request)).result.structuredContent
 assert.equal(receipt.publishedRevision, draft.revision)
 assert.equal((await inspect()).publishedRevision, draft.revision)
 const next = await prepare(receipt.revision)
 await policy([{ id: 'fallback', class: 'external', do: 'blocked' },
  { id: 'one', class: 'external', seed: 'stall', agent: context.agentId, max_per_day: 1, do: 'autonomous' }])
 assert.equal(refusal(await call(args(next.revision))), 'policy_blocked')
 assert.equal((await inspect()).publishedRevision, draft.revision)
 await checkOwnerRequest(await operationsShop(t))
 // A held request waits as long as the company says, long after the bearer that asked has expired.
 const time = { now: Date.now() }
 let intervene
 await checkApprovalWait(await operationsShop(t, () => intervene?.(), () => new Date(time.now).toISOString()), time, hook => intervene = hook)
})

test('A new Business policy during the Pier read fences the native publication and audit', async t => {
 const started = Promise.withResolvers(), resume = Promise.withResolvers()
 const { shop, prepare, args, policy, call, storefront } = await publishingShop(t, () => {
  started.resolve()
  return resume.promise
 })
 const request = args((await prepare()).revision)
 const result = call(request)
 try {
  await Promise.race([started.promise, result.then(() => assert.fail('Expected a Pier check'))])
  await policy([{ id: 'stop', class: 'external', do: 'blocked' }])
 } finally { resume.resolve() }
 assert.equal(refusal(await result), 'changed')
 assert.deepEqual(await storefront(), [])
 assert.equal((await shop.api('/api/stall/state')).audit.some(row => row.action === 'product.published'), false)
})

async function copyShop(t, onStock) {
 const fixture = await publishingShop(t, onStock)
 const { context, rpc, shop, sku, prepare, call, args } = fixture
 const original = await prepare()
 const live = await shop.command('product.approve', { sku, revision: original.revision })
 const scope = 'catalog:publish catalog:refresh'
 const writer = await accessToken(context, { scope })
 const refresh = (input, bearer = writer, status = 200) => rpc(bearer, 'tools/call', { name: 'stall.catalog.refresh', arguments: input }, status)
 const inspect = async () => (await rpc(writer, 'tools/call', { name: 'stall.catalog.inspect', arguments: { sku } })).result.structuredContent
 const copy = (revision = live.revision) => ({ ...args(revision), description: 'Blue glazed stoneware mug' })
 const publishCopy = (input, status) => call(input, writer, status)
 return { ...fixture, writer, scope, live, copy, refresh, inspect, publishCopy }
}

/** An agent can read and refresh a product that came in through Move in. */
async function movedInProduct(t) {
 const { shop, sku, storefront, context, rpc } = await publishingShop(t)
 const csv = `Handle,Title,Body (HTML),Published,Status,Option1 Name,Option1 Value,Variant SKU,Variant Price\nblue-mug,Blue mug,Stoneware mug,TRUE,active,Title,Default Title,${sku},24.50\n`
 const review = await shop.api('/api/stall/imports/preview', { csv })
 assert.equal((await shop.api('/api/stall/imports/apply', { csv, fingerprint: review.fingerprint, reviewedAt: review.reviewedAt })).state, 'completed')
 assert.equal((await storefront())[0].name, 'Blue mug')
 const writer = await accessToken(context, { scope: 'catalog:publish catalog:refresh' })
 const ask = async (name, args) => (await rpc(writer, 'tools/call', { name, arguments: args })).result
 const seen = (await ask('stall.catalog.inspect', { sku })).structuredContent
 assert.deepEqual([seen?.sku, seen?.status], [sku, 'published'])
 const drafted = (await ask('stall.catalog.refresh', { sku, revision: seen.revision, description: 'Blue glazed stoneware mug', idempotency_key: randomUUID() })).structuredContent
 assert.equal((await ask('stall.catalog.inspect', { sku })).structuredContent.draft.description, 'Blue glazed stoneware mug')
 assert.equal((await ask('stall.catalog.publish', { sku, revision: drafted.revision, idempotency_key: randomUUID() })).structuredContent?.status, 'published')
}

test('Delegated copy refresh uses only published terms and recovers both lost replies across restarts', async t => {
 const { shop, context, token, scope, writer, live, sku, copy, refresh, inspect, publishCopy, call, args, rpc, storefront, stock, requests } = await copyShop(t)
 assert.deepEqual((await rpc(writer, 'tools/list', {})).result.tools.map(tool => tool.name),
  ['stall.catalog.inspect', 'stall.catalog.publish', 'stall.catalog.refresh'])
 const input = copy((await inspect()).revision)
 for (const bearer of [token, await accessToken(context, { scope: 'catalog:refresh' })])
  assert.equal((await refresh(input, bearer, 403)).error.data.code, 'insufficient_scope')
 for (const extra of [{ unitCents: 1 }, { name: 'Other' }, { details: {} }, { active: true }, { publishAt: null }])
  assert.equal(refusal(await refresh({ ...copy(), ...extra })), 'undeclared_arguments')
 assert.equal(refusal(await refresh(copy(randomUUID()))), 'changed')
 await refresh(input)
 await shop.restart()
 const receipt = (await refresh(input)).result.structuredContent
 const draft = await inspect()
 assert.deepEqual(receipt, { sku, revision: draft.revision })
 const { approval, ...terms } = live.value
 assert.deepEqual(draft, { ...receipt, ready: true, status: 'published', publishedRevision: approval.revision,
  draft: { ...terms, description: input.description } })
 assert.equal((await storefront())[0].description, terms.description)
 assert.equal(refusal(await refresh(copy(draft.revision))), 'not_ready')
 assert.equal(refusal(await refresh({ ...input, description: 'Different' })), 'idempotency_conflict')
 const other = await accessToken({ ...context, agentId: randomUUID() }, { scope })
 for (const bearer of [token, other, await accessToken(context, { scope, consent: randomUUID() })])
  assert.equal(refusal(await call(args(draft.revision), bearer)), 'not_ready')
 stock.setAvailable(sku, '0')
 assert.equal(refusal(await publishCopy(args(draft.revision))), 'no_stock')
 stock.setAvailable(sku, '3')
 const request = args(draft.revision)
 await publishCopy(request)
 const count = requests()
 await shop.restart()
 const published = (await publishCopy(request)).result.structuredContent
 assert.equal(requests(), count)
 assert.equal(published.publishedRevision, draft.revision)
 assert.deepEqual(await inspect(), { ...published, draft: null, ready: false })
 const [item] = await storefront()
 assert.deepEqual([item.sku, item.name, item.description, item.unitCents, item.available], [sku, terms.name, input.description, 2450, '3'])
 const page = await shop.request('/shop/mug-blue', { as: '' })
 assert.equal(page.status, 200)
 assert.ok((await page.text()).includes(input.description))
 const state = await shop.api('/api/stall/state')
 const actor = 'agent:' + context.agentId
 assert.deepEqual(state.products[0].value.details, terms.details)
 assert.equal(state.products[0].value.approval.by, actor)
 assert.deepEqual(state.audit.filter(row => row.actor === actor).map(row => [row.action, row.id]).sort(),
  [['product.prepared', draft.revision], ['product.published', published.revision]])
 assert.deepEqual([stock.orders.size, stock.shipments.size, stock.payments.size, shop.messages.length], [0, 0, 0, 0])
 await movedInProduct(t)
})

test('Delegated copy refuses pending personal work, changed terms and intervening edits to held revisions', async t => {
 const { shop, sku, live, refresh, copy, inspect, publishCopy, args, writer, hold, policy, storefront } = await copyShop(t)
 const grant = await shop.api('/api/stall/agent-token', {})
 const personal = await shop.command('product.prepare', { ...live.value, revision: live.revision, description: 'Personal' },
  { as: '', headers: { authorization: 'Bearer ' + grant.token } })
 assert.equal(refusal(await refresh(copy(personal.revision))), 'not_ready')
 assert.equal(refusal(await publishCopy(args(personal.revision))), 'not_ready')
 const current = await shop.command('product.approve', { sku, revision: personal.revision })
 const draft = (await refresh(copy(current.revision))).result.structuredContent
 // Simulate terms drifting independently of the optimistic revision.
 await shop.db.prepare("UPDATE st_products SET value_json=json_set(value_json,'$.unitCents',2900) WHERE id=?").bind(sku).run()
 assert.equal((await inspect()).ready, false)
 assert.equal(refusal(await publishCopy(args(draft.revision))), 'not_ready')
 await shop.db.prepare("UPDATE st_products SET value_json=json_set(value_json,'$.unitCents',2450) WHERE id=?").bind(sku).run()
 assert.equal((await inspect()).ready, true)
 await policy([{ id: 'hold', class: 'external', do: 'approval', approver: ['sponsor'], wait: 'PT1H' }])
 const approve = await hold(args(draft.revision), writer)
 const replacement = await shop.command('product.prepare', { ...live.value, revision: draft.revision, unitCents: 3000 })
 assert.equal((await approve()).state, 'refused')
 assert.equal(refusal(await refresh(copy(replacement.revision))), 'not_ready')
 assert.equal((await storefront())[0].description, 'Personal')
 const next = await shop.command('product.approve', { sku, revision: replacement.revision })
 const revised = (await refresh(copy(next.revision))).result.structuredContent
 assert.equal((await inspect()).draft.unitCents, 3000)
 const execute = await hold(args(revised.revision), writer)
 assert.equal((await execute()).state, 'executed')
 assert.equal((await inspect()).publishedRevision, revised.revision)
 assert.equal((await storefront())[0].unitCents, 3000)
})

test('Delegated copy respects elected review, restricted policy, revoked consent and Stop', async t => {
 let intervene
 const { context, settings, shop, inspect, policy, refresh, copy, publishCopy, args, scope, call, reconsent, storefront } =
  await copyShop(t, () => intervene?.())
 await policy([{ id: 'block', class: 'standard', do: 'blocked' }])
 assert.equal(refusal(await refresh(copy())), 'policy_blocked')
 await policy([{ id: 'review', class: 'standard', do: 'review' }])
 const draft = (await refresh(copy())).result.structuredContent
 assert.equal(refusal(await publishCopy(args(draft.revision))), 'not_ready')
 const { reviews } = await shop.api('/agents/api/reviews')
 const review = reviews.find(r => r.tool === 'stall.catalog.refresh')
 await shop.api('/agents/api/reviews/' + review.id + '/reviewed', {})
 assert.equal((await inspect()).ready, true)
 intervene = () => shop.api('/agents/api/reviews/' + review.id + '/flag', {})
 try { assert.equal(refusal(await publishCopy(args(draft.revision))), 'changed') }
 finally { intervene = undefined }
 assert.equal((await inspect()).ready, false)
 await shop.api('/agents/api/reviews/' + review.id + '/reviewed', {})
 await policy([{ id: 'hold', class: 'external', do: 'review' }])
 assert.equal(refusal(await publishCopy(args(draft.revision))), 'person_required')
 await policy([], { revoked: { agents: [], consents: [context.consent] } })
 await publishCopy(args(draft.revision), 401)
 await policy([])
 await publishCopy(args(draft.revision), 401)
 const renewed = await reconsent(scope)
 assert.equal(refusal(await call(args(draft.revision), renewed)), 'not_ready')
 await shop.api('/api/rer/business-settings', { settings: await settings({ detached: true, rev: 2 }) }, { as: '' })
 await call(args(draft.revision), renewed, 401)
 assert.equal((await storefront())[0].description, 'Glazed stoneware')
})

test('Delegated copy checks authority, its sponsor and exact terms through the stock read', async t => {
 let intervene
 const { context, shop, sku, refresh, copy, inspect, publishCopy, args, scope, call, policy, storefront } =
  await copyShop(t, () => intervene?.())
 const draft = (await refresh(copy())).result.structuredContent
 const attempt = async (change, bearer) => {
  intervene = change
  try { assert.equal(refusal(await call(args(draft.revision), bearer)), 'changed') }
  finally { intervene = undefined }
  assert.equal((await inspect()).revision, draft.revision)
 }
 const iat = Math.floor(Date.now() / 1000), jti = randomUUID()
 const bearer = await accessToken(context, { scope, jti, iat, exp: iat + 300 })
 const { issuer, installationId, privateKey, kid } = context.signer
 const revocation = await signJws(privateKey, kid, 'rer-agent-access-revocation+jwt', {
  iss: issuer, aud: shop.origin, installation_id: installationId, business: context.business,
  token_id: jti, token_exp: iat + 300, iat, exp: iat + 300,
 })
 await attempt(() => shop.api('/api/rer/agent-access/revoke', { revocation }, { as: '' }), bearer)
 await call(args(draft.revision), bearer, 401)
 const writer = await accessToken(context, { scope })
 await attempt(() => policy([{ id: 'restrict', class: 'external', do: 'blocked' }]), writer)
 assert.equal(refusal(await publishCopy(args(draft.revision))), 'policy_blocked')
 await policy([])
 // The person behind the grant changes during the stock read.
 const sponsor = step => shop.db.prepare("UPDATE oa_operators SET version=version+? WHERE role='owner'").bind(step).run()
 intervene = () => sponsor(1)
 try { assert.equal(refusal(await publishCopy(args(draft.revision))), 'changed') }
 finally { intervene = undefined; await sponsor(-1) }
 assert.equal((await inspect()).revision, draft.revision)
 assert.equal((await storefront())[0].description, 'Glazed stoneware')
 await attempt(() => shop.db.prepare("UPDATE st_products SET value_json=json_set(value_json,'$.draft.details.tags[0]','Other') WHERE id=?").bind(sku).run(), writer)
 assert.equal((await inspect()).ready, false)
 assert.equal((await storefront())[0].description, 'Glazed stoneware')
 const { audit } = await shop.api('/api/stall/state')
 assert.equal(audit.filter(row => row.action === 'product.published').length, 1)
})

const write = args => ({ ...args, idempotency_key: randomUUID() })

async function operationsShop(t, onStock, clock, counts) {
 const fixture = await publishingShop(t, onStock, clock, counts)
 const { context, rpc, shop, sku } = fixture
 const token = scope => accessToken(context, { scope })
 const operator = await token('catalog:prepare catalog:publish orders:list fulfillment:dispatch returns:read returns:accept')
 const invoke = (name, args, bearer = operator, status = 200) =>
  rpc(bearer, 'tools/call', { name: 'stall.' + name, arguments: args }, status)
 async function run(name, args, bearer) {
  // Exercise the same valid arguments before the authorized call, including
  // after restart. Sales reporting cannot read or replay commerce operations.
  const denied = await invoke(name, args, fixture.sales, 403)
  assert.equal(denied.error.data.code, 'insufficient_scope')
  const answer = await invoke(name, args, bearer)
  assert.equal(answer.result.isError, false, name + ' ' + refusal(answer))
  return answer.result.structuredContent
 }
 const product = write({ sku, name: 'Blue cup', description: 'Blue porcelain cup', unitCents: 2450 })
 const sale = () => shop.command('order.manual', {
  idempotencyKey: randomUUID(), customerEmail: 'owner@example.test', name: 'Test Buyer',
  address: { line1: '1 Test Lane', city: 'Austin', state: 'TX', postal_code: '78702', country: 'US' },
  lines: [{ sku, quantity: 2 }], expectedTotalCents: 4900, amountCents: 4900, method: 'cash', receivedOn: '2025-01-01',
 })
 return { ...fixture, operator, token, invoke, run, product, sale }
}

test('Explicit preparation creates the exact storefront revision without extending either previous catalog grant', async t => {
 const { shop, sku, context, invoke, run, product, token, storefront, args, policy } = await operationsShop(t)
 const old = await token('catalog:publish catalog:refresh catalog:read orders:read refunds:prepare sales:read')
 for (const name of ['catalog.prepare', 'storefront.inspect', 'storefront.refresh', 'shipping.set', 'collection.save', 'order.list', 'shipment.dispatch', 'return.list', 'return.accept', 'return.prepare_refund'])
  assert.equal((await invoke(name, product, old, 403)).error.data.code, 'insufficient_scope')
 const writer = await token('catalog:prepare')
 await invoke('catalog.publish', args(randomUUID()), writer, 403)
 const { idempotency_key, ...unkeyed } = product
 assert.equal(refusal(await invoke('catalog.prepare', unkeyed, writer)), 'idempotency_key_required')
 assert.equal(refusal(await invoke('catalog.prepare', { idempotency_key }, writer)), 'invalid_arguments')
 const draft = await run('catalog.prepare', product, writer)
 assert.deepEqual(await storefront(), [])
 assert.equal(refusal(await invoke('catalog.prepare', write({ ...product, revision: draft.revision }))), 'not_ready')
 assert.equal((await run('catalog.inspect', { sku })).ready, true)
 for (const bearer of [old, await accessToken(context, { consent: randomUUID() }), await accessToken({ ...context, agentId: randomUUID() })]) {
  assert.equal((await run('catalog.inspect', { sku }, bearer)).ready, false)
  assert.equal(refusal(await invoke('catalog.publish', args(draft.revision), bearer)), 'not_ready')
 }
 const publishDraft = write(draft)
 const receipt = await run('catalog.publish', publishDraft)
 await shop.restart()
 assert.deepEqual(await run('catalog.prepare', product, writer), draft)
 assert.deepEqual(await run('catalog.publish', publishDraft), receipt)
 assert.equal((await run('catalog.inspect', { sku })).publishedRevision, draft.revision)
 assert.ok((await (await shop.request('/shop/mug-blue', { as: '' })).text()).includes(product.description))
 await policy([{ id: 'review', class: 'standard', do: 'review' }])
 const next = await run('catalog.prepare', write({ ...product, revision: receipt.revision, unitCents: 2700 }))
 assert.equal(refusal(await invoke('catalog.publish', write(next))), 'not_ready')
 const { reviews } = await shop.api('/agents/api/reviews')
 const review = reviews.find(r => r.tool === 'stall.catalog.prepare')
 await shop.api('/agents/api/reviews/' + review.id + '/reviewed', {})
 assert.equal(refusal(await invoke('catalog.publish', write(next), old)), 'not_ready')
 await run('catalog.publish', write(next))
 assert.equal((await storefront())[0].unitCents, 2700)
 assert.equal((await shop.api('/api/stall/state')).audit.filter(a => a.action === 'product.published').length, 2)
})

// Recover a lost reply with the original key after restart. Verify the
// native effect while the review is still open, before anyone marks it.
async function recoverReview(shop, invoke, name, args, bearer) {
 const first = await invoke(name, args, bearer)
 assert.equal(first.result.isError, false, refusal(first))
 const queue = async () => (await shop.api('/agents/api/reviews')).reviews
 const [review] = await queue()
 assert.equal(review.tool, 'stall.' + name)
 assert.equal(first.result._meta['com.runeditrun/decision'].id, review.decision_id)
 assert.deepEqual(first.result._meta['com.runeditrun/review'], { id: review.id })
 assert.equal(review.state, 'open')
 assert.equal(review.undo.available, false)
 assert.deepEqual(review.classes, [{ class: 'external', facts: { counterparty: 'known', measure: 1 } }])
 assert.equal(review.summary.target.id, args.caseId ?? args.orderId)
 assert.ok(review.summary.items[0].includes(args.revision))
 if (args.caseId) {
  assert.ok(review.summary.items[0].includes(args.orderRevision))
  const { cases } = (await invoke('return.list', { caseId: args.caseId })).result.structuredContent
  assert.equal(cases[0].state, 'accepted')
 } else {
  const { orders } = (await invoke('order.list', { orderId: args.orderId })).result.structuredContent
  assert.equal(orders[0].status, 'shipped')
 }
 await shop.restart()
 const { result } = await invoke(name, args, bearer)
 assert.equal(result.isError, false)
 assert.deepEqual(result.structuredContent, first.result.structuredContent)
 assert.equal(result._meta['com.runeditrun/decision'].disposition, 'review')
 assert.deepEqual(result._meta['com.runeditrun/review'], { id: review.id })
 assert.deepEqual(await queue(), [review])
 const { rows } = await shop.api('/agents/api/audit')
 const linked = rows.filter(row => row.review?.id === review.id)
 assert.equal(linked.length, 2)
 const [done, replay] = linked
 assert.deepEqual([done.id, done.decision, done.outcome, done.approval], [review.decision_id, 'review', 'done', null])
 assert.deepEqual([replay.replay_of, replay.outcome], [done.id, 'replayed'])
 const path = '/agents/api/reviews/' + review.id
 await shop.api(path + '/reviewed', {}, { as: '', headers: { authorization: 'Bearer ' + bearer }, status: 403 })
 await shop.api(path + '/undo', {}, { status: 409 })
 const marked = (await shop.api(path + '/reviewed', {})).review
 assert.deepEqual([marked.state, marked.marked_by], ['reviewed', done.sponsor.id])
 return result.structuredContent
}

test('Signed queues dispatch autonomously and accept a routine return before retrospective review through restart', async t => {
 const { shop, sku, context, stock, sale, product, run, invoke, token, policy, settings, reconsent } = await operationsShop(t)
 await run('catalog.publish', write(await run('catalog.prepare', product)))
 const order = await sale(), orderId = order.id
 const reader = await token('orders:list'), cases = await token('returns:read')
 const orderView = async () => (await run('order.list', { orderId }, reader)).orders[0]
 await invoke('return.list', { limit: 1 }, reader, 403)
 await invoke('order.list', { orderId }, cases, 403)
 const first = await orderView()
 assert.deepEqual(first, { orderId, revision: order.revision, status: 'reserved', shipment: 'none', service: 'ship' })
 const trackingNumber = '9400 1000 0000 0000 0000 01'
 const dispatch = write({ orderId, revision: first.revision, trackingNumber })
 await invoke('shipment.dispatch', dispatch, reader, 403)
 assert.equal(refusal(await invoke('shipment.dispatch', write({ ...dispatch, revision: randomUUID() }))), 'changed')
 assert.equal(refusal(await invoke('shipment.dispatch', write({ ...dispatch, lines: [] }))), 'undeclared_arguments')
 const shipped = await run('shipment.dispatch', dispatch, await token('fulfillment:dispatch'))
 await shop.restart()
 // Order search reads the saved receipt without refreshing it from Pier.
 const saved = (await shop.api('/api/stall/orders')).orders.find(o => o.id === orderId)
 const [receipt] = saved.shipment.dispatches
 assert.deepEqual(receipt.tracking, [{ trackingCode: trackingNumber }])
 const other = await sale()
 assert.equal(refusal(await invoke('shipment.dispatch', write({ orderId: other.id, revision: other.revision, trackingNumber: 'USPS 9400100000000000000001' }))), 'tracking_used')
 await shop.command('order.cancel', { orderId: other.id, revision: other.revision, reason: 'Not needed' })
 assert.equal(receipt.trackingNotice.status, 'suppressed')
 assert.equal(receipt.parcel.id, shipped.parcelId)
 assert.deepEqual(await run('shipment.dispatch', dispatch), shipped)
 assert.equal((await orderView()).status, 'shipped')
 assert.equal((await orderView()).revision, shipped.revision)
 assert.equal(stock.shipments.size, 1)
 const [line] = stock.orders.get(order.reservation.id).lines
 assert.deepEqual([line.reserved, line.dispatched], ['0', '2'])
 await shop.command('return.policy.save', { windowDays: 30, condition: 'Unused', returnShipping: 'Bring to the shop' })
 const request = async (reason, quantity) => (await shop.api('/api/stall/returns/requests',
  { orderId, kind: 'return', lines: [{ sku, quantity, reason }] }, { status: 201 })).case.id
 const caseId = await request('changed_mind', 1)
 const view = async () => (await run('return.list', { caseId }, cases)).cases[0]
 const { revision, orderRevision, routine } = await view()
 assert.equal(routine, true)
 const accept = write({ caseId, revision, orderRevision })
 await invoke('return.accept', accept, reader, 403)
 await invoke('return.accept', accept, cases, 403)
 assert.equal(refusal(await invoke('return.accept', write({ ...accept, decision: 'refuse' }))), 'undeclared_arguments')
 assert.equal(refusal(await invoke('return.accept', write({ ...accept, orderRevision: randomUUID() }))), 'changed')
 await policy([{ id: 'returns', class: 'external', do: 'blocked' }])
 assert.equal(refusal(await invoke('return.accept', write(accept))), 'policy_blocked')
 assert.equal((await view()).state, 'requested')
 await policy([{ id: 'returns', class: 'external', do: 'review' }])
 await shop.api('/agents/api/pause', { paused: true })
 assert.equal(refusal(await invoke('return.accept', accept)), 'agents_paused')
 await shop.api('/agents/api/pause', { paused: false })
 assert.equal(refusal(await invoke('return.accept', write({ ...accept, revision: randomUUID() }))), 'changed')
 assert.equal(refusal(await invoke('return.accept', write({ ...accept, orderRevision: randomUUID() }))), 'changed')
 assert.deepEqual((await shop.api('/agents/api/reviews')).reviews, [])
 assert.deepEqual(await recoverReview(shop, invoke, 'return.accept', accept, await token('returns:accept')), { caseId, state: 'accepted' })
 assert.equal(refusal(await invoke('return.accept', { ...accept, orderRevision: randomUUID() })), 'idempotency_conflict')
 assert.equal(refusal(await invoke('return.accept', write(accept))), 'changed')
 await policy([])
 // The owner lets Stall write about what agents do, and takes that back before the mail has left.
 await shop.command('order.mail.rule', { on: true })
 assert.equal((await run('return.accept', accept)).state, 'accepted')
 await shop.command('order.mail.rule', { on: false })
 assert.equal((await (await shop.mf.getWorker()).scheduled({ scheduledTime: new Date(), cron: '* * * * *' })).outcome, 'ok')
 assert.equal((await view()).state, 'accepted')
 const [buyer] = (await shop.api('/api/stall/returns/eligibility?orderId=' + orderId)).cases
 assert.deepEqual([buyer.state, buyer.progress.length, buyer.refund, buyer.goodsReceivedAt], ['accepted', 2, null, null])
 const { audit, orders } = await shop.api('/api/stall/state')
 // The mail to the customer waits on the order for a person, so the order has a new revision.
 assert.equal(refusal(await invoke('return.prepare_refund', write({ orderId, revision: orderRevision, caseId }), await token('returns:prepare'))), 'changed')
 const refund = write({ orderId, revision: (await view()).orderRevision, caseId })
 const proposer = await token('returns:prepare')
 const propose = 'return.prepare_refund'
 await invoke(propose, refund, await token('refunds:prepare'), 403)
 assert.equal(refusal(await invoke(propose, write(refund), proposer)), 'return_inspection')
 await shop.command('return.inspect', { caseId, revision: (await view()).revision,
  groups: [{ sku, quantity: 1, condition: 'resellable', disposition: 'quarantine', approved: true }] })
 assert.equal(refusal(await invoke(propose, write({ ...refund, amountCents: 1 }), proposer)), 'undeclared_arguments')
 const draft = await run(propose, refund, proposer)
 assert.deepEqual([draft.status, draft.amountCents], ['draft', 2450])
 assert.deepEqual(await run(propose, refund, proposer), draft)
 const paid = await run('order.read', { orderId }, await token('orders:read'))
 assert.deepEqual(paid.refunds, [{ refundId: draft.refundId, status: 'draft', amountCents: 2450 }])
 assert.equal(paid.netRecordedCents, 4900)
 const original = orders.find(o => o.id === orderId)
 assert.equal(original.shipment.approval.by, 'agent:' + context.agentId)
 assert.deepEqual(original.refunds, [])
 for (const action of ['shipment.delegated', 'shipment.shipped', 'return.accepted'])
  assert.deepEqual(audit.filter(row => row.subject === orderId && row.action === action).map(row => row.actor), ['agent:' + context.agentId])
 stock.shipments.values().next().value.tracking = [{ trackingCode: 'TEST-TRACK' }]
 const tracked = (await shop.api('/api/stall/state')).orders.find(o => o.id === orderId)
 assert.equal(tracked.shipment.dispatches[0].trackingNotice.status, 'suppressed')
 assert.deepEqual(tracked.shipment.dispatches, [{ ...receipt, tracking: [{ trackingCode: 'TEST-TRACK' }] }])
 assert.deepEqual(await run('shipment.dispatch', dispatch), shipped)
 // The owner has read that this Pier cannot hold stock, and the customer nothing.
 assert.deepEqual(shop.messages.map(message => message.subject), ['Pier wants an update'])
 // The agent sees that nobody told the customer. A person sends that mail, once.
 const { mail } = await run('order.read', { orderId }, await token('orders:read'))
 assert.deepEqual(mail.filter(entry => entry.notice !== 'confirmation').map(entry => [entry.notice, entry.status, entry.next]), [
  ['tracking', 'not_sent', 'A person sends the tracking mail from the order.'], ['return', 'not_sent', 'A person sends the mail from the order.']])
 const tell = { orderId, notice: 'tracking', dispatchId: tracked.shipment.dispatches[0].id }
 const told = await Promise.all([tracked.revision, tracked.revision].map(revision => shop.request('/api/stall/commands', { method: 'POST', body: { type: 'order.mail.send', payload: { ...tell, revision } } })))
 assert.deepEqual(told.map(response => response.status).sort(), [200, 409])
 const mailed = (await shop.api('/api/stall/state')).orders.find(o => o.id === orderId)
 assert.equal(mailed.shipment.dispatches[0].trackingNotice.status, 'submitted')
 assert.equal((await shop.command('order.mail.send', { ...tell, revision: mailed.revision }, { status: 409 })).error.code, 'MAIL_NOT_WAITING')
 await shop.command('order.mail.send', { orderId, revision: mailed.revision, notice: 'return', noticeId: caseId })
 assert.deepEqual(shop.messages.map(message => message.subject), ['Pier wants an update', 'Track your shipment', 'Your return is accepted'])
 await policy([], { revoked: { agents: [], consents: [context.consent] } })
 await invoke('order.list', {}, reader, 401)
 await invoke('return.list', {}, cases, 401)
 await invoke('shipment.dispatch', dispatch, undefined, 401)
 await invoke('return.accept', accept, undefined, 401)
 await policy([])
 await invoke('return.accept', accept, undefined, 401)
 const renewed = await reconsent('returns:accept')
 assert.equal(refusal(await invoke('return.accept', write(accept), renewed)), 'changed')
 await shop.api('/api/rer/business-settings', { settings: await settings({ detached: true, rev: 2 }) }, { as: '' })
 await invoke('return.accept', accept, renewed, 401)
 assert.equal(stock.shipments.size, 1)
})

test('An agent answers one customer, records a cancellation and drafts its whole refund for a person', async t => {
 const { shop, stock, edge, secret, sku, product, run, invoke, token } = await operationsShop(t)
 await run('catalog.publish', write(await run('catalog.prepare', product)))
 const buy = async email => {
  const { orderId, session } = await purchase(shop, edge, { email, skus: [sku], quantities: [2] })
  await deliverWebhook(shop, secret, edge.pay(session.id))
  return orderId
 }
 const ana = 'ana@example.test', mine = await buy(ana), other = await buy('ben@example.test')
 const support = await token('orders:find returns:request returns:prepare returns:read')
 const find = (reference, customerEmail = ana) => run('order.find', { customerEmail, ...(reference ? { reference } : {}) }, support)
 const [order] = (await find('#' + mine.slice(0, 8).toUpperCase(), 'ANA@example.test')).orders
 assert.deepEqual([order.orderId, order.status, order.cancellation.eligible], [mine, 'reserved', true])
 // Another customer's number reads exactly like one that does not exist.
 const foreign = await find(other)
 assert.deepEqual(foreign.orders, [])
 assert.deepEqual(foreign, await find('no-such-order'))
 const ask = write({ orderId: mine, revision: order.revision, kind: 'cancellation' })
 const asked = await run('return.request', ask, support), caseId = asked.request.caseId
 assert.equal(asked.request.state, 'requested')
 assert.equal((await run('return.request', write(ask), support)).request.caseId, caseId)
 const row = async () => (await run('return.list', { caseId }, support)).cases[0]
 const { revision, orderRevision } = await row()
 assert.equal(refusal(await invoke('return.accept', write({ caseId, revision, orderRevision }))), 'person_required')
 const refund = { orderId: mine, caseId, revision: orderRevision }
 assert.equal(refusal(await invoke('return.prepare_refund', write(refund), support)), 'not_found')
 assert.equal((await shop.api('/api/stall/returns')).cases[0].channel, 'agent')
 await shop.command('return.decide', { caseId, revision, decision: 'accept', explanation: 'Not packed yet' })
 const parcel = await shop.command('shipment.prepare', { orderId: mine, revision: orderRevision, reference: 'Late' }, { status: 409 })
 assert.equal(parcel.error.code, 'CANCELLATION_ACCEPTED')
 const draft = await run('return.prepare_refund', write(refund), support)
 assert.deepEqual([draft.status, draft.amountCents], ['draft', order.totalCents])
 assert.equal(edge.refunds.size, 0)
 const approval = { orderId: mine, revision: draft.revision, refundId: draft.refundId }
 await shop.command('refund.approve', approval)
 const [done] = (await find()).orders
 assert.deepEqual([done.status, done.refundedCents, done.refunds[0].status], ['canceled', order.totalCents, 'succeeded'])
 const [figures] = (await invoke('sales.reconcile', {}, await token('sales:read'))).result.structuredContent.currencies
 assert.equal(figures.outstandingReservedUnits, 2, 'only the other order still waits for its parcel')
 // The owner hears once of each paid order. The customer hears nothing of the request or the decision, and once when the money is back.
 const confirmed = shop.messages.find(m => /confirmed/.test(m.subject)).subject
 assert.deepEqual(shop.messages.map(m => [String(m.to), m.subject.split(':')[0]]).sort(), [[ana, 'Your order is canceled'], [ana, confirmed],
  ['ben@example.test', confirmed], ['owner@example.test', 'New order'], ['owner@example.test', 'New order']])

 // Goods that left the warehouse after the draft stop the payment.
 const late = (await find(undefined, 'ben@example.test')).orders[0]
 const second = await run('return.request', write({ orderId: other, revision: late.revision, kind: 'cancellation' }), support)
 const pending = (await run('return.list', { caseId: second.request.caseId }, support)).cases[0]
 await shop.command('return.decide', { caseId: pending.caseId, revision: pending.revision, decision: 'accept', explanation: 'Not packed yet' })
 const held = await run('return.prepare_refund', write({ orderId: other, caseId: pending.caseId, revision: pending.orderRevision }), support)
 const theirs = (await shop.api('/api/stall/orders')).orders.find(o => o.id === other)
 stock.shipments.set('gone', { id: 'gone', orderId: theirs.reservation.id, reference: 'Gone', createdAt: new Date().toISOString(),
  lines: theirs.reservation.lines.map(l => ({ orderLineId: l.id, itemId: l.itemId, quantity: l.quantity })) })
 const refused = await shop.command('refund.approve', { orderId: other, revision: held.revision, refundId: held.refundId }, { status: 409 })
 assert.equal(refused.error.code, 'FULFILLMENT_STARTED')
 assert.equal(edge.refunds.size, 1)
})

/** A shop whose agent holds every support grant, with the native steps a person or the warehouse takes. */
async function supportShop(t) {
 const fixture = await operationsShop(t), { shop, stock, edge, secret, sku, product, run, token } = fixture
 await run('catalog.publish', write(await run('catalog.prepare', product)))
 await shop.command('return.policy.save', { windowDays: 30, condition: 'Unused', returnShipping: 'Return to shop' })
 const agent = await token('work:read orders:find orders:list orders:read refunds:prepare returns:request returns:read returns:accept returns:prepare fulfillment:dispatch')
 const act = (name, args = {}) => run(name, args, agent), attempt = (name, args) => fixture.invoke(name, write(args), agent)
 const order = async id => (await shop.api('/api/stall/orders')).orders.find(o => o.id === id)
 const buy = async email => {
  const { orderId, session } = await purchase(shop, edge, { email, skus: [sku], quantities: [2] })
  await deliverWebhook(shop, secret, edge.pay(session.id))
  return orderId
 }
 const at = async id => ({ orderId: id, revision: (await order(id)).revision })
 const ask = async (id, kind, items) => (await act('return.request', write({ ...await at(id), kind, ...(items ? { items } : {}) }))).request.caseId
 const caseRow = async caseId => (await act('return.list', { caseId })).cases[0]
 const accept = async caseId => shop.command('return.decide', { caseId, revision: (await caseRow(caseId)).revision, decision: 'accept', explanation: 'Agreed' })
 const send = async id => act('shipment.dispatch', write(await at(id)))
 async function leave(id) {
  const { reservation } = await order(id)
  stock.shipments.set('gone-' + id, { id: 'gone-' + id, orderId: reservation.id, reference: 'Gone ' + id, createdAt: new Date().toISOString(),
   lines: reservation.lines.map(l => ({ orderLineId: l.id, itemId: l.itemId, quantity: l.quantity })) })
 }
 const approve = (draft, options) => shop.command('refund.approve', { orderId: draft.orderId, revision: draft.revision, refundId: draft.refundId }, options)
 const work = async id => {
  const { steps, owedToCustomers: owed, stock: { products } } = await act('work.list')
  return { steps: steps.filter(step => step.orderId === id).map(step => [step.do, step.by]), call: steps.find(step => step.orderId === id && step.call)?.call,
   owed: [owed.goodsNotSent.cents, owed.refundsNotPaid.cents, owed.totalCents], sold: products[0].soldLast7Days }
 }
 return { ...fixture, act, attempt, order, buy, at, ask, caseRow, accept, send, leave, approve, work }
}

test('The work list follows a cancellation and an item refund without a refused call or a debt counted twice', async t => {
 await checkSoldElsewhere(await operationsShop(t, undefined, undefined, { reserveAvailable: true }))
 const { shop, stock, edge, sku, act, order, buy, at, ask, caseRow, accept, send, leave, approve, work } = await supportShop(t)
 const ana = await buy('ana@example.test')
 assert.deepEqual((await work(ana)).steps, [['dispatch', 'agent']])
 // An agent hears that the customer left a note, not what it says, and may still send the parcel.
 const shopper = value => shop.db.prepare("UPDATE st_orders SET value_json=json_patch(value_json,?) WHERE id=?").bind(JSON.stringify({ shopper: value }), ana).run()
 const why = async () => (await act('work.list')).steps.find(step => step.orderId === ana).why
 assert.doesNotMatch(await why(), /note/)
 await shopper({ note: 'Please wrap it twice.', answers: {}, fieldLabels: {}, fieldsRevision: 'x' })
 assert.match(await why(), /The customer left a note or gift wish at checkout\. Tell a person/)
 assert.doesNotMatch(await why(), /wrap it twice/)
 assert.deepEqual((await work(ana)).steps, [['dispatch', 'agent']])
 await shopper(null)
 // A card checkout nobody paid leaves the list after a week. A bank transfer stays until its money comes or a person closes it.
 const unpaid = async change => {
  const { payment, reservation, ...rest } = await order(ana), id = randomUUID()
  const value = { ...rest, id, checkoutKey: id, status: 'awaiting_payment', totalCents: 700, createdAt: new Date(Date.now() - 9 * 86400000).toISOString(), ...change }
  await shop.db.prepare('INSERT INTO st_orders(id,value_json,revision) VALUES(?,?,?)').bind(id, JSON.stringify(value), rest.revision).run()
  const { count, cents } = (await act('work.list')).unpaidCheckouts
  await shop.db.prepare('DELETE FROM st_orders WHERE id=?').bind(id).run()
  return [count, cents]
 }
 assert.deepEqual(await unpaid({}), [0, 0])
 assert.deepEqual(await unpaid({ bankTransfer: true }), [1, 700])
 assert.deepEqual(await unpaid({ bankTransfer: true, checkoutExpiredAt: new Date().toISOString() }), [0, 0])
 // Each relay refusal gives an agent its own reason and next step. Only a mail that may still go becomes work: a buyer who wants no letters still hears about their order.
 const mailSaid = refusal => shop.db.prepare("UPDATE st_orders SET value_json=json_set(value_json,'$.confirmation',json(?)) WHERE id=?").bind(JSON.stringify({ status: refusal ? 'failed' : 'sent', at: new Date().toISOString(), ...(refusal ? { refusal } : {}) }), ana).run()
 for (const [refusal, why, next, waits] of [
  [{ code: 'business_mail_recipient_forbidden', reason: 'outside_mail_off' }, /not turned on mail to customers/, /Keep the mail/, true],
  [{ code: 'business_mail_reply_address_forbidden' }, /reply address/, /owner fixes the reply address/, true],
  [{ code: 'business_mail_recipient_opted_out' }, /told the company to stop/, /Send them no letters/, true],
  [{ code: 'business_mail_recipient_did_not_ask' }, /did not ask/, /Do not write to them again/, false],
  [{ code: 'business_mail_new_rule' }, /business_mail_new_rule/, /Nothing was sent/, false],
 ]) {
  await mailSaid(refusal)
  const [told] = (await act('order.read', { orderId: ana })).mail, [found] = (await act('order.find', { customerEmail: 'ana@example.test' })).orders
  assert.deepEqual([told.notice, told.status, told.code, told.reason], ['confirmation', 'not_sent', refusal.code, refusal.reason])
  assert.match(told.why, why); assert.match(told.next, next)
  assert.deepEqual(found.mail, [told])
  assert.deepEqual((await work(ana)).steps, [['dispatch', 'agent'], ...(waits ? [['tell_customer', 'person']] : [])])
 }
 // The mail service took nothing and gave no reason.
 await shop.db.prepare("UPDATE st_orders SET value_json=json_set(value_json,'$.confirmation',json(?)) WHERE id=?").bind(JSON.stringify({ status: 'failed', at: new Date().toISOString(), code: 'not_sent' }), ana).run()
 const [untaken] = (await act('order.read', { orderId: ana })).mail
 assert.deepEqual([untaken.status, untaken.why, untaken.next], ['not_sent', 'The mail service did not take this mail, so the customer does not have it.', 'A person sends it from the order.'])
 const [, telling] = (await act('work.list')).steps.filter(step => step.orderId === ana)
 assert.deepEqual([telling.do, telling.by, telling.why], ['tell_customer', 'person', `The confirmation mail was not sent. ${untaken.why} ${untaken.next}`])
 // A mail that may have gone is never work for anyone to send.
 await shop.db.prepare("UPDATE st_orders SET value_json=json_set(value_json,'$.confirmation',json('{\"status\":\"uncertain\",\"at\":\"2026-01-01T00:00:00.000Z\"}')) WHERE id=?").bind(ana).run()
 const [unclear] = (await act('order.read', { orderId: ana })).mail
 assert.equal(unclear.status, 'unconfirmed')
 assert.match(unclear.next, /not send it again.*mail service.*owner/)
 assert.deepEqual((await work(ana)).steps, [['dispatch', 'agent']])
 // A recent one is a person's step, without a call. No agent can close it.
 await shop.db.prepare("UPDATE st_orders SET value_json=json_set(value_json,'$.confirmation.at',?) WHERE id=?").bind(new Date(Date.now() - 3600_000).toISOString(), ana).run()
 const [, looking] = (await act('work.list')).steps.filter(step => step.orderId === ana)
 assert.deepEqual([looking.do, looking.by, looking.call], ['check_mail', 'person', undefined])
 assert.match(looking.why, /^The confirmation email may have been sent: .*“It was sent” or “It was not sent: send it now”\. Never send it again yourself\.$/)
 await mailSaid()
 const canceling = await ask(ana, 'cancellation')
 assert.deepEqual(await work(ana), { steps: [['decide_request', 'person']], call: undefined, owed: [4900, 0, 4900], sold: 2 })
 await shop.api('/api/stall/contact', { submissionId: randomUUID(), email: 'ana@example.test', orderReference: ana, message: 'Please cancel' }, { as: '', status: 202 })
 await accept(canceling)
 const accepted = await work(ana)
 assert.deepEqual(accepted, { steps: [['refund_cancellation', 'agent']], owed: [0, 4900, 4900], sold: 0,
  call: { tool: 'stall.return.prepare_refund', arguments: { ...await at(ana), caseId: canceling } } })
 const draft = await act('return.prepare_refund', write(accepted.call.arguments))
 assert.deepEqual(await work(ana), { steps: [['finish_refund', 'person']], call: undefined, owed: [0, 4900, 4900], sold: 0 })
 edge.failNextRefund()
 await approve(draft)
 assert.deepEqual((await work(ana)).steps, [['finish_refund', 'person']])
 const retry = await shop.command('refund.prepare', { ...await at(ana), caseId: canceling, retryRefundId: draft.refundId, reason: 'Card reissued' })
 await approve({ orderId: ana, revision: retry.revision, refundId: retry.refunds.at(-1).id })
 assert.deepEqual(await work(ana), { steps: [], call: undefined, owed: [0, 0, 0], sold: 0 })
 for (const read of [(await act('order.list', { orderId: ana })).orders[0], await act('order.read', { orderId: ana }), (await act('order.find', { customerEmail: 'ana@example.test' })).orders[0]])
  assert.equal(read.status, 'canceled')

 // Goods left between the draft and its approval. The draft is no debt, and a return still works.
 const ben = await buy('ben@example.test'), late = await ask(ben, 'cancellation')
 await accept(late)
 const lapsed = await act('return.prepare_refund', write({ ...await at(ben), caseId: late }))
 await leave(ben)
 assert.equal((await approve(lapsed, { status: 409 })).error.code, 'FULFILLMENT_STARTED')
 assert.deepEqual(await work(ben), { steps: [['settle_refund', 'person']], call: undefined, owed: [0, 0, 0], sold: 2 })
 const back = await ask(ben, 'return', [{ sku, quantity: 1, reason: 'changed_mind' }])
 assert.deepEqual((await work(ben)).steps, [['decide_request', 'person']])
 await accept(back)
 await shop.command('return.inspect', { caseId: back, revision: (await caseRow(back)).revision,
  groups: [{ sku, quantity: 1, condition: 'resellable', disposition: 'restock', approved: true }] })
 assert.deepEqual((await work(ben)).steps, [['settle_refund', 'person']])
 const returned = await shop.command('refund.prepare', { ...await at(ben), caseId: back, reason: 'Inspected' })
 await approve({ orderId: ben, revision: returned.revision, refundId: returned.refunds.at(-1).id })
 assert.deepEqual(await work(ben), { steps: [], call: undefined, owed: [0, 0, 0], sold: 2 })

 // An item refund makes the same units ineligible for a routine return, and its replacement settles a failed one.
 const cy = await buy('cy@example.test')
 await send(cy)
 await ask(cy, 'return', [{ sku, quantity: 1, reason: 'changed_mind' }])
 assert.deepEqual((await work(cy)).steps, [['accept_return', 'agent']])
 const items = async quantity => act('refund.prepare', write({ ...await at(cy), lines: [{ sku, quantity }], reason: 'Arrived chipped' }))
 const chipped = await items(2)
 assert.deepEqual((await work(cy)).steps, [['finish_refund', 'person'], ['decide_request', 'person']])
 edge.failNextRefund()
 await approve(chipped)
 assert.deepEqual((await work(cy)).owed, [0, 4900, 4900])
 await approve(await items(2))
 assert.deepEqual(await work(cy), { steps: [['decide_request', 'person']], call: undefined, owed: [0, 0, 0], sold: 4 })

 // A partly refunded payment cannot use the cancellation refund, so its remainder goes to a person.
 const di = await buy('di@example.test'), part = { id: randomUUID(), kind: 'goodwill', lines: [], amountCents: 500, reason: 'Earlier', status: 'succeeded', preparedBy: 'staff' }
 await shop.db.prepare("UPDATE st_orders SET value_json=json_insert(value_json,'$.refunds[#]',json(?)) WHERE id=?").bind(JSON.stringify(part), di).run()
 await accept(await ask(di, 'cancellation'))
 assert.deepEqual(await work(di), { steps: [['settle_refund', 'person']], call: undefined, owed: [0, 4400, 4400], sold: 4 })
 assert.equal((await order(di)).refunds.length, 1)

 // An order from before the shop changed its market keeps its currency. Its debt is a sum of its own.
 const { owedToCustomers: here } = await act('work.list'), eve = await buy('eve@example.test')
 await shop.db.prepare("UPDATE st_orders SET value_json=json_set(value_json,'$.currency','aud') WHERE id=?").bind(eve).run()
 const none = { count: 0, cents: 0 }, whole = { count: 1, cents: 4900 }
 const waiting = await act('work.list')
 assert.deepEqual([waiting.owedToCustomers, waiting.owedInOtherCurrencies],
  [here, [{ currency: 'AUD', goodsNotSent: whole, refundsNotPaid: none, openClaims: none, totalCents: 4900 }]])
 await accept(await ask(eve, 'cancellation'))
 await act('return.prepare_refund', write((await work(eve)).call.arguments))
 const { steps } = await act('work.list'), { finish_refund: step } = Object.fromEntries(steps.filter(step => step.orderId === eve).map(step => [step.do, step]))
 assert.deepEqual([step.amountCents, step.currency], [4900, 'AUD'])
 assert.ok(steps.filter(step => step.orderId !== eve).every(step => !('currency' in step)))
 assert.equal((await act('order.read', { orderId: eve })).currency, 'AUD')

 // The warehouse sent a parcel straight from Pier and no one opened the desk. The list does not offer to send it again.
 const flo = await buy('flo@example.test')
 assert.deepEqual((await work(flo)).steps, [['dispatch', 'agent']])
 await leave(flo)
 assert.deepEqual((await work(flo)).steps, [])
 assert.equal((await act('order.read', { orderId: flo })).status, 'shipped')
 assert.deepEqual((await act('work.list')).shipments, { read: true })
 // A parcel Pier cannot explain is said, never passed over.
 const gus = await buy('gus@example.test')
 stock.shipments.set('odd', { id: 'odd', orderId: (await order(gus)).reservation.id, reference: 'Odd', createdAt: new Date().toISOString(), lines: [{ orderLineId: 'none', itemId: 'none', quantity: '1' }] })
 const { shipments } = await act('work.list')
 assert.equal(shipments.read, false)
 assert.match(shipments.reason, /may already have left/)
})

test('Cancellation, item and goodwill refunds on one payment never return more than was paid', async t => {
 const { shop, edge, sku, act, attempt, buy, at, ask, accept, send, leave, approve, work, token, invoke } = await supportShop(t)
 const paidBack = async id => {
  const { payment } = (await shop.api('/api/stall/orders')).orders.find(o => o.id === id)
  return [...edge.refunds.values()].filter(r => r.payment_intent === payment.intentId && r.status === 'succeeded').reduce((n, r) => n + r.amount, 0)
 }
 const item = async (id, quantity) => ({ ...await at(id), lines: [{ sku, quantity }], reason: 'Arrived chipped' })
 const goodwill = async (id, amountCents) => ({ ...await at(id), amountCents, reason: 'Late delivery' })
 const limited = async args => assert.equal(refusal(await attempt('refund.prepare', args)), 'refund_limit')
 // Two people approve the same draft at the same moment.
 const twice = draft => Promise.allSettled([approve(draft), approve(draft)])

 const first = await buy('ana@example.test')
 await send(first)
 await twice(await act('refund.prepare', write(await goodwill(first, 3000))))
 await limited(await item(first, 1))
 await limited(await goodwill(first, 1901))
 await twice(await act('refund.prepare', write(await goodwill(first, 1900))))
 await limited(await goodwill(first, 1))
 assert.equal(await paidBack(first), 4900)

 const second = await buy('ben@example.test')
 await send(second)
 // Different proposals at once leave one draft.
 const both = await Promise.all([attempt('refund.prepare', await item(second, 1)), attempt('refund.prepare', await goodwill(second, 4900))])
 assert.equal(both.filter(answer => !answer.result.isError).length, 1)
 await twice(both.find(answer => !answer.result.isError).result.structuredContent)
 const rest = 4900 - await paidBack(second)
 await limited(await goodwill(second, rest + 1).then(args => rest ? args : { ...args, amountCents: 1 }))
 assert.equal(refusal(await attempt('return.request', { ...await at(second), kind: 'cancellation' })), 'not_eligible')
 assert.ok(await paidBack(second) <= 4900)

 // The whole payment went back, then the warehouse sent the goods anyway.
 const third = await buy('cy@example.test'), caseId = await ask(third, 'cancellation')
 await accept(caseId)
 const refund = { ...await at(third), caseId }
 const drafts = await Promise.all([attempt('return.prepare_refund', refund), attempt('return.prepare_refund', refund)])
 assert.equal(drafts.filter(answer => !answer.result.isError).length, 1)
 await twice(drafts.find(answer => !answer.result.isError).result.structuredContent)
 assert.equal(await paidBack(third), 4900)
 await leave(third)
 await shop.command('order.reconcile', { orderId: third })
 await limited(await item(third, 1))
 await limited(await goodwill(third, 1))
 assert.equal(await paidBack(third), 4900)

 // A canceled test sale is worked like any other and is never money.
 const sales = await token('sales:read'), totals = async () => (await invoke('sales.reconcile', {}, sales)).result.structuredContent
 const { currencies } = await totals()
 edge.testNextCheckout()
 const trial = await buy('test@example.test')
 await accept(await ask(trial, 'cancellation'))
 const { steps, owed } = await work(trial)
 assert.deepEqual(steps, [['refund_cancellation', 'agent']])
 assert.deepEqual(owed, [0, 0, 0])
 const after = await totals()
 assert.deepEqual(after.currencies, currencies)
 assert.equal(after.testCurrencies[0].grossRecordedCents, 4900)
 // The same holds when somebody refunds in Stripe itself, an answer is lost or a paid refund fails later.
 await checkRefundTruth({ shop, edge, sku, act, buy, at, send, approve, paidBack, totals })
})

test('Delegated dispatch reconciles only its exact Pier receipt after a lost reply and on later refresh', async t => {
 const { shop, stock, edge, sale, product, run, invoke, policy } = await operationsShop(t)
 await run('catalog.publish', write(await run('catalog.prepare', product)))
 const order = await sale(), orderId = order.id
 const name = 'shipment.dispatch'
 const read = answer => { const { code, uncertain } = answer.result._meta['com.runeditrun/error']; return [code, uncertain] }
 // Pier was away before the parcel was saved, so nothing can have left.
 stock.silent = true
 assert.deepEqual(read(await invoke(name, write({ orderId, revision: order.revision }))), ['pier_refused', undefined])
 stock.silent = false
 edge.loseNextPierResponse('dispatch.create')
 assert.deepEqual(read(await invoke(name, write({ orderId, revision: order.revision }))), ['pier_refused', true])
 const [receipt] = stock.shipments.values()
 const stored = async () => (await shop.api('/api/stall/orders')).orders.find(o => o.id === orderId)
 const pending = await stored()
 assert.equal(pending.shipment.status, 'pending')
 await shop.restart()

 const tracking = [{ trackingCode: 'LATE-TRACK' }]
 const mismatch = async (change, expected) => {
  stock.shipments.set(receipt.id, { ...receipt, tracking, ...change })
  const desk = await shop.api('/api/stall/state')
  assert.match(desk.shipmentSync.error, /Reconcile/)
  assert.deepEqual(desk.orders.find(o => o.id === orderId).shipment, expected.shipment)
  await shop.command('order.reconcile', { orderId }, { status: 502 })
  assert.equal((await stored()).revision, expected.revision)
  assert.equal(shop.messages.length, 0)
 }
 await mismatch({ reference: 'Another parcel' }, pending)
 assert.deepEqual(read(await invoke(name, write({ orderId, revision: pending.revision }))), ['pier_response', true])
 const short = { lines: [{ ...receipt.lines[0], quantity: '1' }] }
 await mismatch(short, pending)
 stock.shipments.set(receipt.id, receipt)
 const retry = write({ orderId, revision: pending.revision })
 const confirmed = await run(name, retry)
 assert.equal(confirmed.parcelId, pending.shipment.id)
 const shipped = await stored()
 assert.equal(shipped.shipment.pierShipmentId, receipt.id)
 assert.equal(shipped.shipment.dispatches[0].trackingNotice.status, 'suppressed')
 await mismatch(short, shipped)
 await mismatch({ reference: 'Changed after shipment' }, shipped)
 stock.shipments.set(receipt.id, { ...receipt, tracking })
 const tracked = await shop.command('order.reconcile', { orderId })
 assert.deepEqual(tracked.shipment.dispatches, [{ ...shipped.shipment.dispatches[0], tracking }])
 for (const key of ['lines', 'reservation', 'payment', 'currency', 'totalCents']) assert.deepEqual(tracked[key], order[key])
 assert.deepEqual(await run(name, retry), confirmed)
 assert.deepEqual(edge.pierCalls.filter(c => c.type === 'dispatch.create').map(c => c.commandId), ['stall-ship-' + confirmed.parcelId])
 // Asked again under a new key, the order still says that a parcel may have gone.
 for (const [revision, code] of [[order.revision, 'changed'], [tracked.revision, 'shipment']]) assert.deepEqual(read(await invoke(name, write({ orderId, revision }))), [code, true])
 // After the owner's yes a lost answer is unclear, not refused.
 const second = await sale()
 await policy([{ id: 'warehouse', class: 'external', do: 'approval', approver: ['sponsor'], wait: 'PT1H' }])
 const held = await invoke(name, write({ orderId: second.id, revision: second.revision }))
 const path = '/agents/api/approvals/' + held.result._meta['com.runeditrun/error'].approval.id, { approval } = await shop.api(path)
 edge.loseNextPierResponse('dispatch.create')
 assert.equal((await shop.api(path + '/approve', { revision: approval.revision, summary_sha256: approval.summary_sha256 })).approval.state, 'uncertain')
 assert.equal(stock.shipments.size, 2)
 assert.equal(shop.messages.length, 0)
})

function dispatchError(answer, code, disposition = 'review') {
 assert.equal(answer.result.isError, true)
 assert.equal(refusal(answer), code)
 assert.equal(answer.result._meta['com.runeditrun/decision'].disposition, disposition)
 assert.equal(answer.result._meta['com.runeditrun/review'], undefined)
 assert.equal(answer.result.structuredContent, undefined)
}

test('A lost Pier response under review leaves an uncertain dispatch that desk refresh reconciles without resubmission', async t => {
 const { shop, run, invoke, policy, product, sale, edge, stock } = await operationsShop(t)
 await run('catalog.publish', write(await run('catalog.prepare', product)))
 const { id: orderId, revision, reservation } = await sale()
 await policy([{ id: 'warehouse', class: 'external', do: 'review' }])
 edge.loseNextPierResponse('dispatch.create')
 dispatchError(await invoke('shipment.dispatch', write({ orderId, revision })), 'pier_refused')
 const work = () => shop.db.prepare("SELECT status,attempts,provider_id FROM st_pier_work WHERE kind='dispatch.create'").first()
 assert.deepEqual(await work(), { status: 'uncertain', attempts: 1, provider_id: null })
 const current = async () => (await run('order.list', { orderId })).orders[0]
 assert.equal((await current()).shipment, 'pending')
 assert.equal(stock.shipments.size, 1)
 const [receipt] = stock.shipments.values()
 assert.equal(receipt.orderId, reservation.id)
 const [line] = stock.orders.get(reservation.id).lines
 assert.deepEqual([line.reserved, line.dispatched], ['0', '2'])
 const pending = (await shop.api('/api/stall/orders')).orders.find(o => o.id === orderId)
 assert.equal(pending.shipment.reference, receipt.reference)
 assert.deepEqual((await shop.api('/agents/api/reviews')).reviews, [])
 await shop.restart()
 receipt.tracking = [{ trackingCode: 'LATE' }]
 assert.equal((await current()).shipment, 'pending')
 const saved = (await shop.api('/api/stall/state')).orders.find(o => o.id === orderId)
 assert.equal(saved.shipment.id, pending.shipment.id)
 assert.equal(saved.shipment.dispatches.length, 1)
 const [dispatch] = saved.shipment.dispatches
 assert.deepEqual([dispatch.id, dispatch.tracking], [receipt.id, receipt.tracking])
 assert.equal(saved.shipment.pierShipmentId, receipt.id)
 assert.equal(saved.shipment.dispatches[0].trackingNotice.status, 'suppressed')
 assert.deepEqual(await work(), { status: 'response_observed', attempts: 1, provider_id: receipt.id })
 const refreshed = (await shop.api('/api/stall/state')).orders.find(o => o.id === orderId)
 assert.deepEqual(refreshed.shipment, saved.shipment)
 const confirmed = await current()
 assert.deepEqual([confirmed.status, confirmed.revision], ['shipped', saved.revision])
 assert.deepEqual(edge.pierCalls.filter(c => c.type === 'dispatch.create').map(c => c.commandId), ['stall-ship-' + saved.shipment.id])
 assert.deepEqual((await shop.api('/agents/api/reviews')).reviews, [])
 const { rows } = await shop.api('/agents/api/audit')
 const attempt = rows.find(row => row.tool === 'stall.shipment.dispatch')
 assert.deepEqual([attempt.outcome, attempt.code, attempt.review], ['refused', 'pier_refused', null])
 assert.equal(shop.messages.length, 0)
})

test('Human approval still sends one late tracking notice through the local mail capture', async t => {
 const { shop, stock, sale, product, run } = await operationsShop(t)
 await run('catalog.publish', write(await run('catalog.prepare', product)))
 const { id: orderId, revision } = await sale()
 const draft = await shop.command('shipment.prepare', { orderId, revision, reference: 'Desk parcel' })
 const shipped = await shop.command('shipment.approve', { orderId, revision: draft.revision })
 assert.equal(shipped.shipment.dispatches[0].trackingNotice, undefined)
 await shop.restart()
 stock.shipments.get(shipped.shipment.pierShipmentId).tracking = [{ trackingCode: 'DESK-TRACK' }]
 const tracked = await shop.command('order.reconcile', { orderId })
 assert.equal(tracked.shipment.dispatches[0].trackingNotice.status, 'submitted')
 await shop.api('/api/stall/state')
 assert.equal(shop.messages.length, 1)
 assert.match(shop.messages[0].text, /DESK-TRACK/)
})

for (const mode of ['autonomous', 'review']) test(`Delegated dispatch (${mode}) honors elected gates, original stock, cancellations, existing drafts and restrictions during Pier reads`, async t => {
 let intervene
 const { shop, sku, stock, sale, run, invoke, product, policy } = await operationsShop(t, () => intervene?.())
 await run('catalog.publish', write(await run('catalog.prepare', product)))
 const order = await sale(), orderId = order.id
 const dispatch = write({ orderId, revision: order.revision })
 const rule = { id: 'warehouse', class: 'external' }
 await policy([{ ...rule, do: mode }])
 assert.equal(refusal(await invoke('shipment.dispatch', write({ ...dispatch, revision: randomUUID() }))), 'changed')
 const [line] = stock.orders.get(order.reservation.id).lines
 line.reserved = '1'
 assert.equal(refusal(await invoke('shipment.dispatch', write(dispatch))), 'shipment_changed')
 line.reserved = '2'
 intervene = () => policy([{ ...rule, do: 'blocked' }])
 try { assert.equal(refusal(await invoke('shipment.dispatch', write(dispatch))), 'changed') }
 finally { intervene = undefined }
 assert.equal(refusal(await invoke('shipment.dispatch', write(dispatch))), 'policy_blocked')
 await policy([{ ...rule, do: mode }])
 await shop.api('/api/stall/returns/requests', { orderId, kind: 'cancellation' }, { status: 201 })
 assert.equal(refusal(await invoke('shipment.dispatch', write(dispatch))), 'changed')
 const second = await sale()
 const draft = await shop.command('shipment.prepare', { orderId: second.id, revision: second.revision, reference: 'Desk' })
 assert.equal(refusal(await invoke('shipment.dispatch', write({ orderId: draft.id, revision: draft.revision }))), 'shipment')
 const third = await sale()
 const held = write({ orderId: third.id, revision: third.revision })
 await policy([{ ...rule, do: 'approval', approver: ['sponsor'], wait: 'PT1H' }])
 const answer = await invoke('shipment.dispatch', held)
 assert.equal(refusal(answer), 'approval_required')
 const path = '/agents/api/approvals/' + answer.result._meta['com.runeditrun/error'].approval.id
 const { approval } = await shop.api(path)
 assert.equal(stock.shipments.size, 0)
 assert.equal((await shop.api(path + '/approve', { revision: approval.revision, summary_sha256: approval.summary_sha256 })).approval.state, 'executed')
 assert.equal((await run('shipment.dispatch', held)).status, 'shipped')
 assert.equal(stock.shipments.size, 1)
 const first = await run('order.list', { limit: 1 })
 assert.equal((await run('order.list', { after: first.nextCursor })).orders.length, 2)
 await policy([])
 await shop.command('return.policy.save', { windowDays: 30, condition: 'Unused', returnShipping: 'Bring to the shop' })
 const exception = (await shop.api('/api/stall/returns/requests', { orderId: third.id, kind: 'return',
  note: 'Personal review please', lines: [{ sku, quantity: 1, reason: 'changed_mind' }] }, { status: 201 })).case
 const [personal] = (await run('return.list', { caseId: exception.id })).cases
 assert.equal(personal.routine, false)
 assert.deepEqual([personal.lines, personal.hasNote], [[{ sku, quantity: 1, reason: 'changed_mind' }], true])
 const personalArgs = { caseId: personal.caseId, revision: personal.revision, orderRevision: personal.orderRevision }
 assert.equal(refusal(await invoke('return.accept', write(personalArgs))), 'person_required')
 await policy([{ ...rule, do: 'review' }])
 assert.equal(refusal(await invoke('return.accept', write(personalArgs))), 'person_required')
 assert.equal((await run('return.list', { caseId: exception.id })).cases[0].state, 'requested')
 assert.deepEqual((await shop.api('/agents/api/reviews')).reviews, [])
})

test('Withdrawal and Stop during the Pier read prevent both dispatch and review', async t => {
 let intervene
 const { shop, run, invoke, policy, settings, context, sale, product, edge, reconsent } = await operationsShop(t, () => intervene?.())
 await run('catalog.publish', write(await run('catalog.prepare', product)))
 const { id: orderId, revision } = await sale()
 const rules = [{ id: 'warehouse', class: 'external', do: 'review' }]
 for (const withdraw of [
  () => policy(rules, { revoked: { agents: [], consents: [context.consent] } }),
  async () => shop.api('/api/rer/business-settings', { settings: await settings({ detached: true, rev: 2 }) }, { as: '' }),
 ]) {
  await policy(rules)
  const bearer = await reconsent('fulfillment:dispatch')
  intervene = withdraw
  const args = write({ orderId, revision })
  dispatchError(await invoke('shipment.dispatch', args, bearer), 'changed')
  intervene = undefined
  await invoke('shipment.dispatch', args, bearer, 401)
  const saved = (await shop.api('/api/stall/orders')).orders.find(o => o.id === orderId)
  assert.equal(saved.revision, revision)
  assert.equal(saved.shipment, undefined)
  assert.deepEqual((await shop.api('/agents/api/reviews')).reviews, [])
 }
 assert.equal(edge.pierCalls.some(c => c.type === 'dispatch.create'), false)
})

test('Reserved dispatch executes once before retrospective review, with returns still subject to prior approval or autonomous policy', async t => {
 const { shop, sku, stock, edge, sale, run, invoke, product, policy, token } = await operationsShop(t)
 await run('catalog.publish', write(await run('catalog.prepare', product)))
 await shop.command('return.policy.save', { windowDays: 30, condition: 'Unused', returnShipping: 'Bring to the shop' })
 const { id: orderId, revision } = await sale()
 const dispatch = write({ orderId, revision })
 await policy([{ id: 'warehouse', class: 'external', do: 'review' }])
 const shipped = await recoverReview(shop, invoke, 'shipment.dispatch', dispatch, await token('fulfillment:dispatch'))
 assert.deepEqual([shipped.orderId, shipped.status], [orderId, 'shipped'])
 assert.deepEqual(await run('shipment.dispatch', dispatch), shipped)
 assert.equal(refusal(await invoke('shipment.dispatch', { ...dispatch, revision: shipped.revision })), 'idempotency_conflict')
 assert.equal(refusal(await invoke('shipment.dispatch', write(dispatch))), 'changed')
 assert.equal(stock.shipments.size, 1)
 assert.deepEqual(edge.pierCalls.filter(c => c.type === 'dispatch.create').map(c => c.commandId), ['stall-ship-' + shipped.parcelId])
 const [receipt] = stock.shipments.values()
 receipt.tracking = [{ trackingCode: 'LATE' }]
 const saved = (await shop.api('/api/stall/state')).orders.find(o => o.id === orderId)
 assert.equal(saved.shipment.dispatches[0].trackingNotice.status, 'suppressed')
 const view = async caseId => (await run('return.list', { caseId })).cases[0]
 const request = async orderId => {
  const { id: caseId } = (await shop.api('/api/stall/returns/requests', { orderId, kind: 'return',
   lines: [{ sku, quantity: 1, reason: 'wrong_size' }] }, { status: 201 })).case
  const { revision, orderRevision } = await view(caseId)
  return write({ caseId, revision, orderRevision })
 }
 const accept = await request(orderId)
 await policy([{ id: 'hold', class: 'external', do: 'approval', approver: ['sponsor'], wait: 'PT1H' }])
 const held = await invoke('return.accept', accept)
 assert.equal(refusal(held), 'approval_required')
 assert.equal((await view(accept.caseId)).state, 'requested')
 const path = '/agents/api/approvals/' + held.result._meta['com.runeditrun/error'].approval.id
 const { approval } = await shop.api(path)
 assert.equal((await shop.api(path + '/approve', { revision: approval.revision, summary_sha256: approval.summary_sha256 })).approval.state, 'executed')
 assert.equal((await run('return.accept', accept)).state, 'accepted')
 await policy([])
 const second = await sale()
 await run('shipment.dispatch', write({ orderId: second.id, revision: second.revision }))
 const autonomous = await request(second.id)
 const accepted = await run('return.accept', autonomous, await token('returns:accept'))
 assert.deepEqual(accepted, { caseId: autonomous.caseId, state: 'accepted' })
 await shop.restart()
 assert.deepEqual(await run('return.accept', autonomous), accepted)
 assert.equal((await shop.api('/agents/api/reviews')).reviews.length, 1)
 assert.equal(edge.refunds.size, 0)
 assert.equal(shop.messages.length, 0)
})

test('Owner-selected grant terms survive restart and leave old expiry, scope, consent and revocation intact', async t => {
 const { shop, rpc } = await signedShop(t)
 const personal = '/api/stall/agent-token', admin = '/api/stall/v1/admin'
 const days = grant => Math.round((grant.expiresAt - Date.now()) / 86400000)
 const prior = await shop.api(personal, {})
 const chosen = await shop.api(personal, { expiresInDays: 45 })
 assert.deepEqual([days(prior), days(chosen)], [7, 45])
 await shop.api(personal, { expiresInDays: 0 }, { status: 400 })
 const app = { label: 'Shop', origin: 'https://store.example.test', scopes: ['catalog:read'], expiresInDays: 365 }
 const created = await shop.api(admin + '/apps', app)
 assert.equal(days(created), 365)
 const subscription = { appId: created.id, endpoint: 'https://hooks.example.com/stock', kinds: ['stock'] }
 await shop.api(admin + '/subscriptions', subscription, { status: 400 })
 for (let i = 0; i < 11; i++) await shop.api(admin + '/subscriptions', {
  ...subscription, endpoint: subscription.endpoint + i, consent: 'Send minimal Stall event identifiers to this endpoint',
 })
 for (let i = 1; i < 101; i++) await shop.api(admin + '/apps', { ...app, label: 'Shop ' + i })
 await shop.restart()
 const { apps, next } = await shop.api(admin + '/apps')
 assert.equal(apps.length, 100)
 assert.equal((await shop.api(admin + '/apps?before=' + next)).apps[0].id, created.id)
 assert.equal((await shop.api(admin + '/subscriptions')).subscriptions.length, 11)
 assert.deepEqual((await rpc(chosen.token, 'tools/list', {})).result.tools.map(t => t.name), ['stall.catalog.list', 'stall.catalog.read'])
 await shop.api(personal + '/revoke', { grantId: chosen.id })
 await rpc(chosen.token, 'tools/list', {}, 401)
 assert.equal(shop.messages.length, 0)
})

test('Scoped storefront writes keep theme drafts private and retry without publishing twice', async t => {
 const { shop, sku, token, run, invoke, product, policy } = await operationsShop(t)
 await run('catalog.publish', write(await run('catalog.prepare', product)))
 const reader = await token('storefront:read'), editor = await token('storefront:refresh'), curator = await token('collections:publish')
 const handle = 'cups', check = () => run('storefront.inspect', { handle }, reader)
 const { publishedId } = await check()
 const copy = write({ publishedId, heroTitle: 'Tableware', heroText: 'Blue cup collection' })
 const grouping = write({ handle, title: 'Cups', description: 'For coffee', skus: [sku] })
 await policy([{ id: 'public', class: 'external', do: 'review' }])
 assert.equal(refusal(await invoke('storefront.refresh', write(copy), editor)), 'person_required')
 assert.equal(refusal(await invoke('collection.save', write(grouping), curator)), 'person_required')
 assert.deepEqual((await shop.api('/agents/api/reviews')).reviews, [])
 await policy([])
 await invoke('storefront.refresh', copy, curator, 403)
 assert.equal(refusal(await invoke('storefront.refresh', write({ ...copy, logoUrl: '/other.png' }), editor)), 'undeclared_arguments')
 const live = await run('storefront.refresh', copy, editor)
 assert.ok((await (await shop.request('/shop', { as: '' })).text()).includes(copy.heroText))
 await invoke('collection.save', grouping, editor, 403)
 const collection = await run('collection.save', grouping, curator)
 assert.deepEqual((await shop.api('/api/stall/discover?collection=cups', undefined, { as: '' })).order, [sku])
 await shop.restart()
 assert.deepEqual(await run('storefront.refresh', copy, editor), live)
 assert.deepEqual(await run('collection.save', grouping, curator), collection)
 assert.equal((await check()).collection.revision, collection.revision)
 assert.equal((await check()).publishedId, live.publishedId)
 // A collection that came in with a product file carries the long revision of that change. An agent can change it too.
 const filed = await run('collection.save', write({ ...grouping, handle: 'filed' }), curator), revision = '4e'.repeat(32)
 await shop.db.prepare('UPDATE st_collections SET revision=? WHERE id=? AND revision=?').bind(revision, filed.handle, filed.revision).run()
 assert.equal((await run('storefront.inspect', { handle: 'filed' }, reader)).collection.revision, revision)
 await run('collection.save', write({ ...grouping, handle: 'filed', title: 'Cups to go', revision }), curator)
 const { published } = await shop.api('/api/stall/theme/editor')
 await shop.command('theme.save', { ...live, draftId: null, theme: { ...published.theme, heroTitle: 'Private' } })
 assert.equal((await check()).hasDraft, true)
 assert.equal(refusal(await invoke('storefront.refresh', write({ ...copy, ...live }), editor)), 'changed')
 assert.equal((await shop.api('/api/stall/theme/editor')).draft.theme.heroTitle, 'Private')
 await run('catalog.prepare', write({ ...product, sku: 'PRIVATE' }))
 const mixed = write({ ...grouping, handle: 'mixed', skus: [sku, 'PRIVATE'] })
 assert.equal(refusal(await invoke('collection.save', mixed, curator)), 'not_ready')
 const desk = await shop.command('collection.save', { ...mixed, kind: 'manual' })
 assert.equal((await run('storefront.inspect', { handle: 'mixed' }, reader)).collection, undefined)
 assert.equal(refusal(await invoke('collection.save', write({ ...grouping, handle: 'mixed', revision: desk.revision }), curator)), 'not_ready')
 const hidden = await shop.command('collection.save', { ...grouping, kind: 'manual', revision: collection.revision, published: false })
 assert.equal((await check()).collection, undefined)
 assert.equal(refusal(await invoke('collection.save', write({ ...grouping, revision: hidden.revision }), curator)), 'not_ready')
})

test('A refused call names every wrong argument, and an unknown one stops a write but not a read', async t => {
 const { shop, sku, secret, edge, product, run, invoke, token } = await operationsShop(t)
 const problem = answer => answer.result._meta['com.runeditrun/error']
 const { idempotency_key, ...terms } = product
 const mistaken = await invoke('catalog.prepare', { ...terms, price: 2450, idempotency_key })
 assert.equal(refusal(mistaken), 'undeclared_arguments')
 assert.deepEqual(problem(mistaken).arguments, ['price'])
 assert.deepEqual(problem(mistaken).accepts, ['sku', 'revision', 'name', 'description', 'unitCents', 'idempotency_key'])
 assert.deepEqual((await shop.api('/api/stall/state')).products, [])
 await run('catalog.publish', write(await run('catalog.prepare', product)))
 const { orderId, session } = await purchase(shop, edge, { skus: [sku], quantities: [2] })
 await deliverWebhook(shop, secret, edge.pay(session.id))
 const support = await token('orders:find refunds:prepare')
 const customerEmail = 'customer@example.test'
 const { structuredContent } = (await invoke('order.find', { customerEmail, orderNumber: 'x' }, support)).result
 assert.deepEqual(structuredContent.orders.map(order => order.orderId), [orderId])
 assert.match(structuredContent._notice, /does not take orderNumber.*customerEmail, reference/s)
 const { revision } = await run('shipment.dispatch', write({ orderId, revision: structuredContent.orders[0].revision }))
 const refund = write({ orderId, revision, reason: 'Chipped', lines: [{ sku, quantity: '1' }] })
 const nested = await invoke('refund.prepare', refund, support)
 assert.equal(refusal(nested), 'invalid_arguments')
 assert.deepEqual(problem(nested).problems.map(p => [p.field, p.reason]), [['lines[0].quantity', 'invalid']])
 assert.match(nested.result.content[0].text, /lines\[0\]\.quantity must be/)
 assert.equal((await run('refund.prepare', { ...refund, lines: [{ sku, quantity: 1 }] }, support)).status, 'draft')
})

test('A new shop reaches its first test sale, one refunded item, readable totals and exact bookkeeping through the agent door', async t => {
 const { shop, stock, edge, sku, context, secret, token, run, invoke, product, policy } = await operationsShop(t)
 const reader = await token('storefront:read'), shipper = await token('shipping:publish')
 const support = await token('orders:read refunds:prepare')
 const selling = async () => (await run('storefront.inspect', {}, reader)).selling
 const start = await selling()
 // Partner links need the shop's address, and the books its day boundary.
 const facts = async () => { const { shopUrl, timeZone } = await run('storefront.inspect', {}, reader); return { shopUrl, timeZone } }
 const shopUrl = shop.origin + '/shop'
 assert.deepEqual(await facts(), { shopUrl, timeZone: 'America/Chicago' })
 await shop.db.prepare("INSERT INTO st_preferences(id,time_zone) VALUES(1,'America/Los_Angeles') ON CONFLICT(id) DO UPDATE SET time_zone=excluded.time_zone").run()
 assert.deepEqual(await facts(), { shopUrl, timeZone: 'America/Los_Angeles' })
 assert.deepEqual(start,{ pierConnected: true, cardPayments: 'test', bankTransfer: false, shippingCents: 0, shippingRevision: 'unsaved' })
 const charge = write({ revision: start.shippingRevision, shippingCents: 600 })
 await invoke('shipping.set', charge, reader, 403)
 await policy([{ id: 'public', class: 'external', do: 'review' }])
 assert.equal(refusal(await invoke('shipping.set', write(charge), shipper)), 'person_required')
 await policy([])
 const saved = await run('shipping.set', charge, shipper)
 assert.deepEqual(await run('shipping.set', charge, shipper), saved)
 assert.equal(refusal(await invoke('shipping.set', write({ ...charge, shippingCents: 900 }), shipper)), 'changed')
 assert.deepEqual(await selling(), { ...start, shippingCents: 600, shippingRevision: saved.revision })
 const audit = await shop.db.prepare("SELECT actor FROM st_audit WHERE subject='general'").all()
 assert.deepEqual(audit.results, [{ actor: 'agent:' + context.agentId }])

 await run('catalog.publish', write(await run('catalog.prepare', product)))
 edge.testNextCheckout()
 const { orderId, session } = await purchase(shop, edge, { skus: [sku], quantities: [2] })
 assert.equal(session.amount_total, 5500)
 await deliverWebhook(shop, secret, edge.pay(session.id))
 const [{ revision }] = (await run('order.list', { orderId })).orders
 await run('shipment.dispatch', write({ orderId, revision }))
 const read = () => run('order.read', { orderId }, support)
 const shipped = await read()
 assert.equal(shipped.test, true)
 const item = write({ orderId, revision: shipped.revision, lines: [{ sku, quantity: 1 }], reason: 'Arrived chipped' })
 assert.equal(refusal(await invoke('refund.prepare', write({ ...item, amountCents: 1 }), support)), 'invalid_arguments')
 assert.equal(refusal(await invoke('refund.prepare', write({ ...item, lines: [{ sku, quantity: 3 }] }), support)), 'refund_limit')
 const draft = await run('refund.prepare', item, support)
 assert.deepEqual([draft.amountCents, draft.status, edge.refunds.size], [2450, 'draft', 0])
 await shop.command('refund.approve', { orderId, revision: draft.revision, refundId: draft.refundId })
 const final = await read()
 assert.equal(final.netRecordedCents, 3050)
 assert.deepEqual(final.lines, [{ sku, quantity: 2, unitCents: 2450, refundedQuantity: 1 }])

 // A profile with its own zones stays with staff.
 const { profiles: [general] } = (await shop.api('/api/stall/state')).shipping
 await shop.command('shipping.profile.save', { ...general, value: { ...general.value, zones: [{ name: 'Texas', zipPrefixes: ['78'] }] } })
 const custom = await selling()
 assert.equal(custom.shippingCents, null)
 assert.equal(refusal(await invoke('shipping.set', write({ revision: custom.shippingRevision, shippingCents: 0 }), shipper)), 'shipping_profile')

 const sales = await token('sales:read')
 const totals = (await invoke('sales.reconcile', {}, sales)).result.structuredContent
 assert.deepEqual(totals.currencies, [])
 assert.deepEqual(totals.testCurrencies, [{ currency: 'USD', paidOrders: 1, grossSalesCents: 4900, grossRecordedCents: 5500,
  successfulRefundsCents: 2450, pendingRefundsCents: 0, netRecordedCents: 3050, paidElsewhereOrders: 0, paidElsewhereNetCents: 0, storeCreditOrders: 0, storeCreditNetCents: 0, stripeNetCents: 3050, refundsToRecordCents: 0, dispatchedUnits: 2, outstandingReservedUnits: 0,
  discountsCents: 0, shippingCollectedCents: 600, shippingCostCents: 0, dispatchedOrdersWithoutShippingCost: 1,
  paymentFeesCents: 0, cardOrdersWithoutFee: 1, taxCents: 0, ordersWithoutTaxRecord: 1,
  products: [{ sku, name: 'Blue cup', unitsSold: 2, unitsRefunded: 1, netSalesCents: 2450 }] }])
 assert.equal(stock.shipments.size, 1)
 await reachesBookkeeping(t)
 // The same sales reach a partner programme by checkout code, and a card payout is explained line by line.
 await checkCodeSales(await operationsShop(t))
 await checkPayouts(await operationsShop(t))
 await checkSettlement(t)
})

// Sales, refunds and postage reach bookkeeping with exact tax, one page at a time.
async function reachesBookkeeping(t) {
 const { shop, stock, edge, sku, secret, context, invoke, run, token, product, sale, sales, policy } = await operationsShop(t)
 await run('catalog.publish', write(await run('catalog.prepare', product)))
 const bearer = await token('sales:export')
 const read = async (from, to = from, extra = {}) => run('sales.export', { ...(from ? { from, to } : {}), ...extra }, bearer)
 const stored = async id => JSON.parse((await shop.db.prepare('SELECT value_json FROM st_orders WHERE id=?').bind(id).first()).value_json)
 const amend = async (id, change) => {
  const order = await stored(id)
  await shop.db.prepare('UPDATE st_orders SET value_json=? WHERE id=?').bind(JSON.stringify({ ...order, ...change(order) }), id).run()
 }
 // A record as a taxed or discounted checkout would have left it. Paid snapshots cannot be changed later.
 const place = async (from, change, id = randomUUID()) => {
  const order = await stored(from), key = id.replaceAll('-', ''), revision = randomUUID()
  const copy = { ...order, id, revision, checkoutKey: key, checkout: undefined, refunds: [], payment: { ...order.payment, sessionId: 'cs_live_' + key, intentId: 'pi_' + key } }
  await shop.db.prepare('INSERT INTO st_orders VALUES(?,?,?)').bind(id, JSON.stringify({ ...copy, ...change(copy) }), revision).run()
  return id
 }
 const buy = async quantity => {
  const { orderId, session } = await purchase(shop, edge, { skus: [sku], quantities: [quantity] })
  await deliverWebhook(shop, secret, edge.pay(session.id))
  return orderId
 }
 const refund = async (id, input) => {
  const { revision } = (await shop.api('/api/stall/orders')).orders.find(order => order.id === id)
  return (await shop.command('refund.prepare', { orderId: id, revision, reason: 'Pat Jones was unhappy', ...input })).refunds.at(-1)
 }
 const paidOn = paidAt => order => ({ payment: { ...order.payment, paidAt } })
 const level = (level, name, ratePercent, amountCents, taxableCents) => ({ level, name, country: 'US', state: 'TX', ratePercent, amountCents, taxableCents })
 const shipped = { status: 'shipped', shipment: { id: randomUUID(), reference: 'Sent', status: 'shipped', preparedBy: 'staff', dispatches: [] } }

 // Three units less 1000, postage 600, and tax of 6.25% and 2% added on top. Paid on 2 March in Chicago.
 const plain = await buy(2), late = '2026-04-10T15:00:00.000Z'
 const taxed = await place(plain, order => ({ ...paidOn('2026-03-03T02:00:00.000Z')(order), ...shipped, shippingCents: 600, totalCents: 7524,
  lines: order.lines.map(line => ({ ...line, quantity: 3 })),
  promotion: { id: 'offer', revision: 'one', kind: 'discounts', originalShippingCents: 600, discountCents: 1000, lineDiscounts: [{ sku, discountCents: 1000 }] },
  tax: { transactionId: 'tax_1', taxCents: 574, shippingTaxCents: 50, totalCents: 7524,
   lines: [{ reference: 'line-0', providerLineId: 'tax_li_1', amount: 6350, quantity: 3, taxCents: 524, taxableCents: 6350, exemptCents: 0, taxCode: 'txcd_99999999',
    jurisdictions: [level('state', 'Texas', '6.25', 397, 6350), level('city', 'Austin', '2.0', 127, 6350)] }],
   shippingJurisdictions: [level('state', 'Texas', '6.25', 38, 600), level('city', 'Austin', '2.0', 12, 600)] } }))
 const settle = (status = 'succeeded') => amend(taxed, order => ({
  refunds: order.refunds.map((entry, index) => entry.status === 'draft' ? { ...entry, status, startedAt: late, stripeId: 're_' + index } : entry) }))
 const returned = await refund(taxed, { kind: 'lines', lines: [{ sku, quantity: 1 }] })
 assert.deepEqual((await read('2026-04-10')).refunds, [], 'a draft is no refund')
 await settle()
 const postage = await refund(taxed, { kind: 'shipping', amountCents: 300 })
 await settle()
 const goodwill = await refund(taxed, { kind: 'goodwill', amountCents: 500, taxUnchanged: true })
 await settle()
 const waiting = await refund(taxed, { kind: 'lines', lines: [{ sku, quantity: 1 }] })
 await settle('pending')

 // A price with the tax inside, in another currency, on the day of the refunds.
 const foreign = await place(plain, order => ({ ...paidOn(late)(order), currency: 'aud', totalCents: 1100,
  lines: order.lines.map(line => ({ ...line, quantity: 1, unitCents: 1100 })),
  tax: { taxCents: 100, shippingTaxCents: 0, totalCents: 1100, shippingJurisdictions: [], lines: [{ reference: 'line-0', taxCents: 100, taxableCents: 1000,
   jurisdictions: [{ level: 'country', name: 'Australia', country: 'AU', ratePercent: '10', amountCents: 100, taxableCents: 1000 }] }] } }))

 const march = await read('2026-03-02'), service = (await stored(taxed)).shipping.service.name
 const number = taxed.slice(0, 18), intent = async id => (await stored(id)).payment.intentId
 assert.deepEqual(march, { format: 'rer-sales/1', unit: 'minor', seller: 'stall', period: { from: '2026-03-02', to: '2026-03-02', timeZone: 'America/Chicago' },
  sales: [{ id: taxed, number, date: '2026-03-02', currency: 'USD', payment: { provider: 'stripe', reference: await intent(taxed) },
   lines: [{ kind: 'goods', description: 'Blue cup', quantity: 3, gross: 6874, tax: 524, taxRate: '8.25' },
    { kind: 'shipping', description: service, quantity: 1, gross: 650, tax: 50, taxRate: '8.25' }], total: 7524 }],
  refunds: [], leftOut: [], next: null })
 const april = await read('2026-04-10')
 const back = (entry, index, reason, line) => ({ id: entry.id, number: 'R-' + entry.id.slice(0, 18), saleId: taxed, saleNumber: number, date: '2026-04-10',
  currency: 'USD', payment: { provider: 'stripe', reference: 're_' + index }, reason, lines: [line], total: entry.amountCents })
 assert.deepEqual(new Set(april.refunds), new Set([
  back(returned, 0, 'items', { kind: 'goods', description: 'Blue cup', quantity: 1, gross: 2292, tax: 175, taxRate: '8.25' }),
  back(postage, 1, 'shipping', { kind: 'shipping', description: service, quantity: 1, gross: 325, tax: 25, taxRate: '8.25' }),
  back(goodwill, 2, 'goodwill', { kind: 'other', description: 'Goodwill', quantity: 1, gross: 500, tax: 0, taxRate: null }),
 ]))
 assert.deepEqual(april.sales, [{ id: foreign, number: foreign.slice(0, 18), date: '2026-04-10', currency: 'AUD',
  payment: { provider: 'stripe', reference: await intent(foreign) },
  lines: [{ kind: 'goods', description: 'Blue cup', quantity: 1, gross: 1100, tax: 100, taxRate: '10' }], total: 1100 }])
 assert.deepEqual(april.leftOut.map(entry => [entry.kind, entry.id]), [['refund', waiting.id]])
 assert.match(april.leftOut[0].reason, /still pending/)
 t.diagnostic(JSON.stringify({ ...march, period: { ...march.period, to: '2026-04-10' }, refunds: april.refunds.filter(entry => entry.id === returned.id) }))

 // A refund approved here carries Stripe's reference. The default period is the last 30 days.
 await run('shipment.dispatch', write({ orderId: plain, revision: (await stored(plain)).revision }))
 const draft = await refund(plain, { kind: 'lines', lines: [{ sku, quantity: 1 }] })
 await shop.command('refund.approve', { orderId: plain, revision: (await stored(plain)).revision, refundId: draft.id })
 const lost = await refund(plain, { kind: 'goodwill', cause: 'lost_parcel', amountCents: 450 })
 await shop.command('refund.approve', { orderId: plain, revision: (await stored(plain)).revision, refundId: lost.id })
 const [stripeRefund, lostRefund] = edge.refunds.values()
 edge.testNextCheckout()
 const trial = await buy(1), credit = await buy(1), moved = await buy(1), broken = await buy(1)
 await amend(credit, order => ({ payment: { source: 'store_credit', paidAt: order.payment.paidAt, remainingCreditCents: 0 } }))
 await amend(moved, () => ({ movedFrom: { system: 'Other', discountCents: 0, taxCents: 0 } }))
 await amend(broken, order => ({ totalCents: order.totalCents + 1 }))
 const recent = await read()
 assert.deepEqual(recent.sales.map(entry => [entry.id, entry.total, entry.lines[0].tax]), [[plain, 4900, null]])
 assert.deepEqual(new Set(recent.refunds.map(entry => [entry.saleId, entry.reason, entry.lines[0].description, entry.total, entry.lines[0].tax, entry.payment.reference])),
  new Set([[plain, 'items', 'Blue cup', 2450, null, stripeRefund.id], [plain, 'goodwill', 'Lost parcel', 450, null, lostRefund.id]]))
 const why = Object.fromEntries(recent.leftOut.map(entry => [entry.id, entry.reason]))
 assert.deepEqual(Object.keys(why).sort(), [trial, credit, moved, broken].sort())
 assert.match(why[trial], /Test payment/); assert.match(why[credit], /store credit/)
 assert.match(why[moved], /another shop/); assert.match(why[broken], /do not add up/)

 // Money staff received has its own day. Whatever they typed stays in the shop.
 await sale()
 const [cash] = (await read('2025-01-01')).sales
 assert.deepEqual([cash.total, cash.date, cash.payment], [4900, '2025-01-01', { provider: 'other', reference: null }])
 assert.doesNotMatch(JSON.stringify([march, april, recent, cash]), /Pat|Jones|@|Test (Customer|Buyer)|Lane/)

 // A cancellation returns every line of its sale. Paid history from another system is named, never counted.
 const canceled = await place(taxed, order => ({ ...paidOn('2026-06-01T15:00:00.000Z')(order), refunds: [{ id: randomUUID(), kind: 'cancellation',
  lines: [{ sku, quantity: 3 }], amountCents: 7524, reason: 'Pat Jones', status: 'succeeded', preparedBy: 'staff', startedAt: '2026-06-02T15:00:00.000Z' }] }))
 for (const [id, paid] of [['history-1', true], ['history-unpaid', false]])
  await shop.db.prepare("INSERT INTO st_customer_order_history VALUES(?,?,NULL,'one',?)").bind(id, id, JSON.stringify({ createdAt: '2026-06-02T15:00:00.000Z', paid })).run()
 const june = await read('2026-06-01', '2026-06-02')
 assert.deepEqual([june.refunds[0].saleId, june.refunds[0].reason, june.refunds[0].total], [canceled, 'cancellation', 7524])
 assert.deepEqual(june.refunds[0].lines, june.sales[0].lines)
 assert.deepEqual(june.leftOut.map(entry => entry.id), ['history-1'])

 // An address change refunded in one payment still returns all the original lines and tax.
 const whole = await place(taxed, order => ({ ...paidOn('2026-06-03T15:00:00.000Z')(order),
  status: 'paid', shipment: undefined, reservation: undefined, tax: { ...order.tax, transactionId: undefined },
  refunds: [{ id: randomUUID(), kind: 'address_change', lines: [], amountCents: 7524, status: 'succeeded', startedAt: '2026-06-03T16:00:00.000Z', stripeId: 're_whole' }] }))
 const single = (await read('2026-06-03')).refunds.find(row => row.saleId === whole)
 assert.deepEqual([single.payment.reference, single.lines], ['re_whole', march.sales[0].lines])

 // Thirty sales on one day fill two pages, the same way each time.
 const ids = Array.from({ length: 30 }, () => randomUUID())
 for (const id of ids) await place(plain, paidOn('2026-05-05T15:00:00.000Z'), id)
 ids.sort()
 const first = await read('2026-05-05'), second = await read('2026-05-05', '2026-05-05', { cursor: first.next })
 assert.deepEqual([first.sales.length, second.sales.length, second.next], [25, 5, null])
 assert.deepEqual([...first.sales, ...second.sales].map(entry => entry.id), ids)
 assert.equal(new Set([...first.sales, ...second.sales].map(entry => entry.number)).size, 30)
 await shop.restart()
 assert.deepEqual(await read('2026-05-05'), first)
 assert.deepEqual(await read('2026-05-05', '2026-05-05', { cursor: first.next }), second)
 for (const args of [{ from: '2026-05-05' }, { to: '2026-05-05', cursor: first.next }, { from: '2026-05-06', to: '2026-05-05' }, { cursor: 'next' }])
  assert.equal(refusal(await invoke('sales.export', args, bearer)), 'invalid_arguments')

 const before = [edge.calls.length, stock.shipments.size, shop.messages.length]
 assert.equal((await invoke('sales.export', {}, sales, 403)).error.data.code, 'insufficient_scope')
 await shop.api('/agents/api/pause', { paused: true })
 assert.equal(refusal(await invoke('sales.export', {}, bearer)), 'agents_paused')
 await shop.api('/agents/api/pause', { paused: false })
 await policy([{ id: 'hold', class: 'standard', do: 'blocked' }])
 assert.equal(refusal(await invoke('sales.export', {}, bearer)), 'policy_blocked')
 await policy([], { revoked: { agents: [], consents: [context.consent] } })
 await invoke('sales.export', {}, bearer, 401)
 assert.deepEqual([edge.calls.length, stock.shipments.size, shop.messages.length], before)
}

for (const mode of ['autonomous', 'review']) test(`A policy change at the Pier boundary stops a new attempt and preserves the original parcel after a lost reply (${mode})`, async t => {
 let intervene
 const { shop, stock, sale, run, invoke, product, policy } = await operationsShop(t, () => intervene?.())
 await run('catalog.publish', write(await run('catalog.prepare', product)))
 const { id: orderId, revision } = await sale()
 const block = () => policy([{ id: 'halt', class: 'external', do: 'blocked' }])
 const allow = () => policy([{ id: 'warehouse', class: 'external', do: mode }])
 await allow()
 let reads = 0
 intervene = () => ++reads === 2 && block()
 const name = 'shipment.dispatch'
 dispatchError(await invoke(name, write({ orderId, revision })), 'changed', mode)
 assert.equal(stock.shipments.size, 0)
 const current = async () => (await run('order.list', { orderId })).orders[0]
 const pending = await current()
 assert.equal(pending.shipment, 'pending')
 assert.equal((await shop.db.prepare("SELECT attempts FROM st_pier_work WHERE kind='dispatch.create'").first()).attempts, 0)
 const retry = write({ orderId, revision: pending.revision })
 assert.equal(refusal(await invoke(name, retry)), 'policy_blocked')
 await allow()
 intervene = () => stock.shipments.size && block()
 dispatchError(await invoke(name, write(retry)), 'changed', mode)
 assert.equal(stock.shipments.size, 1)
 intervene = undefined
 await shop.restart()
 await allow()
 // Pier already returned an ID before the local confirmation was interrupted.
 const [receipt] = stock.shipments.values()
 stock.shipments.set(receipt.id, { ...receipt, id: 'replacement', tracking: [{ trackingCode: 'WRONG' }] })
 dispatchError(await invoke(name, write(retry)), 'pier_response', mode)
 stock.shipments.delete(receipt.id)
 dispatchError(await invoke(name, write(retry)), 'pier_response', mode)
 assert.deepEqual(await current(), pending)
 assert.deepEqual((await shop.api('/agents/api/reviews')).reviews, [])
 assert.equal(shop.messages.length, 0)
 stock.shipments.set(receipt.id, receipt)
 const recover = write(retry)
 const result = await run(name, recover)
 assert.deepEqual(await run(name, recover), result)
 assert.equal((await shop.api('/agents/api/reviews')).reviews.length, mode === 'review' ? 1 : 0)
 assert.equal((await current()).status, 'shipped')
 assert.equal(stock.shipments.size, 1)
 assert.equal((await shop.db.prepare("SELECT attempts FROM st_pier_work WHERE kind='dispatch.create'").first()).attempts, 1)
})
