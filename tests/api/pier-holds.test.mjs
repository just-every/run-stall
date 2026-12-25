// Real Pier v0.1.11 beside the shop. Only Stripe, mail and the clock are stand-ins.
// STALL_BUILT=1 runs the same journeys against the built Worker in dist.
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { clockModule } from './clock.mjs'
import { installation } from './harness.mjs'
import { deliverWebhook, publish, stripeEdge } from './network.mjs'
import { pierInstallation } from './pier.mjs'

const minute = 60000, built = process.env.STALL_BUILT === '1'
const stock = [['MUG-BLUE', 'Blue ceramic mug', '24.50', 1], ['TOWEL-NAT', 'Natural linen towel', '18.00', 5]]

async function shopWithPier() {
 let now = Date.now(), old = false, silent = 0, sent, meet
 const clock = () => new Date(now).toISOString(), pier = await pierInstallation({ clock, holds: true, stock })
 // What a Pier before v0.1.11 answers: it knows none of these commands and lists no holds.
 const forward = async request => {
  if (request.method === 'POST') {
   const { type } = await request.clone().json()
   if (type === 'checkout.hold') await meet?.()
   if (silent && ['checkout.hold', 'checkout.release', 'order.cancel'].includes(type)) { silent--; return new Response('', { status: 503 }) }
   if (type === 'order.cancel') { await sent?.(); sent = undefined }
   if (old && ['checkout.hold', 'checkout.release', 'order.cancel'].includes(type)) return Response.json({ error: { code: 'STALL_KEY', message: 'This key cannot do that.' } }, { status: 403 })
  }
  const response = await pier.forward(request)
  if (!old || request.method === 'POST') return response
  const { checkoutHolds, ...state } = await response.json()
  assert.ok(Array.isArray(checkoutHolds))
  return Response.json(state)
 }
 const edge = stripeEdge({ forward, clock: () => now }), secret = randomBytes(32).toString('hex')
 await mkdir('.cache', { recursive: true })
 const directory = await mkdtemp(resolve('.cache', 'stall-clock-')), entry = join(directory, 'worker.mjs')
 await writeFile(entry, clockModule(resolve('tests/api/worker.ts')))
 const h = await installation({ clock, ...(built ? { built } : { entry }), outboundService: edge.handle, bindings: { ...pier.bindings, STRIPE_SECRET_KEY: 'test-network-edge', STRIPE_WEBHOOK_SECRET: secret } })
 await h.command('shipping.configure', { shippingCents: 625 })
 for (const [sku, name, price] of stock) await publish(h, sku, name, Number(price) * 100)
 let client = 0
 const buy = async (lines, more = {}) => {
  const response = await h.request('/api/stall/checkout', { method: 'POST', as: '', headers: { 'cf-connecting-ip': `203.0.113.${++client}` }, body: { customerEmail: `buyer-${client}@example.test`, idempotencyKey: randomUUID(), lines: Object.entries(lines).map(([sku, quantity]) => ({ sku, quantity })), ...more } })
  const value = await response.json()
  return { ...value, status: response.status, receipt: response.headers.getSetCookie().find(cookie => cookie.includes('; Path=/api/stall/checkout;'))?.split(';')[0], session: [...edge.sessions.values()].find(session => session.client_reference_id === value.orderId) }
 }
 return {
  h, pier, edge, buy,
  wait: ms => { now += ms },
  olderPier: value => { old = value },
  silence: requests => { silent = requests },
  // The next two baskets reach Pier in the same moment.
  together: () => { let waiting = 2; const both = Promise.withResolvers(); meet = () => { if (!--waiting) { meet = undefined; both.resolve() } return both.promise } },
  beforeCancel: work => { sent = work },
  pay: ({ session }) => deliverWebhook(h, secret, edge.pay(session.id), { timestamp: Math.floor(now / 1000) }),
  minute: async () => {
   assert.equal((await h.request('/__minute')).status, 204)
   // The built Worker answers before its minute's work is done.
   if (built) await new Promise(done => setTimeout(done, 2000))
  },
  leave: order => h.api('/api/stall/checkout/leave', { orderId: order.orderId }, { as: order.receipt }),
  order: async ({ orderId }) => (await h.api('/api/stall/state')).orders.find(order => order.id === orderId),
  cancel: async ({ id, revision }) => {
   const draft = await h.command('order.cancel', { orderId: id, revision, reason: 'We cannot send it.' })
   return h.command('refund.approve', { orderId: id, revision: draft.revision, refundId: draft.refunds[0].id })
  },
  free: async sku => Number((await h.api('/api/stall/catalogue', undefined, { as: '' })).items.find(item => item.sku === sku).available),
  holds: async () => Object.groupBy((await pier.api('/api/pier/state')).checkoutHolds, hold => hold.status),
  close: async () => { await h.close(); await pier.close(); await rm(directory, { recursive: true, force: true }) },
 }
}

