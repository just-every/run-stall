// What a paired agent can do about live sales tax: read, prepare and ask. Stripe and the warehouse are stood in for at the
// network edge, with a made-up live key, so that money counts as money.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import surface from '../agent-surface.json' with { type: 'json' }
import { accessToken, autonomousPolicy, policyEnvelope, seconds, signJws } from '../src/modules/agent-door/conformance/crypto.mjs'
import { installation } from './api/harness.mjs'
import { deliverWebhook, publish, stripeEdge } from './api/network.mjs'
import { taxEdge } from './api/tax-edge.mjs'
import { volumeStock } from './api/volume-stock.mjs'

const key = 'sk_' + 'live_stallagentdoor', home = { line1: '1 Maker Lane', city: 'Austin', state: 'TX', postal_code: '78702', country: 'US' }
const shipFrom = { ...home, line1: '1200 Cedar Avenue' }
const hold = { id: 'hold', class: 'external', do: 'approval', approver: ['sponsor'], wait: 'PT1H' }
const held = { ...autonomousPolicy(), rules: [...autonomousPolicy().rules, hold] }

/** A US shop paired with a Business whose policy asks the owner about every external action. */
export async function agentTaxShop({ built = false, clock } = {}) {
 const secret = randomUUID(), tax = taxEdge({ key }), stock = volumeStock(['MUG-BLUE', 'TOWEL-NAT'])
 const edge = stripeEdge({ forward: stock.forward, livemode: true, clock: clock && (() => Date.parse(clock())) })
 const { privateKey, publicKey } = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify'])
 const kid = 'shop', keys = { [kid]: await crypto.subtle.exportKey('jwk', publicKey) }, issuer = 'https://business.example.test'
 const installationId = randomUUID(), business = randomUUID(), person = { email: 'owner@example.test', sub: randomUUID() }
 const shop = await installation({
  built, clock,
  outboundService: request => /^\/v1\/(tax\/|account$)/.test(new URL(request.url).pathname) ? tax.handle(request) : edge.handle(request),
  bindings: origin => ({
   PIER_ORIGIN: 'https://stock.example.test', PIER_SESSION: 'test-stock-network-edge', PIER_CUSTOMER_ID: 'shop', STRIPE_SECRET_KEY: key, STRIPE_WEBHOOK_SECRET: secret,
   RER_OWNER_CLAIM_ISSUER: issuer, RER_OWNER_CLAIM_INSTALLATION_ID: installationId, RER_OWNER_CLAIM_PUBLIC_KEYS: JSON.stringify(keys),
   RER_BUSINESS_TRUST: JSON.stringify({ v: 1, issuer, audience: origin, subject: installationId, email: person.email, keys }),
  }),
 })
 const iat = seconds(clock)
 const settings = await signJws(privateKey, kid, 'rer-business-settings+jwt', { v: 1, iss: issuer, aud: shop.origin, sub: installationId, business, email: person.email,
  owner_id: person.sub, jti: randomUUID(), iat, exp: iat + 300, rev: 1, values: {}, logo: null, team: null })
 await shop.api('/api/rer/business-settings', { settings }, { as: '' })
 const context = { signer: { privateKey, kid, issuer, installationId }, business, origin: shop.origin, person, surface, now: clock, seq: 0, revision: 0, agentId: randomUUID(), consent: randomUUID() }
 await shop.api('/api/rer/agent-policy', { policy: (await policyEnvelope(context, held)).policy }, { as: '' })
 const rpc = async (method, params, scope) => {
  const response = await shop.request('/mcp', { method: 'POST', as: '', body: { jsonrpc: '2.0', id: 1, method, params },
   headers: { accept: 'application/json, text/event-stream', authorization: 'Bearer ' + await accessToken(context, scope ? { scope } : {}) } })
  return { status: response.status, ...await response.json() }
 }
 const call = async (name, args = {}, scope) => (await rpc('tools/call', { name: 'stall.' + name, arguments: args }, scope)).result
 const run = async (name, args, scope) => {
  const result = await call(name, args, scope)
  assert.equal(result.isError, false, JSON.stringify(result))
  return result.structuredContent
 }
 /** The owner opens the held request in their own signed-in session and says yes. */
 const approve = async result => {
  const path = '/agents/api/approvals/' + refusal(result).approval.id, { approval } = await shop.api(path)
  return { shown: approval.summary, state: (await shop.api(path + '/approve', { revision: approval.revision, summary_sha256: approval.summary_sha256 })).approval }
 }
 const order = async id => (await shop.api('/api/stall/state')).orders.find(row => row.id === id)
 async function buy({ address = home, fault = null } = {}) {
  const lines = [{ sku: 'MUG-BLUE', quantity: 2 }], customerEmail = 'shopper@example.test', { shopperConsent: consent } = await shop.api('/api/stall/tax/mode', undefined, { as: '' })
  const [service] = (await shop.api('/api/stall/shipping/quote', { lines, postalCode: home.postal_code }, { as: '' })).services
  const shipping = { service: service.code, postalCode: home.postal_code, quote: service.quote }
  const quote = await shop.api('/api/stall/tax/quote', { id: randomUUID(), destination: home, customerEmail, lines, shipping, consent }, { as: '' })
  const { orderId } = await shop.api('/api/stall/checkout', { idempotencyKey: randomUUID(), customerEmail, lines, shipping, expectedTotalCents: quote.totalCents, taxQuoteId: quote.quoteId }, { as: '' })
  const session = [...edge.sessions.values()].find(row => row.client_reference_id === orderId)
  edge.pay(session.id, address)
  tax.fault = fault
  await deliverWebhook(shop, secret, session)
  return order(orderId)
 }
 return { shop, tax, edge, rpc, call, run, approve, order, buy }
}
export const refusal = result => result._meta['com.runeditrun/error']

