import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import surface from '../agent-surface.json' with { type: 'json' }
import { accessToken, autonomousPolicy, policyEnvelope, signJws } from '../src/modules/agent-door/conformance/crypto.mjs'
import { installation } from './api/harness.mjs'
import { deliverWebhook, publish, purchase, stripeEdge } from './api/network.mjs'
import { volumeStock } from './api/volume-stock.mjs'
import { exerciseContinuation } from './refresh-continuation.mjs'

async function signedShop(t, onStock) {
 const sku = 'MUG-BLUE', stock = volumeStock([sku]), secret = randomUUID()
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
 const shop = await installation({ built: true, outboundService, bindings: {
  PIER_ORIGIN: 'https://stock.example.test', PIER_SESSION: 'test-stock-network-edge', PIER_CUSTOMER_ID: 'shop',
  STRIPE_SECRET_KEY: 'test-network-edge', STRIPE_WEBHOOK_SECRET: secret,
  RER_OWNER_CLAIM_ISSUER: issuer, RER_OWNER_CLAIM_INSTALLATION_ID: installationId,
  RER_OWNER_CLAIM_PUBLIC_KEYS: JSON.stringify(keys),
  RER_BUSINESS_TRUST: JSON.stringify({ v: 1, issuer, audience: 'self-host', subject: installationId, email: person.email, keys }),
 } })
 t.after(() => shop.close())
 const iat = Math.floor(Date.now() / 1000)
 const settings = (extra = {}) => signJws(privateKey, kid, 'rer-business-settings+jwt', {
  v: 1, iss: issuer, aud: 'self-host', sub: installationId, business, email: person.email, owner_id: person.sub,
  jti: randomUUID(), iat, exp: iat + 300, rev: 1, values: {}, logo: null, team: null, ...extra,
 })
 await shop.api('/api/rer/business-settings', { settings: await settings() }, { as: '' })
 const context = { signer: { privateKey, kid, issuer, installationId }, business, origin: shop.origin, person,
  surface, seq: 0, revision: 0, agentId: randomUUID(), consent: randomUUID() }
 const { policy } = await policyEnvelope(context, autonomousPolicy())
 await shop.api('/api/rer/agent-policy', { policy }, { as: '' })
 const catalog = await accessToken(context, { scope: 'catalog:read' })
 const sales = await accessToken(context, { scope: 'sales:read' })
 const rpc = (token, method, params, status = 200) => shop.api('/mcp', { jsonrpc: '2.0', id: 1, method, params }, {
  as: '', status, headers: { accept: 'application/json, text/event-stream', authorization: 'Bearer ' + token },
 })
 return { shop, stock, edge, sku, secret, context, keys, settings, catalog, sales, rpc, requests: () => requests }
}

test('Built Stall reconciles recorded sales only for sales:read, across retries and restart', async t => {
 const { shop, stock, edge, sku, secret, context, settings, catalog, sales, rpc, requests } = await signedShop(t)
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
 assert.deepEqual((await list(all)).map(t => t.name), surface.tools.map(t => t.name))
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
  successfulRefundsCents: 0, pendingRefundsCents: 0, netRecordedCents: 4900, dispatchedUnits: 0, outstandingReservedUnits: 2 }
 await check(sale)
 let order = (await shop.api('/api/stall/state')).orders.find(row => row.id === orderId)
 for (const reference of ['First', 'Second']) {
  order = await shop.command('shipment.prepare', { orderId, revision: order.revision, reference, lines: [{ sku, quantity: 1 }] })
  order = await shop.command('shipment.approve', { orderId, revision: order.revision })
  if (reference === 'First') await check({ ...sale, dispatchedUnits: 1, outstandingReservedUnits: 1 })
 }
 const shipped = { ...sale, dispatchedUnits: 2, outstandingReservedUnits: 0 }
 const lookup = async (args = { orderId }) => (await rpc(reader, 'tools/call', { name: read, arguments: args })).result
 const propose = async args => (await rpc(writer, 'tools/call', { name: prepare, arguments: args })).result
 const error = result => result._meta['com.runeditrun/error']?.code
 const snapshot = { orderId, revision: order.revision, currency: 'USD', status: 'shipped',
  totalCents: 4900, netRecordedCents: 4900, pendingRefundsCents: 0, refunds: [] }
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
  refunds: [{ ...draft, status: 'succeeded' }] })
 assert.equal(error(await propose(fresh({ revision: order.revision, amountCents: 4401 }))), 'refund_limit')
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

