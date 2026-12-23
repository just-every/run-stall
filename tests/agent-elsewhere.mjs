// The last piece, wanted here and in another place: one count, and one buyer who does not get it.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { deliverWebhook, purchase } from './api/network.mjs'

const write = args => ({ ...args, idempotency_key: randomUUID() })

export async function checkSoldElsewhere({ shop, stock, edge, secret, sku, product, invoke, run, token }) {
 await run('catalog.publish', write(await run('catalog.prepare', product)))
 const agent = await token('stock:elsewhere work:read')
 const sale = (reference, more = {}) => ({ place: 'Etsy', reference, items: [{ sku, quantity: 1 }], ...more })
 const tell = async (...given) => run('sale.elsewhere', write(sale(...given)), agent)
 const refused = async (...given) => (await invoke('sale.elsewhere', write(sale(...given)), agent)).result._meta['com.runeditrun/error']?.code
 const row = async id => (await shop.api('/api/stall/orders')).orders.find(order => order.id === id)
 const minute = async () => assert.equal((await (await shop.mf.getWorker()).scheduled({ scheduledTime: new Date(), cron: '* * * * *' })).outcome, 'ok')
 const one = { skus: [sku], quantities: [1] }

 // It sold on Etsy while a buyer here is still at the payment. That sale is made, so it counts, and nothing is left for any place.
 stock.setAvailable(sku, '1')
 const late = await purchase(shop, edge, { ...one, email: 'late@example.test' })
 const [first, twin] = await Promise.all([tell('3344556677'), tell('3344556677')])
 for (const answer of [first, twin]) assert.deepEqual([answer.status, answer.items], ['set_aside', [{ sku, quantity: 1, left: 0 }]])
 assert.equal([...stock.orders.values()].length, 1)
 stock.setAvailable(sku, '0')
 // The buyer pays all the same. One refund of everything waits for a person, and the agent sees one step for it.
 await deliverWebhook(shop, secret, edge.pay(late.session.id))
 const short = await row(late.orderId)
 assert.deepEqual([short.status, short.refunds.map(({ status, amountCents }) => [status, amountCents])], ['shortfall', [['draft', short.totalCents]]])
 const list = await run('work.list', {}, agent)
 assert.deepEqual(list.steps.map(step => [step.do, step.orderId, step.amountCents]), [['resolve_shortfall', late.orderId, short.totalCents]])
 assert.deepEqual([list.stock.elsewhere.places, list.stock.elsewhere.notSent, list.stock.elsewhere.show.map(item => item.available)], [['Etsy'], ['Etsy 3344556677'], [0]])
 assert.equal((await tell('3344556677', { sent: true })).status, 'sent')

 // Paid here while Pier is silent: Pier still counts the piece as free, and the sale on Etsy may not take it.
 stock.setAvailable(sku, '1')
 const paid = await purchase(shop, edge, { ...one, email: 'paid@example.test' })
 stock.silent = true
 await deliverWebhook(shop, secret, edge.pay(paid.session.id))
 stock.silent = false
 assert.equal((await row(paid.orderId)).status, 'paid')
 assert.equal(await refused('3344556678'), 'elsewhere_sold_out')
 await minute()
 assert.equal((await row(paid.orderId)).status, 'reserved')

 // A person, or an agent with Pier's own tools, entered this sale in Pier. It is not taken off a second time.
 stock.setAvailable(sku, '5')
 stock.orders.set('desk', { id: 'desk', customerId: 'etsy', customerPO: 'ETSY  9988776655', lines: [{ id: 'desk-0', itemId: stock.items[0].id, quantity: '1', reserved: '1', dispatched: '0', cancelled: '0' }] })
 assert.equal(await refused('9988776655'), 'elsewhere_in_pier')
 // Another customer's order that carries the bare number is no reason to leave a sold piece on the shelf.
 stock.orders.set('trade', { ...stock.orders.get('desk'), id: 'trade', customerPO: '1001' })
 assert.equal((await tell('1001')).status, 'set_aside')
 stock.orders.get('desk').lines[0].cancelled = '1'
 assert.equal((await tell('9988776655')).alreadyRecorded, false)
}
