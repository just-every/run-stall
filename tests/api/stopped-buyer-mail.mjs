// Every mail about an order reaches a buyer who told the company to stop writing. Each one names itself, or the relay would take it for a letter.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { deliverWebhook } from './network.mjs'

export const cups = ['CUP-S', 'CUP-L']

/** Buys and lives through each event that writes to a buyer. `sent` is what the relay was given. */
export async function checkStoppedBuyerMail({ shop, edge, secret, sent, email }) {
 const from = sent.length, orderOf = async id => (await shop.api('/api/stall/state')).orders.find(order => order.id === id)
 await shop.command('product.prepare', { sku: 'CUP', name: 'Cup', description: 'Hand thrown', unitCents: 2450, active: true,
  details: { options: [{ name: 'Size', values: ['Small', 'Large'] }], variants: [{ sku: 'CUP-S', options: { Size: 'Small' } }, { sku: 'CUP-L', options: { Size: 'Large' } }] } })
 await shop.command('product.approve', { sku: 'CUP', revision: (await shop.api('/api/stall/state')).products.find(product => product.id === 'CUP').revision })
 await shop.command('shipping.place', { kind: 'pickup', value: { name: 'Studio', address: '1 Main St, Austin TX', hours: 'Sat 10–4', instructions: 'Ring the bell' } })
 await shop.command('return.policy.save', { revision: null, windowDays: 30, condition: 'Unused', returnShipping: 'The shop pays', finalSaleSkus: [], exchanges: true })
 const buy = async (quantity, service = 'standard') => {
  const { orderId } = await shop.api('/api/stall/checkout', { customerEmail: email, lines: [{ sku: 'CUP-S', quantity }], idempotencyKey: randomUUID(), shipping: { service, postalCode: '78702' } }, { as: '' })
  const session = [...edge.sessions.values()].find(entry => entry.client_reference_id === orderId)
  assert.equal((await deliverWebhook(shop, secret, edge.pay(session.id))).response.status, 200)
  return orderOf(orderId)
 }
 const refund = draft => shop.command('refund.approve', { orderId: draft.id, revision: draft.revision, refundId: draft.refunds.at(-1).id })

 // A parcel with a number the owner typed, one told by hand, and then a return, an exchange and a refund.
 let parcel = await buy(3)
 for (const [quantity, tracking] of [[2, { trackingCode: '9400100000000000000001' }], [1, undefined]]) {
  parcel = await shop.command('shipment.prepare', { orderId: parcel.id, revision: parcel.revision, reference: 'Parcel of ' + quantity, lines: [{ sku: 'CUP-S', quantity }], ...(tracking ? { tracking } : {}) })
  await shop.command('shipment.approve', { orderId: parcel.id, revision: parcel.revision })
  parcel = await orderOf(parcel.id)
 }
 const quiet = parcel.shipment.dispatches.find(dispatch => !dispatch.trackingNotice)
 await shop.command('order.mail.send', { orderId: parcel.id, revision: parcel.revision, notice: 'tracking', dispatchId: quiet.id })
 const as = await shop.signIn(email)
 for (const kind of ['return', 'exchange']) {
  const { case: asked } = await shop.api('/api/stall/returns/requests', { orderId: parcel.id, kind, lines: [{ sku: 'CUP-S', quantity: 1, reason: 'wrong_size', ...(kind === 'exchange' ? { toSku: 'CUP-L' } : {}) }] }, { as, status: 201 })
  const { revision } = (await shop.api('/api/stall/returns')).cases.find(entry => entry.id === asked.id)
  await shop.command('return.decide', { caseId: asked.id, revision, decision: 'accept', explanation: 'Send it back.' })
 }
 await refund(await shop.command('refund.prepare', { orderId: parcel.id, revision: (await orderOf(parcel.id)).revision, lines: [{ sku: 'CUP-S', quantity: 1 }], reason: 'Broken on arrival' }))

 const unsent = await buy(1)
 await refund(await shop.command('order.cancel', { orderId: unsent.id, revision: unsent.revision, reason: 'The last cup broke.' }))
 const collected = await buy(1, 'pickup')
 await shop.command('pickup.ready', { orderId: collected.id, revision: collected.revision })
 await shop.api('/api/stall/guest-order/mail', { email }, { as: '', status: 202 })

 const mails = sent.slice(from), told = mails.filter(mail => mail.to === email && mail.kind !== 'auth')
 assert.deepEqual(told.map(mail => `${mail.kind}: ${mail.subject}`).sort(), [
  'Track your shipment', 'Your order is on its way', 'Your return is accepted', 'Your exchange is accepted', 'Your refund',
  'Your order is canceled', 'Your order is ready for pickup', 'Your order', ...Array(3).fill('Your order is confirmed'),
 ].map(subject => 'transactional: ' + subject).sort())
 assert.equal(mails.filter(mail => mail.to === 'owner@example.test' && mail.kind === 'transactional' && mail.subject.startsWith('New order')).length, 3)
}
