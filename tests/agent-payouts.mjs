// What reached the bank must be explained to the cent: every line of a payout, or a refusal.
// Only Stripe is stood in for, at the network edge, with the shapes its API returns.
import assert from 'node:assert/strict'
import { deliverWebhook, purchase } from './api/network.mjs'

const write = args => ({ ...args, idempotency_key: crypto.randomUUID() })
const refusal = answer => answer.result._meta['com.runeditrun/error']?.code

export async function checkPayouts({ shop, edge, sku, secret, invoke, run, token, product }) {
 await run('catalog.publish', write(await run('catalog.prepare', product)))
 const { orderId, session } = await purchase(shop, edge, { skus: [sku], quantities: [2] })
 const { payment_intent } = edge.pay(session.id)
 await deliverWebhook(shop, secret, edge.sessions.get(session.id))

 const seconds = date => Date.parse(date + 'T00:00:00Z') / 1000, intent = 'pi_expanded'
 const payout = { id: 'po_1', object: 'payout', amount: 3650, currency: 'usd', arrival_date: seconds('2026-04-10'), created: 1775600000, status: 'paid', automatic: true, livemode: true }
 const base = { object: 'balance_transaction', created: 1775500000, currency: 'usd', exchange_rate: null }
 const metadata = { stall_order_id: orderId, private_note: 'Pat Jones' }
 const lines = [
  { ...base, id: 'txn_out', type: 'payout', reporting_category: 'payout', amount: -3650, fee: 0, net: -3650, fee_details: [], source: { id: 'po_1', object: 'payout' }, description: 'STRIPE PAYOUT' },
  { ...base, id: 'txn_1', type: 'charge', reporting_category: 'charge', amount: 4900, fee: 172, net: 4728, fee_details: [{ type: 'stripe_fee', amount: 172, currency: 'usd', application: null }],
   description: 'Pat Jones', source: { id: 'ch_1', object: 'charge', currency: 'usd', payment_intent, metadata, billing_details: { name: 'Pat Jones', email: 'pat@example.test' }, receipt_email: 'pat@example.test' } },
  { ...base, id: 'txn_2', type: 'refund', reporting_category: 'refund', amount: -1000, fee: 0, net: -1000, fee_details: [], description: 'REFUND FOR CHARGE (Pat Jones)',
   source: { id: 're_1', object: 'refund', currency: 'usd', charge: 'ch_1', payment_intent: { id: intent, object: 'payment_intent', receipt_email: 'pat@example.test' }, metadata: { stall_order_id: orderId, stall_refund_id: 'refund' } } },
  { ...base, id: 'txn_3', type: 'stripe_fee', reporting_category: 'fee', amount: -78, fee: 0, net: -78, fee_details: [], description: 'Radar', source: null },
 ]
 const seen = [], original = edge.handle
 let payouts = [payout], refused = false
 edge.handle = request => {
  const url = new URL(request.url), query = url.searchParams
  if (url.hostname !== 'api.stripe.com' || !/^\/v1\/(payouts|balance_transactions)/.test(url.pathname)) return original(request)
  assert.equal(request.method, 'GET')
  seen.push(url.pathname)
  if (refused) return Response.json({ error: { type: 'invalid_request_error' } }, { status: 403 })
  if (url.pathname === '/v1/payouts') return Response.json({ object: 'list', has_more: false,
   data: payouts.filter(row => row.arrival_date >= Number(query.get('arrival_date[gte]')) && row.arrival_date <= Number(query.get('arrival_date[lte]'))) })
  if (url.pathname.startsWith('/v1/payouts/')) return Response.json(payouts.find(row => url.pathname.endsWith(row.id)))
  assert.deepEqual([query.get('payout'), query.get('expand[]')], ['po_1', 'data.source'])
  // Two lines on a page, so the read has to follow the cursor.
  const start = lines.findIndex(row => row.id === query.get('starting_after')) + 1
  return Response.json({ object: 'list', has_more: start + 2 < lines.length, data: lines.slice(start, start + 2) })
 }

 const bearer = await token('payouts:read')
 const { payouts: listed } = await run('payout.list', { from: '2026-04-10', to: '2026-04-10' }, bearer)
 assert.deepEqual(listed, [payout])
 assert.deepEqual((await run('payout.list', { from: '2026-04-11', to: '2026-04-30' }, bearer)).payouts, [])
 const read = await run('payout.read', { payoutId: 'po_1' }, bearer)
 assert.deepEqual(read.payout, payout)
 assert.equal(read.transactions.reduce((sum, line) => sum + line.net, 0), payout.amount)
 assert.deepEqual(read.transactions, [
  { id: 'txn_1', type: 'charge', reporting_category: 'charge', created: base.created, currency: 'usd', amount: 4900, fee: 172, net: 4728, fee_details: [{ type: 'stripe_fee', amount: 172 }],
   source: { id: 'ch_1', object: 'charge', currency: 'usd', payment_intent, metadata: { stall_order_id: orderId } }, description: null },
  { id: 'txn_2', type: 'refund', reporting_category: 'refund', created: base.created, currency: 'usd', amount: -1000, fee: 0, net: -1000, fee_details: [],
   source: { id: 're_1', object: 'refund', currency: 'usd', charge: 'ch_1', payment_intent: intent, metadata: { stall_order_id: orderId, stall_refund_id: 'refund' } }, description: null },
  { id: 'txn_3', type: 'stripe_fee', reporting_category: 'fee', created: base.created, currency: 'usd', amount: -78, fee: 0, net: -78, fee_details: [], source: null, description: 'Radar' },
 ])
 assert.doesNotMatch(JSON.stringify(read), /Pat|@/)

 const failing = async code => assert.equal(refusal(await invoke('payout.read', { payoutId: 'po_1' }, bearer)), code)
 const missing = lines.pop()
 await failing('payout_does_not_add_up')
 lines.push(missing)
 payouts = [{ ...payout, automatic: false }]
 await failing('manual_payout')
 refused = true
 await failing('payouts_not_read')
 assert.equal(refusal(await invoke('payout.list', { from: '2026-04-10', to: '2026-04-10' }, bearer)), 'payouts_not_read')
 const calls = seen.length
 for (const args of [{}, { from: '2026-04-10' }, { from: '2026-04-11', to: '2026-04-10' }])
  assert.equal(refusal(await invoke('payout.list', args, bearer)), 'invalid_arguments')
 assert.equal(refusal(await invoke('payout.read', { payoutId: '../refunds' }, bearer)), 'invalid_arguments')
 assert.equal((await invoke('payout.read', { payoutId: 'po_1' }, await token('sales:export'), 403)).error.data.code, 'insufficient_scope')
 assert.equal(seen.length, calls, 'a refused call never reaches Stripe')
}