test('HOLD-001: Pier keeps the pieces while a buyer pays, and has them back when the buyer leaves or the shop cancels', () => Promise.all([checkouts(), cancellations()]))

/** Who gets the last piece, what the buyer reads, and what becomes of a hold. */
async function checkouts() {
 const shop = await shopWithPier(), { h, pier, edge, buy } = shop
 try {
  // Two buyers and the last mug at the same moment. One gets to pay, the other reads why and sees no payment page.
  const [first, second] = (await Promise.all([buy({ 'MUG-BLUE': 1, 'TOWEL-NAT': 1 }), buy({ 'MUG-BLUE': 1, 'TOWEL-NAT': 1 })])).sort((a, b) => a.status - b.status)
  assert.deepEqual([first.status, second.status, second.error.code, edge.sessions.size], [200, 409, 'STOCK', 1], JSON.stringify([first, second]))
  assert.match(second.error.message, /Blue ceramic mug/)
  assert.deepEqual([(await shop.holds()).held.length, await shop.free('MUG-BLUE'), await shop.free('TOWEL-NAT')], [1, 0, 4], 'each piece is counted once')
  await shop.leave(first)
  assert.deepEqual([(await shop.holds()).held, await shop.free('MUG-BLUE'), await shop.free('TOWEL-NAT')], [undefined, 1, 5], 'the buyer left')

  // Someone in Pier takes a towel between the shop's look and its hold: Pier names the short line itself.
  const before = edge.pierCalls.length, towel = pier.items.find(item => item.sku === 'TOWEL-NAT')
  const elsewhere = await pier.command('order.create', { customerId: pier.customer.id, warehouse: 'Brisbane', lines: [{ itemId: towel.id, quantity: '5' }] })
  const none = await buy({ 'TOWEL-NAT': 1 })
  assert.deepEqual([none.status, none.error.code], [409, 'STOCK'])
  assert.ok(elsewhere && edge.pierCalls.length >= before)

  // The answer is lost once: the same command finds the same hold, and the buyer pays.
  edge.loseNextPierResponse('checkout.hold')
  const lost = await buy({ 'MUG-BLUE': 1 }), asked = edge.pierCalls.filter(call => call.type === 'checkout.hold').slice(-2)
  assert.deepEqual([lost.status, asked[0].commandId, (await shop.holds()).held.length], [200, asked[1].commandId, 1], JSON.stringify(lost))
  // They pay in the last minute of the page, and Stripe's message comes a little later.
  shop.wait(34 * minute)
  const session = edge.pay(lost.session.id)
  shop.wait(5 * minute)
  await shop.minute()
  const paid = await shop.order(lost)
  assert.ok(session.payment_intent)
  assert.deepEqual([paid.status, (await shop.holds()).converted.length, (await shop.holds()).held], ['reserved', 1, undefined])

  // Pier stays silent: nobody is charged, and the hold it may have made is given back.
  await shop.cancel(paid)
  assert.equal(await shop.free('MUG-BLUE'), 1)
  const pages = edge.sessions.size
  shop.silence(2)
  const silent = await buy({ 'MUG-BLUE': 1 })
  assert.deepEqual([silent.status, silent.error.code, edge.sessions.size], [503, 'STOCK_UNAVAILABLE', pages])
  assert.equal((await h.db.prepare("SELECT count(*) n FROM st_operations WHERE key LIKE 'pier-hold:%'").first()).n, 1)
  shop.wait(3 * minute); await shop.minute()
  assert.equal((await h.db.prepare("SELECT count(*) n FROM st_operations WHERE key LIKE 'pier-hold:%'").first()).n, 0)
  assert.deepEqual([(await shop.holds()).held, await shop.free('MUG-BLUE')], [undefined, 1])

  // Stripe's message comes after the hold is over and the mug is gone. The payment stays, and the order says it is short.
  const late = await buy({ 'MUG-BLUE': 1 }), mug = pier.items.find(item => item.sku === 'MUG-BLUE')
  assert.equal(late.status, 200, JSON.stringify(late))
  const lateSession = late.session
  shop.wait(20 * minute); edge.pay(lateSession.id); shop.wait(26 * minute)
  await pier.command('order.create', { customerId: pier.customer.id, warehouse: 'Brisbane', lines: [{ itemId: mug.id, quantity: '1' }] })
  await shop.minute()
  const short = await shop.order(late)
  assert.deepEqual([short.status, Boolean(short.payment), short.refunds.map(refund => refund.status), edge.refunds.size], ['shortfall', true, ['draft'], 1])
  // Stripe pays that refund and its answer is lost. The minute's run finds it, and Pier has the backorder off its books.
  edge.loseNextRefundResponse()
  await h.command('refund.approve', { orderId: short.id, revision: short.revision, refundId: short.refunds[0].id }, { status: 503 })
  shop.wait(2 * minute); await shop.minute(); await shop.minute()
  const closed = await shop.order(late)
  assert.deepEqual([closed.refunds[0].status, closed.stockReturn?.status, edge.refunds.size], ['succeeded', 'returned', 2])

  // A bank debit outlasts Pier's hold, so only this shop knows of its goods. Two buyers at once cannot take them.
  await pier.command('order.cancel', { orderId: elsewhere.id, reason: 'Not needed' })
  const debit = await buy({ 'TOWEL-NAT': 4 }); edge.payByBank(debit.session.id); await shop.minute()
  shop.wait(46 * minute); await shop.minute(); shop.together()
  const rush = await Promise.all([buy({ 'TOWEL-NAT': 1 }), buy({ 'TOWEL-NAT': 1 })])
  assert.deepEqual([await shop.free('TOWEL-NAT'), rush.map(buyer => buyer.error?.code), (await shop.holds()).held], [1, ['STOCK', 'STOCK'], undefined], JSON.stringify(rush))
  debit.session.payment_status = 'paid'; await shop.minute()
  assert.equal((await shop.order(debit)).status, 'reserved')
 } finally { await shop.close() }
}

