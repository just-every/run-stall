// One working week of an invented shop, on the built Worker with a real Pier.
// Only Stripe, mail and the clock are stand-ins. The world plays the shoppers,
// the carrier and the owner. Whoever plays the agent gets the signed MCP door
// and nothing else.
import assert from 'node:assert/strict'
import { createHmac, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import surface from '../agent-surface.json' with { type: 'json' }
import { accessToken, autonomousPolicy, policyEnvelope, renewalEnvelope, signJws } from '../src/modules/agent-door/conformance/crypto.mjs'
import { installation } from './api/harness.mjs'
import { stripeEdge } from './api/network.mjs'
import { pierInstallation } from './api/pier.mjs'

export const week = JSON.parse(await readFile(new URL('../examples/shop-week/week.json', import.meta.url), 'utf8'))
const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const minute = 60_000

/** The first Monday after today. SQL deadlines use the real clock, so the week lies ahead of it. */
function nextMonday() {
 const date = new Date()
 date.setUTCDate(date.getUTCDate() + ((8 - date.getUTCDay()) % 7 || 7))
 return date.toISOString().slice(0, 10)
}
function shopTime(monday, text) {
 const [day, time] = text.split(' ')
 const date = new Date(monday + 'T00:00:00Z')
 date.setUTCDate(date.getUTCDate() + days.indexOf(day))
 const wall = Date.parse(`${date.toISOString().slice(0, 10)}T${time}:00Z`)
 const shown = new Date(wall).toLocaleString('sv-SE', { timeZone: week.timeZone })
 return wall + (wall - Date.parse(shown.replace(' ', 'T') + 'Z'))
}

export async function openShopWeek(note = () => {}) {
 const monday = nextMonday(), at = text => shopTime(monday, text)
 let now = at('Mon 07:00')
 const clock = () => new Date(now += 200).toISOString()
 const pier = await pierInstallation({ clock, stock: week.products.map(p => [p.sku, p.name, '1.00', p.stock]) })
 const secret = randomUUID(), edge = stripeEdge({ forward: pier.forward, livemode: true, clock: () => now })
 const { privateKey, publicKey } = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify'])
 const kid = 'shop', keys = { [kid]: await crypto.subtle.exportKey('jwk', publicKey) }
 const issuer = 'https://business.example.test', installationId = randomUUID(), business = randomUUID()
 const person = { email: 'owner@example.test', sub: randomUUID() }
 let shop
 try {
  shop = await installation({ built: true, clock, outboundService: edge.handle, bindings: origin => ({
   ...pier.bindings, STRIPE_SECRET_KEY: 'test-network-edge', STRIPE_WEBHOOK_SECRET: secret,
   RER_OWNER_CLAIM_ISSUER: issuer, RER_OWNER_CLAIM_INSTALLATION_ID: installationId, RER_OWNER_CLAIM_PUBLIC_KEYS: JSON.stringify(keys),
   RER_BUSINESS_TRUST: JSON.stringify({ v: 1, issuer, audience: origin, subject: installationId, email: person.email, keys }),
  }) })
 } catch (error) { await pier.close(); throw error }

 // The company: who owns the shop, what agents may do, and a consent for this one.
 const iat = Math.floor(now / 1000)
 await shop.api('/api/rer/business-settings', { settings: await signJws(privateKey, kid, 'rer-business-settings+jwt', {
  v: 1, iss: issuer, aud: shop.origin, sub: installationId, business, email: person.email, owner_id: person.sub,
  jti: randomUUID(), iat, exp: iat + 300, rev: 1, values: {}, logo: null, team: null }) }, { as: '' })
 const context = { signer: { privateKey, kid, issuer, installationId }, business, origin: shop.origin, person, surface,
  seq: 0, revision: 0, agentId: randomUUID(), consent: randomUUID(), now: () => now }
 const adopted = await policyEnvelope(context, autonomousPolicy())
 await shop.api('/api/rer/agent-policy', { policy: adopted.policy }, { as: '' })

 const orderOf = {}, state = () => shop.api('/api/stall/state')
 const emailOf = who => who.toLowerCase().replace(' ', '.') + '@example.test'
 const order = async who => (await state()).orders.find(o => o.id === orderOf[who])
 const say = (who, text, detail) => note({ at: new Date(now).toISOString(), who, text, ...(detail === undefined ? {} : { detail }) })

 // The owner opens the shop on Monday morning.
 for (const { sku, name, description, unitCents } of week.products) {
  const { revision } = await shop.command('product.prepare', { sku, name, description, unitCents, active: true })
  await shop.command('product.approve', { sku, revision })
 }
 await shop.command('shipping.configure', { shippingCents: week.shippingCents })
 await shop.command('return.policy.save', { windowDays: 30, condition: 'Unused', returnShipping: 'Return to shop' })
 await shop.api('/api/stall/analytics/costs', { enabled: true })
 say('owner', 'Opened the shop with six products, flat shipping, a return policy and cost records')

 const price = Object.fromEntries(week.products.map(p => [p.sku, p.unitCents]))
 const offerRuns = () => now >= at(week.weekendOffer.startsAt) && now < at(week.weekendOffer.endsAt)
 async function checkout(who, items) {
  const lines = Object.entries(items).map(([sku, quantity]) => ({ sku, quantity }))
  const goods = lines.reduce((sum, line) => sum + price[line.sku] * line.quantity, 0)
  const discount = offerRuns() ? goods * week.weekendOffer.percent / 100 : 0
  const { orderId } = await shop.api('/api/stall/checkout', { customerEmail: emailOf(who), lines, idempotencyKey: randomUUID(),
   expectedTotalCents: goods - discount + week.shippingCents }, { as: '', headers: { 'cf-connecting-ip': '192.0.2.' + (Object.keys(orderOf).length + 1) } })
  orderOf[who] = orderId
  return orderId
 }
 async function pay(who) {
  const session = [...edge.sessions.values()].find(s => s.client_reference_id === orderOf[who])
  const paid = edge.pay(session.id)
  const event = { id: 'evt_' + randomUUID().replaceAll('-', ''), object: 'event', type: 'checkout.session.completed', data: { object: paid } }
  const timestamp = Math.floor(now / 1000)
  const signature = createHmac('sha256', secret).update(`${timestamp}.${JSON.stringify(event)}`).digest('hex')
  const response = await shop.request('/api/stall/webhook', { method: 'POST', as: '', body: event, headers: { 'stripe-signature': `t=${timestamp},v1=${signature}` } })
  assert.equal(response.status, 200)
  return (await response.json()).status
 }

 const events = []
 const on = (time, run, minutes = 0) => events.push({ time: at(time) + minutes * minute, run })
 for (const [time, who, items] of week.orders) {
  on(time, () => checkout(who, items))
  on(time, async () => say('shopper', `${who} paid`, { order: orderOf[who], items, stock: await pay(who) }), 3)
 }
 const { failedPayment, wrongAddress, lostParcel, weekendOffer, soldElsewhere } = week, back = week.return
 on(soldElsewhere.at, async () => {
  const customer = await pier.command('party.save', { name: soldElsewhere.customer, kind: 'customer' }), item = pier.items.find(entry => entry.sku === soldElsewhere.sku)
  await pier.command('order.create', { customerId: customer.id, warehouse: 'Brisbane', lines: [{ itemId: item.id, quantity: String(soldElsewhere.quantity) }] })
  say('owner', `Recorded in Pier that a ${soldElsewhere.sku} sold on Etsy`)
 })
 on(failedPayment.at, async () => {
  await checkout(failedPayment.who, failedPayment.items)
  say('shopper', `${failedPayment.who} placed an order and the card was declined`, { order: orderOf[failedPayment.who] })
 })
 on(wrongAddress.at, async () => {
  await shop.api('/api/stall/contact', { submissionId: randomUUID(), email: emailOf(wrongAddress.who), orderReference: orderOf[wrongAddress.who], message: wrongAddress.message }, { as: '', status: 202 })
  say('shopper', `${wrongAddress.who} wrote through the contact page: ${wrongAddress.message}`, { order: orderOf[wrongAddress.who] })
 })
 on(lostParcel.at, async () => {
  const { orders, actor } = await state(), lost = orders.find(o => o.id === orderOf[lostParcel.who])
  await shop.command('order.claim.open', { orderId: lost.id, revision: lost.revision, dispatchId: lost.shipment.dispatches[0].id, kind: 'lost', assigneeId: actor.id, evidence: lostParcel.evidence })
  say('owner', `Opened a lost parcel claim for ${lostParcel.who} on the carrier's word`, { order: lost.id })
 })
 on(back.at, async () => {
  const cookie = await shop.signIn(emailOf(back.who))
  await shop.api('/api/stall/returns/requests', { orderId: orderOf[back.who], kind: 'return', lines: [{ sku: back.sku, quantity: back.quantity, reason: 'changed_mind' }] }, { as: cookie, status: 201 })
  say('shopper', `${back.who} asked to return ${back.quantity} ${back.sku}`)
 })
 on(back.receivedAt, async () => {
  const [found] = (await shop.api('/api/stall/returns')).cases
  if (found.state !== 'accepted') return say('owner', 'The return came in but nobody had accepted it')
  await shop.command('return.inspect', { caseId: found.id, revision: found.revision, groups: [{ sku: back.sku, quantity: back.quantity, condition: 'resellable', disposition: 'restock', approved: true }] })
  say('owner', `Inspected the returned ${back.sku} and approved it for refund`)
 })
 // The database checks an offer against its own clock, which a test cannot move. The
 // owner therefore switches it on at its hour instead of saving it a day ahead.
 on(weekendOffer.startsAt, async () => {
  await shop.api('/api/stall/promotions', { startsAt: new Date(Date.now() - minute).toISOString(), endsAt: new Date(at(weekendOffer.endsAt)).toISOString(),
   minimumBasketCents: 0, maxUsesPerCustomer: 1, maxTotalUses: 500, maxShippingDiscountCents: 500000,
   rule: { method: 'automatic', type: 'order', valueType: 'percentage', value: weekendOffer.percent * 100 } })
  say('owner', `Switched on the weekend offer, ${weekendOffer.percent}% off until ${weekendOffer.endsAt}`)
 })
 events.sort((a, b) => a.time - b.time)

 async function until(time) {
  while (events.length && events[0].time < at(time)) {
   const event = events.shift()
   now = Math.max(now, event.time)
   await event.run()
  }
  now = Math.max(now, at(time))
  const { policy } = await renewalEnvelope(context, adopted.payload)
  await shop.api('/api/rer/agent-policy', { policy }, { as: '' })
 }

 const calls = {}
 async function tool(name, args = {}, scope = surface.tools.find(t => t.name === name).scope) {
  const tools = surface.tools.find(t => t.name === name), key = tools.readOnly ? {} : { idempotency_key: randomUUID() }
  const token = await accessToken(context, { scope })
  const { result } = await shop.api('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: { ...args, ...key } } },
   { as: '', headers: { accept: 'application/json, text/event-stream', authorization: 'Bearer ' + token } })
  calls[name] = (calls[name] ?? 0) + 1
  const answer = result.isError ? { refused: result._meta['com.runeditrun/error'].code, message: result.content[0].text } : result.structuredContent
  say('agent', name, { args, answer })
  return answer
 }

 const owner = {
  /** A person relabels a parcel, then dispatches it from the desk. */
  async ship(who, reference) {
   const found = await order(who)
   const { revision } = await shop.command('shipment.prepare', { orderId: found.id, revision: found.revision, reference })
   await shop.command('shipment.approve', { orderId: found.id, revision })
   say('owner', `Dispatched ${who}'s order from the desk as ${reference}`)
  },
  async approveRefund(who) {
   const { id, revision, refunds } = await order(who)
   await shop.command('refund.approve', { orderId: id, revision, refundId: refunds.at(-1).id })
   say('owner', `Approved ${who}'s refund of ${refunds.at(-1).amountCents} cents`)
  },
  /** The carrier's weekly bill, one parcel at a time. */
  async recordPostage() {
   for (const o of (await state()).orders.filter(o => o.status === 'shipped'))
    await shop.api('/api/stall/analytics/costs', { orderId: o.id, orderRevision: o.revision, itemCostCents: null, shippingCostCents: week.parcelCostCents, feesCents: null })
   say('owner', 'Recorded the carrier bill for every shipped order')
  },
 }
 return { shop, pier, edge, context, until, tool, calls, owner, order, orderOf, state, say, setPrice: (sku, cents) => { price[sku] = cents },
  minute: () => shop.request('/__minute', { as: '' }), async close() { await shop.close(); await pier.close() } }
}
