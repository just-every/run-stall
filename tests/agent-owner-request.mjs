// A held call about money reaches the owner, proved on the built Worker: the agent gets the reference for
// the Business, the Business reads what the owner must see, and the owner's answer comes back.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { accessToken, signJws } from '../src/modules/agent-door/conformance/crypto.mjs'
import { deliverWebhook, purchase } from './api/network.mjs'

const write = args => ({ ...args, idempotency_key: randomUUID() })

export async function checkOwnerRequest({ shop, edge, secret, sku, context, product, run, policy, invoke }) {
 const { idempotency_key: _key, ...terms } = product
 const listed = await run('catalog.publish', write(await run('catalog.prepare', write(terms))))
 const bought = await purchase(shop, edge, { skus: [sku], quantities: [2], email: 'maya@example.test' })
 await deliverWebhook(shop, secret, edge.pay(bought.session.id))
 const order = async () => (await shop.api('/api/stall/orders')).orders.find(row => row.id === bought.orderId)
 const packed = await shop.command('shipment.prepare', { orderId: bought.orderId, revision: (await order()).revision, reference: 'Sent', lines: [{ sku, quantity: 2 }] })
 await shop.command('shipment.approve', { orderId: bought.orderId, revision: packed.revision })
 const { revision } = await order(), number = bought.orderId.slice(0, 8)

 const held = { do: 'approval', approver: ['sponsor'], wait: 'P30D' }
 await policy([{ id: 'work', class: 'standard', ...held }, { id: 'public', class: 'external', ...held }])
 const call = async (name, args) => (await invoke(name, args, await accessToken(context))).result
 async function ask(name, args) {
  const input = write(args), error = (await call(name, input))._meta['com.runeditrun/error']
  assert.equal(error.code, 'approval_required')
  const { tool, arguments: reference } = error.business_request
  assert.deepEqual([tool, reference.tool, reference.id, reference.business, reference.owner], ['native_approval.reference', 'stall.' + name, error.approval.id, context.business, context.person.sub])
  const read = async () => {
   const iat = Math.floor(Date.now() / 1000), { signer } = context
   const pull = await signJws(signer.privateKey, signer.kid, 'rer-native-approval-read+jwt', { v: 1, iss: signer.issuer, aud: shop.origin, sub: signer.installationId, jti: randomUUID(), iat, exp: iat + 60,
    business: reference.business, manager: reference.actor, owner: reference.owner, approval: reference.id, decision: reference.decision })
   const answer = await shop.api('/api/rer/native-approval-read', { pull }, { as: '', headers: { 'Rer-Business-Today': 'v1' } })
   // The recorded amount is written with a no-break space.
   return { ...answer, ask: { ...answer.ask, lines: answer.ask?.lines.map(line => line.replaceAll('\u00a0', ' ')) } }
  }
  const path = '/agents/api/approvals/' + reference.id, { approval } = await shop.api(path)
  const answer = async (action, reason) => (await shop.api(path + '/' + action, { revision: approval.revision, summary_sha256: approval.summary_sha256, ...(reason ? { reason } : {}) })).approval.state
  return { read, answer, repeat: () => call(name, input) }
 }
 const buyer = { subject: `Order ${number}, Test Customer`, to: ['maya@example.test'] }
 const refund = { orderId: bought.orderId, revision, lines: [{ sku, quantity: 1 }], reason: 'One cup arrived broken' }

 const declined = await ask('refund.prepare', refund)
 assert.deepEqual((await declined.read()).ask, { title: 'Draft a refund', ...buyer, lines: [
  'A yes drafts this refund. No money moves until a person approves it in Stall.', 'Refund 1 × Blue cup, MUG-BLUE',
  'Reason: One cup arrived broken', 'Paid for the order: USD 49.00', 'Amount: USD 24.50'] })
 assert.equal(await declined.answer('reject', 'Send a new cup instead.'), 'rejected')
 const told = (await declined.repeat())._meta['com.runeditrun/error']
 assert.deepEqual([told.code, told.reason, (await declined.read()).state], ['approval_rejected', 'Send a new cup instead.', 'rejected'])
 assert.deepEqual((await order()).refunds, [])

 const accepted = await ask('refund.prepare', refund)
 await Promise.all([accepted.answer('approve'), accepted.answer('approve')])
 const [first, second] = [await accepted.repeat(), await accepted.repeat()]
 assert.deepEqual(second.structuredContent, first.structuredContent)
 assert.deepEqual((await order()).refunds.map(({ id, status, amountCents }) => [id, status, amountCents]), [[first.structuredContent.refundId, 'draft', 2450]])
 assert.equal(edge.refunds.size, 0)

 const price = await ask('catalog.prepare', { ...terms, revision: listed.revision, unitCents: 1900 })
 assert.deepEqual((await price.read()).ask, { title: 'Draft a new product, price or description', subject: 'Blue cup, MUG-BLUE', lines: [
  'A yes only drafts this. Shoppers see it after a separate request to publish.', 'Price: USD 24.50 now, USD 19.00 after', 'The description stays the same'] })
 assert.equal(await price.answer('approve'), 'executed')
 const published = await ask('catalog.publish', { sku, revision: (await price.repeat()).structuredContent.revision })
 assert.deepEqual((await published.read()).ask.lines, ['Shoppers see this change at once.', 'Price: USD 24.50 now, USD 19.00 after', 'The description stays the same'])
 const charge = await ask('shipping.set', { revision: 'unsaved', shippingCents: 750 })
 assert.deepEqual((await charge.read()).ask.lines, ['New orders pay this shipping charge at once.', 'Each order: USD 0.00 now, USD 7.50 after'])

 // A sale made in another place says what leaves the shelf, by the names the owner knows.
 const elsewhere = await ask('sale.elsewhere', { place: 'Etsy', reference: '3344556677', items: [{ sku, quantity: 1 }, { sku: 'ONLY-ETSY', quantity: 2 }] })
 assert.deepEqual((await elsewhere.read()).ask, { title: 'Take a sale made in another place off the shelf', subject: 'Sold at Etsy, 3344556677', lines: [
  'A yes takes these goods off the shelf in Pier, so nobody can buy them here. The sale stays out of this shop’s orders and figures.',
  '1 × Blue cup, MUG-BLUE', '2 × ONLY-ETSY', 'The goods still have to be sent.', 'Until you answer, this shop goes on selling them.'] })
 const priced = await ask('sale.elsewhere', { place: 'Etsy', reference: '3344556678', items: [{ sku, quantity: 1, paidCents: 3000 }], shippingCents: 450, refundedCents: 100, sent: true })
 assert.deepEqual((await priced.read()).ask.lines.slice(1, -2), ['1 × Blue cup, MUG-BLUE, sold for USD 30.00', 'Postage the buyer paid: USD 4.50', 'Given back to the buyer so far: USD 1.00',
  'These amounts go to your books as the income of this sale. No money moves. They cannot be changed here afterwards.'])
 const income = await ask('sale.income', { place: 'Etsy', reference: '3344556677', items: [{ sku, paidCents: 2200 }], shippingCents: 450, currency: 'AUD' })
 assert.deepEqual((await income.read()).ask, { title: 'State what a buyer paid in another place', subject: 'Sold at Etsy, 3344556677', lines: [
  'A yes records what the buyer paid or got back for a sale made in another place. The stock stays as it is.', 'Blue cup, MUG-BLUE, sold for AUD 22.00', 'Postage the buyer paid: AUD 4.50',
  'These amounts go to your books as the income of this sale. No money moves. They cannot be changed here afterwards.'] })

 // The tools for stops and sales tax ask in the same way, and the owner reads what the agent would learn or change.
 const nothing = 'Nothing changes in Stall.', asked = async (name, args) => (await (await ask(name, args)).read()).ask
 assert.deepEqual(await asked('stops.read', {}), { title: 'Read who said stop', lines: ['The agent reads the email address of every person who said stop, with the day and where they said it.', nothing] })
 assert.deepEqual(await asked('tax.inspect', {}), { title: 'See what live sales tax still needs', lines: [
  'The agent reads what live sales tax still needs: your Stripe Tax setup, ship-from address and tax codes, and the paid orders whose tax is open.', 'Nothing changes in Stall or Stripe.'] })
 assert.deepEqual(await asked('tax.report', { from: '2026-10-01', to: '2026-10-31' }), { title: 'Report sales tax by state and month', lines: [
  'The agent reads the sales, shipping and sales tax of each month and state. It sees no customer and no order.', 'From 2026-10-01 to 2026-10-31', 'Nothing changes, and nothing is filed or paid.'] })
 assert.deepEqual(await asked('tax.prepare', { revision: 'unsaved', taxCodes: [{ sku, taxCode: 'txcd_99999999' }] }), { title: 'Prepare the sales tax settings', lines: [
  'Save tax settings. Taxed sales stay off until the owner turns them on in Settings.', `${sku} (Blue cup): Stripe tax code txcd_99999999`] })
 const stops = await ask('stops.take', { stops: [{ email: '"Maya" <Maya@Example.test>', at: '2026-02-01', said_to: 'A phone call' }, { email: 'nobody', at: '2026-02-01', said_to: 'A phone call' }], since: '' })
 assert.deepEqual((await stops.read()).ask, { title: 'Take stops said elsewhere', lines: ['From now on Stall sends no marketing mail to this person. Mail about their own orders still goes.',
  'maya@example.test said stop on 2026-02-01: A phone call', 'Left out, because the address, the day or the place is missing: 1', 'In the same answer, the agent reads who else said stop since its last call.'] })
 // No yes could send this order again, so the owner is not asked.
 const refused = (await call('shipment.dispatch', write({ orderId: bought.orderId, revision: (await order()).revision })))._meta['com.runeditrun/error']
 assert.notEqual(refused.code, 'approval_required')

 // A customer who is erased leaves the requests that name them too, and none of those can run any more.
 const waiting = await ask('refund.prepare', { ...refund, revision: (await order()).revision })
 await shop.command('customer.erase', { email: 'maya@example.test', confirm: 'ERASE' })
 assert.equal((await waiting.repeat())._meta['com.runeditrun/error'].code, 'subject_erased')
 const { results } = await shop.db.prepare('SELECT saved,result FROM agent_door_approvals').all()
 assert.ok(!JSON.stringify(results).includes('maya@example.test'))
}
