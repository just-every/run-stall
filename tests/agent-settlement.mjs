// Start with the till and Stripe receipts. Only the signed MCP reads below get to explain them.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { agentTaxShop } from './agent-tax.mjs'
import { publish } from './api/network.mjs'

const sku = 'MUG-BLUE', zone = 'America/Phoenix'
// The signed policy must also be current on the database clock.
const start = Date.now()
const dayAfter = days => new Date(start + days * 86400000).toISOString().slice(0, 10)
const first = dayAfter(1), second = dayAfter(2)
const address = { line1: '1 Maker Lane', city: 'Austin', state: 'TX', postal_code: '78702', country: 'US' }
const customerEmail = 'counter@example.test'
const sum = (rows, field) => rows.reduce((n, row) => n + row[field], 0)
const seconds = at => Date.parse(at) / 1000

// Phoenix midnight is 07:00 UTC. $10 per mug plus $2 shipping. The last sale before
// midnight has $1.65 tax on two mugs and $0.17 on shipping. Two more are paid
// after midnight even though the checkout pages opened the previous day.
// 102 singles + a pair + a taxed pair = $1,269.82. $10 + $6 + $17.82 goes back.
export async function checkSettlement(t) {
 let now = second + 'T06:59:00Z'
 const { shop, edge, run, tax } = await agentTaxShop({ built: true, clock: () => now })
 t.after(() => shop.close())
 await shop.command('shop.configure', { timeZone: zone })
 await publish(shop, sku, 'Blue mug', 1000)
 await shop.command('shipping.configure', { shippingCents: 200 })
 const cash = await shop.command('order.manual', { idempotencyKey: randomUUID(), customerEmail, address, name: 'Counter buyer',
  lines: [{ sku, quantity: 1 }], expectedTotalCents: 1200, amountCents: 1200, method: 'cash', receivedOn: first })
 const cards = [], refunds = []
 async function checkout(quantity, total, extra = {}) {
  const response = await shop.request('/api/stall/checkout', { method: 'POST', as: '',
   headers: { 'cf-connecting-ip': '192.0.2.' + (edge.sessions.size + 1) },
   body: { customerEmail, lines: [{ sku, quantity }], idempotencyKey: randomUUID(), expectedTotalCents: total, ...extra } })
  assert.equal(response.status, 200, response.ok ? '' : await response.text())
  const { orderId } = await response.json(), as = response.headers.getSetCookie()[0].split(';')[0]
  const session = [...edge.sessions.values()].find(s => s.client_reference_id === orderId)
  assert.equal(session.amount_total, total)
  return { orderId, async pay(date, destination = address) {
   const paid = edge.pay(session.id, destination)
   const receipt = await shop.api('/api/stall/checkout/confirm', { orderId }, { as })
   assert.deepEqual([receipt.status, receipt.number, receipt.summary.currency, receipt.summary.totalCents], ['paid', orderId.slice(0, 8), 'usd', total])
   if (paid.livemode) cards.push({ id: orderId, pi: paid.payment_intent, total, date })
   return paid
  } }
 }
 const unpaid = await checkout(1, 1200)
 edge.testNextCheckout()
 const trial = await checkout(1, 1200)
 await trial.pay(first)
 for (let i = 0; i < 100; i++) await (await checkout(1, 1200)).pay(first)
 const pair = await (await checkout(2, 2200)).pay(first)
 const later = await checkout(1, 1200), waiting = await checkout(1, 1200)

 // A change of address at the processor leaves the original tax unrecordable.
 tax.transactionTime = seconds(now)
 tax.expiresAt = seconds(now) + 7 * 86400
 await shop.api('/api/stall/tax/configuration', { revision: null, value: { shipFrom: address, categories: [{ sku, taxCode: 'txcd_99999999' }], thresholds: [] } })
 const mode = await shop.api('/api/stall/tax/commerce?review=1')
 await shop.api('/api/stall/tax/commerce', { revision: mode.revision, enabled: true, consent: mode.consent })
 const { shopperConsent: consent } = await shop.api('/api/stall/tax/mode', undefined, { as: '' })
 const lines = [{ sku, quantity: 2 }], postalCode = address.postal_code
 const [service] = (await shop.api('/api/stall/shipping/quote', { lines, postalCode }, { as: '' })).services
 const shipping = { service: service.code, postalCode, quote: service.quote }
 const quote = await shop.api('/api/stall/tax/quote', { id: randomUUID(), destination: address, customerEmail, lines, shipping, consent }, { as: '' })
 assert.deepEqual([quote.taxCents, quote.totalCents], [182, 2382])
 const changed = await checkout(2, 2382, { shipping, taxQuoteId: quote.quoteId })
 now = second + 'T06:59:59.999Z'
 const moved = await changed.pay(first, { ...address, line1: '2 synthetic-stall-street' })
 now = second + 'T07:00:00Z'
 await later.pay(second)
 await waiting.pay(second)

 // Original Stripe refunds, recorded by a person, including a split return of the
 // changed-address payment. Neither part says how much of it was goods or tax.
 const inspect = orderId => run('order.read', { orderId }, 'orders:read')
 for (const [paid, total] of [[pair, 1000], [moved, 600], [moved, 1782]]) {
  const orderId = paid.client_reference_id, reference = edge.refundInStripe(paid, total)
  now = new Date(Date.parse(now) + 1000).toISOString()
  edge.refunds.get(reference).created = seconds(now)
  const { revision } = await inspect(orderId)
  const recorded = await shop.command('refund.record', { orderId, revision, reason: 'Already returned in Stripe' })
  const refund = recorded.refunds.at(-1)
  assert.deepEqual([refund.status, refund.stripeId, refund.amountCents], ['succeeded', reference, total])
  refunds.push({ id: refund.id, saleId: orderId, pi: paid.payment_intent, reference, total })
 }
 assert.deepEqual([cards.length, sum(cards, 'total'), sum(refunds, 'total')], [104, 126982, 3382])
 const returned = await inspect(changed.orderId)
 assert.deepEqual([returned.test, returned.totalCents, returned.netRecordedCents], [false, 2382, 0])
 assert.deepEqual(returned.refunds, refunds.filter(r => r.saleId === changed.orderId).map(r => ({
  refundId: r.id, amountCents: r.total, status: 'succeeded',
 })))
 assert.equal((await inspect(waiting.orderId)).netRecordedCents, 1200)

 const read = args => run('sales.export', args, 'sales:export')
 const pages = []
 let cursor
 do {
  const page = await read({ from: first, to: second, ...(cursor ? { cursor } : {}) })
  assert.deepEqual([page.format, page.unit, page.seller], ['rer-sales/1', 'minor', 'stall'])
  assert.deepEqual(page.period, { from: first, to: second, timeZone: zone })
  pages.push(page)
  assert.ok(pages.length <= 5)
  cursor = page.next
 } while (cursor !== null)
 const sales = pages.flatMap(page => page.sales), backs = pages.flatMap(page => page.refunds), out = pages.flatMap(page => page.leftOut)
 const stripe = sales.filter(row => row.payment.provider === 'stripe')
 t.diagnostic(JSON.stringify({ pages: pages.length, cards: stripe.length, gross: sum(stripe, 'total'), refunds: sum(backs, 'total'), leftOut: out }))
 await checkBatches(t, edge, run, cards, refunds, stripe, backs)
 assert.deepEqual(out.map(row => row.id), [trial.orderId])
 assert.match(out[0].reason, /Test payment/)
 assert.ok(!sales.some(row => row.id === unpaid.orderId))
 assert.deepEqual(sales.filter(row => row.payment.provider === 'other').map(row => [row.id, row.total, row.payment.reference]), [[cash.id, 1200, null]])
 assert.deepEqual(pages.map(page => page.sales.length + page.leftOut.length + page.refunds.length), [25, 25, 25, 25, 9])
 assert.equal(stripe.length, cards.length)
 for (const { id, pi, total, date } of cards) {
  const row = stripe.find(sale => sale.id === id)
  assert.deepEqual([row.number, row.payment.reference, row.currency, row.total, row.date], [id.slice(0, 18), pi, 'USD', total, date])
 }
 assert.equal(backs.length, refunds.length)
 for (const { id, saleId, reference, total } of refunds) {
  const row = backs.find(r => r.id === id)
  assert.deepEqual([row.saleId, row.saleNumber, row.payment, row.currency, row.total, row.date],
   [saleId, saleId.slice(0, 18), { provider: 'stripe', reference }, 'USD', total, second])
 }
 for (const row of [...sales, ...backs]) assert.equal(sum(row.lines, 'gross'), row.total)
 const taxed = stripe.find(row => row.id === changed.orderId)
 assert.deepEqual(taxed.lines.map(row => [row.kind, row.gross, row.tax]), [['goods', 2165, 165], ['shipping', 217, 17]])
 const remainder = backs.find(row => row.id === refunds[2].id)
 assert.equal(remainder.reason, 'address change')
 assert.deepEqual(remainder.lines.map(row => [row.kind, row.gross, row.tax, row.taxRate]), [['other', 1782, null, null]])
 t.diagnostic(JSON.stringify({ order: taxed.id, intent: taxed.payment.reference, refund: remainder.id, stripeRefund: remainder.payment.reference, total: remainder.total }))
 const day = await read({ from: second, to: second })
 assert.deepEqual(day.refunds, backs)
 assert.deepEqual(day.sales.map(row => row.id), [later.orderId, waiting.orderId].sort())
}