export async function checkTaxAgent(t) {
 const { shop, tax, edge, rpc, call, run, approve, order, buy } = await agentTaxShop()
 t.after(() => shop.close())
 const write = args => ({ ...args, idempotency_key: randomUUID() }), code = result => refusal(result)?.code
 await publish(shop, 'MUG-BLUE', 'Blue mug', 1000); await publish(shop, 'TOWEL-NAT', 'Linen towel', 500)
 await shop.command('shipping.configure', { shippingCents: 200 })

 // Reading and preparing are two permissions.
 assert.deepEqual((await rpc('tools/list', {}, 'tax:read')).result.tools.map(tool => tool.name), ['stall.tax.inspect', 'stall.tax.report'])
 assert.deepEqual((await rpc('tools/list', {}, 'tax:prepare')).result.tools.map(tool => tool.name), ['stall.tax.prepare'])
 assert.equal((await rpc('tools/call', { name: 'stall.tax.prepare', arguments: {} }, 'tax:read')).status, 403)

 const before = await run('tax.inspect', {}, 'tax:read')
 assert.deepEqual([before.taxedSales.state, before.ready, before.stripe.mode, before.configurationRevision, before.shipFrom], ['off', false, 'live', 'unsaved', null])
 assert.deepEqual(before.missing.map(step => [step.id, step.by, step.tool]), [['ship_from', 'agent', 'stall.tax.prepare'], ['tax_codes', 'agent', 'stall.tax.prepare']])
 assert.deepEqual(before.goods, { onSale: 2, withoutCode: [{ sku: 'MUG-BLUE', name: 'Blue mug' }, { sku: 'TOWEL-NAT', name: 'Linen towel' }] })
 assert.deepEqual([before.decision.by, before.decision.at], ['owner', shop.origin + '/app#taxed-sales'])
 assert.match(before.decision.text, /^Only the owner turns taxed sales on/)

 // What cannot be saved is refused before the owner is asked.
 const taxCodes = [{ sku: 'MUG-BLUE', taxCode: 'txcd_99999999' }, { sku: 'TOWEL-NAT', taxCode: 'txcd_30011000' }], first = { revision: 'unsaved', shipFrom, taxCodes }
 for (const [args, expected] of [[{ ...first, revision: randomUUID() }, 'changed'], [{ ...first, taxCodes: [{ sku: 'MUG', taxCode: 'txcd_99999999' }] }, 'tax_sku'],
  [{ ...first, taxCodes: [taxCodes[0], taxCodes[0]] }, 'input'], [{ ...first, taxCodes: [{ sku: 'MUG-BLUE', taxCode: 'mugs' }] }, 'invalid_arguments'], [{ revision: 'unsaved' }, 'invalid_arguments']]) {
  assert.equal(code(await call('tax.prepare', write(args), 'tax:prepare')), expected)
 }
 // Thresholds the owner entered stay, and so does the code of a product the agent does not name.
 const thresholds = [{ state: 'TX', salesCents: 50000000, transactions: 0, warningPercent: 80 }]
 const mine = await shop.api('/api/stall/tax/configuration', { revision: null, value: { shipFrom: null, categories: [{ sku: 'TOWEL-NAT', taxCode: 'txcd_30011000' }], thresholds } })
 const request = write({ revision: mine.revision, shipFrom, taxCodes: [taxCodes[0]] }), waiting = await call('tax.prepare', request, 'tax:prepare')
 assert.equal(code(waiting), 'approval_required')
 assert.equal((await run('tax.inspect')).shipFrom, null)
 const { shown, state } = await approve(waiting)
 assert.deepEqual(shown.items, ['Save tax settings. Taxed sales stay off until the owner turns them on in Settings.',
  'Goods leave from 1200 Cedar Avenue, Austin, TX 78702, US', 'MUG-BLUE (Blue mug): Stripe tax code txcd_99999999'])
 assert.equal(state.state, 'executed', JSON.stringify(state))
 const receipt = await run('tax.prepare', request, 'tax:prepare'), after = await run('tax.inspect')
 assert.deepEqual([after.taxedSales.state, after.ready, after.missing, after.configurationRevision, after.shipFrom], ['off', true, [], receipt.configurationRevision, shipFrom])
 const saved = await shop.api('/api/stall/tax/configuration')
 assert.deepEqual([saved.thresholds, saved.categories.map(entry => entry.sku).sort()], [thresholds, ['MUG-BLUE', 'TOWEL-NAT']])

 // A yes that comes after the owner turned taxed sales on changes nothing.
 const change = { revision: saved.revision, taxCodes: [{ sku: 'MUG-BLUE', taxCode: 'txcd_00000000' }] }, late = await call('tax.prepare', write(change))
 const mode = await shop.api('/api/stall/tax/commerce?review=1')
 await shop.api('/api/stall/tax/commerce', { revision: mode.revision, enabled: true, consent: mode.consent })
 assert.equal((await run('tax.inspect')).taxedSales.state, 'on')
 assert.deepEqual([(await approve(late)).state.code, code(await call('tax.prepare', write(change)))], ['tax_in_use', 'tax_in_use'])
 assert.equal((await shop.api('/api/stall/tax/configuration')).revision, saved.revision)

 // Two mugs and shipping, sent. A lower price takes its tax back, a gift does not, a lost parcel needs neither word.
 const ship = async id => { const { revision } = await shop.command('shipment.prepare', { orderId: id, revision: (await order(id)).revision, reference: 'Parcel' }); return shop.command('shipment.approve', { orderId: id, revision }) }
 const refund = async (id, more) => call('refund.prepare', write({ orderId: id, revision: (await order(id)).revision, amountCents: 500, reason: 'Arrived with a flaw', ...more }))
 const sold = await buy(), gift = await buy(), lost = await buy()
 assert.deepEqual([sold.status, !!sold.tax.transactionId], ['reserved', true])
 for (const { id } of [sold, gift, lost]) await ship(id)
 const unsaid = await refund(sold.id, {})
 assert.equal(code(unsaid), 'tax_goodwill'); assert.match(refusal(unsaid).next, /taxShare or taxUnchanged/)
 for (const [{ id }, more, treatment] of [[sold, { taxShare: true }, 'proportional_tax_reversed'], [gift, { taxUnchanged: true }, 'goodwill_tax_unchanged'], [lost, { cause: 'lost_parcel' }, 'proportional_tax_reversed']]) {
  assert.equal((await refund(id, more)).isError, false)
  const drafted = await order(id)
  assert.deepEqual([drafted.refunds[0].taxTreatment, drafted.refunds[0].amountCents], [treatment, 500])
  await shop.command('refund.approve', { orderId: id, revision: drafted.revision })
 }

 // The tax of three sales, less the two shares that went back, for the month in which Stripe recorded it.
 const { taxCents } = sold.tax, back = [sold, lost].map(async ({ id }) => (await order(id)).refunds[0].taxAllocation.taxCents)
 const given = (await Promise.all(back)).reduce((sum, cents) => sum + cents, 0), report = await run('tax.report', { from: '2026-10-01', to: '2026-10-31' }, 'tax:read')
 assert.ok(taxCents > 0 && given > 0)
 assert.deepEqual(report.months.map(row => [row.month, row.state, row.channel, row.salesCents, row.taxCollectedCents, row.refundedTaxCents, row.netTaxCents]),
  [['2026-10', 'TX', 'online', 6000, 3 * taxCents, -given, 3 * taxCents - given]])
 assert.deepEqual([report.totals.netTaxCents, report.marketplaceTotals.netTaxCents, report.testTaxCents, report.openOrders], [3 * taxCents - given, 0, 0, 0])
 // Each $5 share holds 42 cents of the $2 shipping, before tax.
 assert.deepEqual([report.totals.shippingCents, report.totals.refundedShippingCents], [600, -84])
 assert.match(report.note,/owed to the state\. It is not income/)
 assert.doesNotMatch(JSON.stringify(report), new RegExp('@|' + sold.id))
 // Days are the shop's own, and the last one is included.
 const dayAt = shift => new Date(tax.transactionTime * 1000 + shift * 86400000).toLocaleDateString('en-CA', { timeZone: report.period.timeZone })
 assert.equal((await run('tax.report', { from: dayAt(-1), to: dayAt(0) })).totals.netTaxCents, report.totals.netTaxCents)
 assert.deepEqual((await run('tax.report', { from: dayAt(-2), to: dayAt(-1) })).months, [])

 // Open tax: Stall keeps trying, the owner names a transaction, or a person returns everything. Nothing else is offered.
 const look = async id => { const { steps, owedToCustomers: { goodsNotSent, refundsNotPaid } } = await run('work.list'); return { steps: steps.filter(step => step.orderId === id), owed: [goodsNotSent.cents, refundsNotPaid.cents] } }
 const minute = async ahead => assert.equal((await (await shop.mf.getWorker()).scheduled({ scheduledTime: new Date(Date.now() + ahead), cron: '* * * * *' })).outcome, 'ok')
 const { id, totalCents } = await buy({ fault: 'cut-sale' })
 let { steps, owed } = await look(id)
 assert.deepEqual([steps.map(step => [step.do, step.by, step.amountCents, step.call]), owed], [[['record_tax', 'person', undefined, undefined]], [totalCents, 0]])
 assert.match(steps[0].why, /^Stall asks Stripe again by itself.*nothing can be sent, downloaded or refunded.*Reason: Stripe Tax returned an unreadable answer/)
 assert.deepEqual((await run('tax.inspect')).openOrders.map(row => [row.orderId, row.code]), [[id, 'TAX_RESPONSE']])
 // The policy asks the owner about each parcel. No yes could send this one, so they are not asked, and the agent reads what to do instead.
 const send = async (id, more) => call('shipment.dispatch', write({ orderId: id, revision: (await order(id)).revision, ...more }))
 const answer = await send(id), early = refusal(answer)
 assert.deepEqual([early.code, early.business_request], ['tax_open', undefined])
 assert.match(answer.content[0].text, /Stripe does not hold the sales tax of this order yet, so nothing can be sent\./)
 assert.match(early.next, /^No parcel was sent\. The owner was not asked\..*stall\.work\.list: record_tax/)
 // The answer stayed lost for more than a day, so only the owner can say which transaction it is.
 const past = new Date(Date.now() - 30 * 3600000).toISOString()
 await shop.db.prepare("UPDATE st_tax_transactions SET attempted_at=?,result_json=json_set(result_json,'$.keyAt',?) WHERE order_id=?").bind(past, past, id).run()
 await minute(1800000);
 ({ steps, owed } = await look(id))
 assert.deepEqual([steps.map(step => step.do), owed], [['record_tax'], [totalCents, 0]])
 assert.match(steps[0].why, new RegExp('^The owner looks for the transaction in Stripe.*enters its ID on the order.*stall-tax-sale-' + id))
 await shop.api('/api/stall/tax/recover', { orderId: id, transactionId: [...tax.transactions.keys()].at(-1) })
 assert.deepEqual((await look(id)).steps.map(step => [step.do, step.by]), [['dispatch', 'agent']])
 assert.equal(code(await send(id, { revision: randomUUID() })), 'changed')
 const parcel = await send(id)
 assert.equal(refusal(parcel).business_request.tool, 'native_approval.reference')
 assert.equal((await approve(parcel)).state.state, 'executed')
 assert.equal((await order(id)).status, 'shipped')

 // The buyer paid for another address with another tax. The whole payment is owed, once, until it is back.
 const moved = await buy({ address: { ...home, line1: '2 synthetic-stall-street' } }), whole = moved.totalCents;
 ({ steps, owed } = await look(moved.id))
 assert.deepEqual([steps.map(step => [step.do, step.by, step.amountCents]), owed], [[['record_tax', 'person', whole]], [0, whole]])
 assert.match(steps[0].why, /^Do not send this order\. .*refund of the whole payment.*Reason: The address paid in Stripe differs/)
 const draft = await shop.command('refund.prepare', { orderId: moved.id, revision: (await order(moved.id)).revision, kind: 'address_change', reason: 'Another address' });
 ({ steps, owed } = await look(moved.id))
 assert.deepEqual([steps.map(step => [step.do, step.amountCents]), owed], [[['finish_refund', whole]], [0, whole]])
 await shop.command('refund.approve', { orderId: moved.id, revision: draft.revision });
 ({ steps, owed } = await look(moved.id))
 assert.deepEqual([steps, owed], [[], [0, 0]])

 // Pier failed after the owner's yes, and then the money went back in Stripe. The owner is not asked about that parcel again.
 const begun = await buy(), yes = await send(begun.id), { handle } = edge
 edge.handle = async request => request.method === 'POST' && (await request.clone().text()).includes('dispatch.create') ? Response.json({}, { status: 503 }) : handle(request)
 await approve(yes)
 edge.handle = handle
 assert.equal((await order(begun.id)).shipment.status, 'pending')
 edge.refundInStripe([...edge.sessions.values()].find(row => row.client_reference_id === begun.id), begun.totalCents)
 await minute(0)
 const over = refusal(await send(begun.id))
 assert.deepEqual([over.code, over.business_request], ['parcel_refunded', undefined])
 assert.match(over.next, /^Do not resubmit\. A parcel may be pending or already dispatched\./)
 t.diagnostic('An agent read, prepared and asked. Only the owner turned taxed sales on, and open tax never became a step that Stall refuses.')
}