/** A canceled order gives its stock back in Pier, and a Pier that cannot hold leaves the shop as it was. */
async function cancellations() {
 const shop = await shopWithPier(), { h, pier, edge, buy } = shop
 try {
  // Pier does the work and its answer is lost. The minute's run hears it, and nothing is canceled twice.
  const bought = await buy({ 'MUG-BLUE': 1 }); await shop.pay(bought)
  shop.silence(4)
  assert.equal((await shop.cancel(await shop.order(bought))).stockReturn.status, 'due')
  assert.equal(await shop.free('MUG-BLUE'), 0)
  await shop.minute()
  assert.deepEqual([(await shop.order(bought)).stockReturn.status, await shop.free('MUG-BLUE')], ['returned', 1])

  // One of two parcels leaves the warehouse in the moment the shop cancels. Pier refuses, and nobody asks it again.
  const both = await buy({ 'MUG-BLUE': 1, 'TOWEL-NAT': 1 }, { shipping: { country: 'US', postalCode: '78702' }, shopper: { address: { name: 'Jo Doe', line1: '1 Maker Lane', line2: '', city: 'Austin', state: 'TX', postal_code: '78702', country: 'US' } } }); await shop.pay(both)
  const order = await shop.order(both), native = (await pier.api('/api/pier/state')).orders.find(entry => entry.id === order.reservation.id)
  shop.beforeCancel(() => pier.command('dispatch.create', { orderId: native.id, shipmentReference: 'PARCEL-ONE', lines: [{ orderLineId: native.lines[0].id, quantity: '1' }] }))
  const refused = await h.command('order.cancel', { orderId: order.id, revision: order.revision, reason: 'We cannot send it.' }, { status: 409 })
  assert.equal(refused.error.code, 'FULFILLMENT_STARTED')
  await shop.minute()
  const sent = await shop.order(both), stock = (await pier.api('/api/pier/state')).orders.find(entry => entry.id === native.id)
  assert.deepEqual([sent.stockReturn.status, sent.shipment.status, sent.refunds.length, edge.refunds.size], ['sent', 'partial', 0, 1])
  assert.equal(edge.pierCalls.filter(call => call.commandId === `stall-cancel-${order.id}`).length, 1)
  assert.notEqual(stock.status, 'canceled')
  // Nothing more is sent, so the goods that stayed here can be paid back, and the buyer forgotten.
  const back = await h.command('refund.prepare', { orderId: order.id, revision: sent.revision, lines: [{ sku: 'TOWEL-NAT', quantity: 1 }], reason: 'This one stayed here' })
  assert.equal((await h.command('refund.approve', { orderId: order.id, revision: back.revision, refundId: back.refunds[0].id })).refunds[0].status, 'succeeded')
  const place = { country: 'US', state: 'TX', postalCode: '78702' }, text = async () => (await h.db.prepare('SELECT value_json AS text FROM st_orders WHERE id=?').bind(order.id).first()).text
  assert.deepEqual(JSON.parse(await text()).hold.pier.shipTo, place)
  await h.command('customer.erase', { email: sent.customerEmail, confirm: 'ERASE' })
  assert.doesNotMatch(await text(), /78702/)

  // An older Pier refuses the command. The shop sells with its own hold, and the owner reads once what Pier wants.
  shop.olderPier(true)
  const own = await buy({ 'TOWEL-NAT': 3 })
  assert.deepEqual([own.status, await shop.free('TOWEL-NAT'), (await shop.order(own)).hold.pier], [200, 1, undefined], JSON.stringify(own))
  assert.match((await h.api('/api/stall/state')).connectionDetails.pier.notice, /Update Pier to v0\.1\.11/)
  // What cannot be saved is not mailed, so no run repeats a mail that went out.
  const told = () => h.messages.filter(message => message.subject === 'Pier wants an update').length
  await h.db.prepare("CREATE TRIGGER lost_record BEFORE UPDATE ON st_operations WHEN json_extract(NEW.value_json,'$.toldAt') IS NOT NULL BEGIN SELECT RAISE(ABORT,'not saved'); END").run()
  await shop.minute()
  assert.equal(told(), 0)
  await h.db.prepare('DROP TRIGGER lost_record').run()
  await shop.minute(); await shop.minute()
  assert.equal(told(), 1)
  // Pier is updated while that buyer still pays. The next buyer cannot take the same pieces.
  shop.olderPier(false)
  assert.equal((await buy({ 'TOWEL-NAT': 2 })).status, 409)
  const next = await buy({ 'TOWEL-NAT': 1 })
  assert.deepEqual([next.status, (await shop.holds()).held.length, await shop.free('TOWEL-NAT')], [200, 1, 0], JSON.stringify(next))
  assert.equal((await h.api('/api/stall/state')).connectionDetails.pier.notice, undefined)
  await shop.pay(own)
  assert.equal((await shop.order(own)).status, 'reserved')

  // One parcel has left when the customer's bank takes the whole payment back. The second stays, also after a person recorded it.
  const step = async (type, more, options) => h.command(type, { orderId: own.orderId, revision: (await shop.order(own)).revision, ...more }, options), parcel = { lines: [{ sku: 'TOWEL-NAT', quantity: 1 }] }
  await step('shipment.prepare', { reference: 'ONE', ...parcel }); await step('shipment.approve')
  await step('shipment.prepare', { reference: 'TWO', ...parcel })
  edge.dropNextPierRequest('dispatch.create'); await step('shipment.approve', {}, { status: 503 })
  edge.dispute(own.session, 'lost'); await shop.minute()
  assert.equal((await step('shipment.approve', {}, { status: 409 })).error.code, 'STRIPE_DISPUTE')
  await step('refund.record', { reason: 'The bank decided for the customer' })
  assert.equal((await step('shipment.approve', {}, { status: 409 })).error.code, 'REFUNDED')
  const { shipment } = await shop.order(own)
  assert.deepEqual([shipment.status, shipment.dispatches.map(dispatch => dispatch.reference)], ['partial', ['ONE']], 'the parcel that stays is off the order')
  assert.equal((await step('shipment.prepare', { reference: 'THREE', ...parcel }, { status: 409 })).error.code, 'REFUNDED')
 } finally { await shop.close() }
}