// Independently closed batches. First day $1,245.82 in cards less $51.37 fees,
// $33.82 back, another channel's $12 less $0.50, and a separate $0.78 fee.
// Only one of the next day's two $12 payments is in the second paid batch.
async function checkBatches(t, edge, run, cards, refunds, sales, backs) {
 const created = seconds(second + 'T08:00:00Z')
 const payout = (id, amount, days, status = 'paid') => ({ id, object: 'payout', currency: 'usd', amount, status, automatic: true, livemode: true,
  created, arrival_date: seconds(dayAfter(days)) })
 const a = payout('po_batch', 117135, 4), b = payout('po_next', 1150, 5), pending = payout('po_wait', 1150, 6, 'in_transit')
 const line = (id, type, amount, fee, source) => ({ id, type, reporting_category: type, currency: 'usd', created, amount, fee, net: amount - fee,
  fee_details: fee ? [{ type: 'stripe_fee', amount: fee }] : [], source, description: null })
 const fees = { 1200: 50, 2200: 67, 2382: 70 }
 const charge = ({ pi, total }, i) => line('txn_' + i, 'charge', total, fees[total],
  i === 0 ? 'ch_0' : { id: 'ch_' + i, object: 'charge', payment_intent: i % 2 ? pi : { id: pi } })
 const batches = new Map([
  [a.id, [line('txn_out', 'payout', -a.amount, 0, a.id), ...cards.slice(0, 102).map(charge),
   ...refunds.map(({ reference, total, pi }, i) => line('txn_back_' + i, 'refund', -total, 0, { id: reference, object: 'refund', payment_intent: pi })),
   line('txn_market', 'charge', 1200, 50, { id: 'ch_market', object: 'charge', payment_intent: 'pi_market' }),
   line('txn_fee', 'stripe_fee', -78, 0, null)]],
  [b.id, [charge(cards[102], 102)]],
 ])
 const requests = []
 edge.handle = request => {
  const { origin, pathname, searchParams: query } = new URL(request.url)
  assert.deepEqual([origin, request.method], ['https://api.stripe.com', 'GET'])
  const after = query.get('starting_after')
  requests.push([pathname, after])
  const page = (rows, size) => {
   assert.equal(query.get('limit'), '100')
   const start = after ? 1 + rows.findIndex(row => row.id === after) : 0
   if (after) assert.ok(start)
   return Response.json({ object: 'list', data: rows.slice(start, start + size), has_more: start + size < rows.length })
  }
  if (pathname === '/v1/payouts') {
   assert.deepEqual([query.get('arrival_date[gte]'), query.get('arrival_date[lte]')], [String(a.arrival_date), String(pending.arrival_date)])
   return page([pending, b, a], 2)
  }
  if (pathname === '/v1/payouts/' + a.id) return Response.json(a)
  if (pathname === '/v1/payouts/' + b.id) return Response.json(b)
  assert.equal(pathname, '/v1/balance_transactions')
  assert.equal(query.get('expand[]'), 'data.source')
  return page(batches.get(query.get('payout')), 100)
 }
 const { payouts } = await run('payout.list', { from: dayAfter(4), to: dayAfter(6) }, 'payouts:read')
 assert.deepEqual(payouts, [a, b, pending])
 const rows = []
 for (const payout of payouts.filter(row => row.status === 'paid')) {
  const read = await run('payout.read', { payoutId: payout.id }, 'payouts:read')
  assert.deepEqual(read.payout, payout)
  assert.equal(sum(read.transactions, 'net'), payout.amount)
  const amounts = ({ id, type, amount, fee, net, currency }) => [id, type, amount, fee, net, currency]
  assert.deepEqual(read.transactions.map(amounts), batches.get(payout.id).filter(row => row.type !== 'payout').map(amounts))
  rows.push(...read.transactions)
 }
 assert.deepEqual(requests.filter(([, after]) => after), [['/v1/payouts', b.id], ['/v1/balance_transactions', 'txn_98']])
 const charges = rows.filter(row => row.type === 'charge'), returns = rows.filter(row => row.type === 'refund')
 const unmatched = charges.filter(row => !sales.some(s => s.payment.reference === row.source.payment_intent))
 assert.deepEqual(unmatched.map(row => [row.id, row.amount, row.source]), [
  ['txn_0', 1200, { id: 'ch_0' }], ['txn_market', 1200, { id: 'ch_market', object: 'charge', payment_intent: 'pi_market' }],
 ])
 // No association by position or equal amount. The fixture knows ch_0, the manager cannot.
 const missing = sales.filter(s => !charges.some(row => row.source.payment_intent === s.payment.reference))
 assert.deepEqual(missing.map(s => s.id).sort(), [cards[0].id, cards[103].id].sort())
 for (const [i, card] of cards.entries()) {
  if (missing.some(s => s.id === card.id)) continue
  const matches = charges.filter(row => row.source.payment_intent === card.pi)
  assert.deepEqual(matches.map(row => [row.id, row.source.id, row.amount]), [['txn_' + i, 'ch_' + i, card.total]])
 }
 for (const back of backs) {
  const payment = sales.find(s => s.id === back.saleId).payment.reference
  assert.deepEqual(returns.filter(row => row.source.id === back.payment.reference).map(row => [row.source.payment_intent, row.amount]), [[payment, -back.total]])
 }
 const unexplained = returns.filter(row => !backs.some(back => back.payment.reference === row.source.id))
 t.diagnostic(JSON.stringify({ unmatchedRefunds: unexplained.map(row => [row.source.id, row.amount]) }))
 assert.deepEqual(unexplained, [])
 assert.deepEqual([rows.length, sum(rows, 'net'), sum(rows, 'fee'), sum(returns, 'amount')], [108, 118285, 5237, -3382])
 assert.equal(sum(charges, 'amount') - sum(unmatched, 'amount'), 124582)
 t.diagnostic(JSON.stringify({ paid: sum(rows, 'net'), matchedCharges: charges.length - unmatched.length, unmatched: unmatched.map(row => row.id), missing: missing.length }))
}