async function publishingShop(t, onStock) {
 const fixture = await signedShop(t, onStock)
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
 let revision = 1
 const policy = async (rules, options = {}) => {
  const document = autonomousPolicy()
  document.rules.push(...rules)
  if (rules.some(rule => rule.do === 'review')) document.reviewers = ['sponsor']
  const signed = await policyEnvelope(context, document, { revision: ++revision, seq: revision, ...options })
  await shop.api('/api/rer/agent-policy', { policy: signed.policy }, { as: '' })
 }
 const hold = async (request, bearer) => {
  const answer = await call(request, bearer)
  assert.equal(refusal(answer), 'approval_required')
  const path = '/agents/api/approvals/' + answer.result._meta['com.runeditrun/error'].approval.id
  const { approval } = await shop.api(path)
  return async () => (await shop.api(path + '/approve', { revision: approval.revision, summary_sha256: approval.summary_sha256 })).approval
 }
 return { hold, ...fixture, token, name, call, inspect, prepare, args, storefront, policy }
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
 assert.equal(refusal(await call({ ...args(before.revision), unitCents: 1 })), 'invalid_arguments')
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
 const { shop, context, settings, call, args, prepare, policy, hold, storefront } = await publishingShop(t)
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
 await policy([])
 await shop.api('/api/rer/business-settings', { settings: await settings({ detached: true, rev: 2 }) }, { as: '' })
 await call(args(next.revision), undefined, 401)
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

test('Delegated copy refresh uses only published terms and recovers both lost replies across restarts', async t => {
 const { shop, context, token, scope, writer, live, sku, copy, refresh, inspect, publishCopy, call, args, rpc, storefront, stock, requests } = await copyShop(t)
 assert.deepEqual((await rpc(writer, 'tools/list', {})).result.tools.map(tool => tool.name),
  ['stall.catalog.inspect', 'stall.catalog.publish', 'stall.catalog.refresh'])
 const input = copy((await inspect()).revision)
 for (const bearer of [token, await accessToken(context, { scope: 'catalog:refresh' })])
  assert.equal((await refresh(input, bearer, 403)).error.data.code, 'insufficient_scope')
 for (const extra of [{ unitCents: 1 }, { name: 'Other' }, { details: {} }, { active: true }, { publishAt: null }])
  assert.equal(refusal(await refresh({ ...copy(), ...extra })), 'invalid_arguments')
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
 const { context, settings, shop, inspect, policy, refresh, copy, publishCopy, args, storefront } =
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
 await shop.api('/api/rer/business-settings', { settings: await settings({ detached: true, rev: 2 }) }, { as: '' })
 await publishCopy(args(draft.revision), 401)
 assert.equal((await storefront())[0].description, 'Glazed stoneware')
})

test('Delegated copy checks authority and exact terms through the stock read', async t => {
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
 await attempt(() => shop.db.prepare("UPDATE st_products SET value_json=json_set(value_json,'$.draft.details.tags[0]','Other') WHERE id=?").bind(sku).run(), writer)
 assert.equal((await inspect()).ready, false)
 assert.equal((await storefront())[0].description, 'Glazed stoneware')
 const { audit } = await shop.api('/api/stall/state')
 assert.equal(audit.filter(row => row.action === 'product.published').length, 1)
})

test('Delegated copy cannot publish after a sponsor change during the stock read', async t => {
 let intervene
 const { shop, refresh, copy, publishCopy, args, storefront } = await copyShop(t, () => intervene?.())
 const draft = (await refresh(copy())).result.structuredContent
 intervene = () => shop.db.prepare("UPDATE oa_operators SET version=version+1 WHERE role='owner'").run()
 try { assert.equal(refusal(await publishCopy(args(draft.revision))), 'changed') }
 finally { intervene = undefined }
 assert.equal((await storefront())[0].description, 'Glazed stoneware')
})

test('Reviewed refresh across 300s expiry requires evidence connecting both consents', async t => {
 const { shop, context, keys, sku, scope, stock, settings, rpc, policy, copy, refresh, args, call, storefront, requests, live } = await copyShop(t)
 stock.setAvailable(sku, '3')
 const personal = await shop.api('/api/stall/agent-token', {})
 await shop.command('product.prepare', { sku: 'OTHER', name: 'Private', description: 'Pending', unitCents: 400, active: true },
  { as: '', headers: { authorization: 'Bearer ' + personal.token } })
 const before = await storefront()
 const products = async () => (await shop.db.prepare('SELECT * FROM st_products ORDER BY id').all()).results
 const original = await products()
 await policy([{ id: 'review', class: 'standard', do: 'review' }])
 // Age only the fixture's issuance. The Worker checks the same signed bearer on both sides of exp.
 const exp = Math.floor(Date.now() / 1000) + 6
 const first = await accessToken(context, { scope, iat: exp - 300, exp })
 const inspectedLive = (await rpc(first, 'tools/call', { name: 'stall.catalog.inspect', arguments: { sku } })).result.structuredContent
 assert.equal(inspectedLive.revision, live.revision)
 const input = copy(inspectedLive.revision)
 const draft = (await refresh(input, first)).result.structuredContent
 const publish = args(draft.revision)
 assert.equal(refusal(await call(publish, first)), 'not_ready')
 const pending = await products()
 const sponsor = await shop.db.prepare("SELECT id,version FROM oa_operators WHERE role='owner' AND status='active'").first()
 assert.deepEqual(pending.find(p => p.id === 'OTHER'), original.find(p => p.id === 'OTHER'))
 const { approval, ...terms } = live.value
 assert.deepEqual(JSON.parse(pending.find(p => p.id === sku).value_json),
  { ...live.value, draft: { ...terms, description: input.description } })
 const { reviews } = await shop.api('/agents/api/reviews')
 const review = reviews.find(r => r.decision_id === draft.revision && r.tool === 'stall.catalog.refresh')
 assert.equal(review.state, 'open')
 const path = '/agents/api/reviews/' + review.id + '/reviewed'
 await shop.api(path, {}, { as: '', headers: { authorization: 'Bearer ' + first }, status: 403 })
 await new Promise(resolve => setTimeout(resolve, exp * 1000 - Date.now() + 100))
 await call(publish, first, 401)
 const { review: marked } = await shop.api(path, {})
 assert.equal(marked.state, 'reviewed')
 const consent = randomUUID()
 const second = await accessToken(context, { scope, consent })
 const inspected = (await rpc(second, 'tools/call', { name: 'stall.catalog.inspect', arguments: { sku } })).result.structuredContent
 assert.deepEqual(inspected, { ...draft, status: 'published', publishedRevision: approval.revision, ready: false,
  draft: { ...terms, description: input.description } })
 const count = requests()
 assert.equal(refusal(await refresh(copy(draft.revision), second)), 'not_ready')
 const request = args(draft.revision)
 await call(request, second) // Lose the reply, retain the store.
 await shop.restart()
 assert.equal(refusal(await call(request, second)), 'not_ready')
 await exerciseContinuation({ shop, context, keys, second, sponsor, product: pending.find(p => p.id === sku), review: marked, input, request: args(draft.revision) })
 assert.equal(refusal(await call({ ...args(draft.revision), originalConsent: context.consent }, second)), 'invalid_arguments')
 assert.equal(requests(), count)
 await policy([{ id: 'block', class: 'external', do: 'blocked' }])
 assert.equal(refusal(await call(args(draft.revision), second)), 'policy_blocked')
 await policy([], { revoked: { agents: [], consents: [context.consent] } })
 assert.equal(refusal(await call(args(draft.revision), second)), 'not_ready')
 await policy([], { revoked: { agents: [], consents: [context.consent, consent] } })
 await call(request, second, 401)
 await shop.api('/api/rer/business-settings', { settings: await settings({ detached: true, rev: 2 }) }, { as: '' })
 await rpc(await accessToken(context, { scope, consent: randomUUID() }), 'tools/list', {}, 401)
 assert.deepEqual(await products(), pending)
 assert.deepEqual(await storefront(), before)
 const page = await shop.request('/shop/mug-blue', { as: '' })
 assert.equal(page.status, 200)
 const html = await page.text()
 assert.ok(html.includes(terms.description) && !html.includes(input.description))
 const { audit } = await shop.api('/api/stall/state')
 assert.equal(audit.filter(a => a.action === 'product.published').length, 1)
 assert.deepEqual([stock.orders.size, stock.shipments.size, stock.payments.size, shop.messages.length], [0, 0, 0, 0])
})
