// A partner is owed for goods its code sold. Real checkouts on the built Worker carry
// the codes; one refund and the partner's own purchase must reach the programme too.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { deliverWebhook } from './api/network.mjs'

const write = args => ({ ...args, idempotency_key: randomUUID() })
const refusal = answer => answer.result._meta['com.runeditrun/error']?.code

export async function checkCodeSales({ shop, edge, sku, secret, invoke, run, token, product, policy }) {
 await run('catalog.publish', write(await run('catalog.prepare', product)))
 await shop.command('shipping.configure', { shippingCents: 600 })
 for (const code of ['HARBOUR5', 'RIDGE5', 'QUIET5']) await shop.api('/api/stall/promotions', {
  code, startsAt: new Date(Date.now() - 60_000).toISOString(), endsAt: new Date(Date.now() + 864e5).toISOString(),
  minimumBasketCents: 0, maxUsesPerCustomer: 10, maxTotalUses: 10, maxShippingDiscountCents: 100_000,
  rule: { method: 'code', type: 'order', valueType: 'percentage', value: 500 },
 })
 const buy = async (customerEmail, quantity, promotionCode) => {
  const goods = 2450 * quantity
  const { orderId } = await shop.api('/api/stall/checkout', { customerEmail, lines: [{ sku, quantity }], idempotencyKey: randomUUID(),
   ...(promotionCode ? { promotionCode } : {}), expectedTotalCents: goods - (promotionCode ? Math.floor(goods * 0.05) : 0) + 600 }, { as: '' })
  const session = [...edge.sessions.values()].find(session => session.client_reference_id === orderId)
  await deliverWebhook(shop, secret, edge.pay(session.id))
  return orderId
 }
 const order = async id => (await shop.api('/api/stall/orders')).orders.find(row => row.id === id)
 const pat = await buy('pat@example.test', 2, 'harbour5'), own = await buy('partner@harbour.example.test', 1, 'HARBOUR5')
 const other = await buy('Pat@example.test', 1, 'RIDGE5')
 await buy('nobody@example.test', 1)

 const bearer = await token('sales:codes')
 const read = (args = {}) => run('sales.by_code', args, bearer)
 const harbour = { code: 'harbour5', partnerEmails: ['Partner@Harbour.example.test'] }
 const all = { codes: [harbour, { code: 'RIDGE5' }, { code: 'QUIET5' }, { code: 'MISSPELT5' }] }
 const first = await read(all), sales = Object.fromEntries(first.sales.map(sale => [sale.id, sale]))
 assert.deepEqual(Object.keys(sales).sort(), [pat, own, other].sort(), 'an order without a partner code is not a partner sale')
 const paid = await order(pat)
 assert.deepEqual(sales[pat], { id: pat, codes: ['HARBOUR5'], occurredAt: paid.payment.paidAt, mode: 'live', currency: 'USD', cents: 4655, tax: null,
  buyer: sales[pat].buyer, ownPurchase: false }, 'goods after the discount, without postage')
 assert.deepEqual([sales[own].cents, sales[own].ownPurchase], [2328, true])
 assert.deepEqual([sales[other].codes, sales[other].ownPurchase], [['RIDGE5'], null], 'nobody said who this partner is')
 assert.match(sales[pat].buyer, /^[0-9a-f]{32}$/)
 assert.equal(sales[other].buyer, sales[pat].buyer, 'one mailbox is one customer')
 assert.notEqual(sales[own].buyer, sales[pat].buyer)
 assert.deepEqual([first.refunds, first.leftOut, first.unknownCodes, first.next], [[], [], ['MISSPELT5'], null])
 assert.deepEqual((await read({ codes: [{ code: 'QUIET5' }] })).unknownCodes, [], 'an unused code is known')
 assert.doesNotMatch(JSON.stringify(first), /@|Pat|Test Customer|Lane/)

 // One item sent back, then postage and goodwill, each approved by a person.
 await shop.command('shipment.prepare', { orderId: pat, revision: paid.revision, reference: 'Sent', lines: [{ sku, quantity: 2 }] })
 await shop.command('shipment.approve', { orderId: pat, revision: (await order(pat)).revision })
 for (const input of [{ kind: 'lines', lines: [{ sku, quantity: 1 }] }, { kind: 'shipping', amountCents: 200 }, { kind: 'goodwill', amountCents: 300 }]) {
  const drafted = await shop.command('refund.prepare', { orderId: pat, revision: (await order(pat)).revision, reason: 'Pat was unhappy', ...input })
  if (input.kind === 'lines') assert.deepEqual((await read(all)).refunds, [], 'a draft is no refund')
  await shop.command('refund.approve', { orderId: pat, revision: (await order(pat)).revision, refundId: drafted.refunds.at(-1).id })
 }
 const after = await read(all), { refunds } = await order(pat)
 assert.deepEqual(after.sales, first.sales, 'a refund never rewrites its sale')
 assert.deepEqual(after.refunds.map(({ id, saleId, reason, cents, codes }) => ({ id, saleId, reason, cents, codes })).sort((a, b) => b.cents - a.cents), [
  { id: refunds[0].id, saleId: pat, reason: 'items', cents: 2328, codes: ['HARBOUR5'] },
  { id: refunds[2].id, saleId: pat, reason: 'goodwill', cents: 300, codes: ['HARBOUR5'] },
 ], 'postage alone does not lower a commission')

 for (const args of [{}, { codes: [] }, { codes: ['HARBOUR5'] }, { codes: [{ code: 'A,B' }] }, { codes: [harbour, { code: 'HARBOUR5' }] }, { ...all, from: '2026-05-06', to: '2026-05-05' }])
  assert.equal(refusal(await invoke('sales.by_code', args, bearer)), 'invalid_arguments', JSON.stringify(args))
 // The bookkeeping grant given before this read existed does not open it.
 assert.equal((await invoke('sales.by_code', all, await token('sales:export'), 403)).error.data.code, 'insufficient_scope')
 await policy([{ id: 'hold', class: 'standard', do: 'blocked' }])
 assert.equal(refusal(await invoke('sales.by_code', all, bearer)), 'policy_blocked')
}
