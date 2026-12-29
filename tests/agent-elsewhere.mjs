// The last piece, wanted here and in another place: one count, and one buyer who does not get it.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { deliverWebhook, purchase } from './api/network.mjs'

const write = args => ({ ...args, idempotency_key: randomUUID() })

function definiteRefusal({ result }) {
 const error = result._meta['com.runeditrun/error']
 assert.equal(error.uncertain, undefined)
 return error.code
}

export async function checkSoldElsewhere({ shop, stock, edge, secret, sku, product, invoke, run, token }) {
 await run('catalog.publish', write(await run('catalog.prepare', product)))
 const agent = await token('stock:elsewhere work:read')
 const sale = (reference, more = {}) => ({ place: 'Etsy', reference, items: [{ sku, quantity: 1 }], ...more })
 const tell = async (...given) => run('sale.elsewhere', write(sale(...given)), agent)
 const refused = async (...given) => definiteRefusal(await invoke('sale.elsewhere', write(sale(...given)), agent))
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
 await checkIncome({ stock, edge, sku, run, invoke, token })
}

/** What the buyer paid there reaches Pier with the order and the books through the export, once. Nobody guesses a missing amount. */
async function checkIncome({ stock, edge, sku, run, invoke, token }) {
 stock.setAvailable(sku, '50')
 const agent = await token('stock:elsewhere income:elsewhere'), shelf = await token('stock:elsewhere'), money = await token('income:elsewhere'), books = await token('sales:export')
 const sale = (reference, item, more) => write({ place: 'Etsy', reference, items: [{ sku, quantity: 1, ...item }], ...more })
 const tell = (reference, item = {}, more = {}, key = agent) => run('sale.elsewhere', sale(reference, item, more), key)
 const refused = async (...given) => definiteRefusal(await invoke('sale.elsewhere', sale(...given), agent))
 const say = (reference, more) => write({ place: 'Etsy', reference, ...more }), state = (...given) => run('sale.income', say(...given), money)
 const read = async () => {
  const { sales, refunds, leftOut } = await run('sales.export', {}, books), about = reference => leftOut.filter(entry => entry.reason.startsWith(`Etsy ${reference}: `))
  return { refunds, about, of: reference => sales.filter(entry => entry.payment.reference === reference) }
 }
 const inPier = lines => [...stock.orders.values()].at(-1).lines.map(({ quantity, price }) => [quantity, price]).slice(0, lines)

 // Three for 50.00 and 4.50 postage. Pier gets a price that adds up, and the export the whole sale under one number.
 const amounts = [{ quantity: 3, paidCents: 5000 }, { shippingCents: 450 }], [first, twin] = await Promise.all([tell('70010001', ...amounts), tell('70010001', ...amounts)])
 assert.deepEqual(twin.income, first.income)
 assert.deepEqual([first.income.recorded, first.income.goodsCents, first.income.shippingCents, first.income.pierGoodsCents], [true, 5000, 450, 5000])
 assert.deepEqual(inPier(), [['1', '16.66'], ['2', '16.67']])
 assert.deepEqual((await tell('70010001', ...amounts)).income, first.income)
 assert.equal((await tell('70010001', { quantity: 3 }, { sent: true })).status, 'sent')
 const [listed, ...twice] = (await read()).of('70010001')
 assert.equal(twice.length, 0)
 assert.deepEqual([listed.total, listed.currency, listed.payment.provider, listed.date, listed.number], [5450, 'USD', 'other', first.income.date, listed.id.slice(0, 18)])
 assert.deepEqual(listed.lines, [{ kind: 'goods', description: `${sku}, sold at Etsy`, quantity: 3, gross: 5000, tax: null, taxRate: null },
  { kind: 'shipping', description: 'Postage, Etsy', quantity: 1, gross: 450, tax: null, taxRate: null }])
 // Another amount never replaces one the books may have, and half of the amounts is none.
 for (const other of [[{ quantity: 3, paidCents: 4900 }], [{ quantity: 3, paidCents: 5000 }, { shippingCents: 0 }]]) assert.equal(await refused('70010001', ...other), 'elsewhere_amount')
 assert.equal(await refused('70010002', {}, { items: [{ sku, quantity: 1, paidCents: 100 }, { sku, quantity: 1 }] }), 'elsewhere_amount')
 assert.equal(await refused('70010002', {}, { shippingCents: 450 }), 'elsewhere_amount')
 assert.equal(await refused('70010002', {}, { refundedCents: 100 }), 'elsewhere_amount')
 assert.deepEqual((await read()).about('70010002'), [])

 // Recorded without an amount, as every older version did. The export names it until somebody says what was paid.
 const bare = await tell('70010003', {}, { sent: true })
 assert.deepEqual([bare.income.recorded, bare.income.goodsCents], [false, undefined])
 assert.match(bare.income.next, /state it with stall\.sale\.income/)
 assert.deepEqual(inPier(), [['1', undefined]])
 let now = await read()
 assert.deepEqual([now.of('70010003'), now.about('70010003').map(entry => entry.kind)], [[], ['sale']])
 // The grant that takes goods off the shelf neither states nor reads money, and goes on without it. The other one moves no goods.
 for (const amounts of [{ shippingCents: 450 }, { refundedCents: 100 }, { currency: 'AUD' }, { items: [{ sku, quantity: 1, paidCents: 2200 }] }])
  assert.equal(definiteRefusal(await invoke('sale.elsewhere', sale('70010003', {}, amounts), shelf)), 'insufficient_scope')
 for (const [name, args, key] of [['sale.income', say('70010003', { refundedCents: 0 }), shelf], ['sale.elsewhere', sale('70010003'), money]]) await invoke(name, args, key, 403)
 const orders = stock.orders.size
 assert.equal(definiteRefusal(await invoke('sale.income', say('70010099', { items: [{ sku, paidCents: 1 }] }), money)), 'elsewhere_unknown')
 for (const items of [[{ sku: 'NO-SUCH', paidCents: 1 }], [{ sku, paidCents: 1 }, { sku, paidCents: 1 }]]) assert.equal(definiteRefusal(await invoke('sale.income', say('70010003', { items }), money)), 'elsewhere_different')
 const late = await state('70010003', { items: [{ sku, paidCents: 2200 }] })
 assert.deepEqual([late.income.recorded, late.income.goodsCents, late.income.date, stock.orders.size], [true, 2200, bare.income.date, orders])
 const seen = (await tell('70010003', {}, {}, shelf)).income
 assert.deepEqual(Object.keys(seen).sort(), ['currency', 'date', 'next', 'parcels', 'recorded'])
 assert.doesNotMatch(seen.next, /\d/)
 now = await read()
 assert.deepEqual([now.of('70010003').map(entry => entry.total), now.about('70010003')], [[2200], []])

 // Paid in another currency: nothing is converted, Pier gets no amount, and the answer names the price that Pier may enter instead.
 const aud = [{ paidCents: 2200 }, { currency: 'AUD', shippingCents: 450 }]
 assert.equal((await tell('70010007', ...aud)).income.currency, 'AUD')
 const [mine] = [...stock.orders.values()].at(-1).lines
 assert.equal(mine.price, undefined)
 mine.price = '24.50'
 const { income: warned } = await tell('70010007', ...aud)
 assert.deepEqual([warned.goodsCents, warned.pierGoodsCents, warned.pierCurrency], [2200, 2450, 'USD'])
 assert.match(warned.next, /this sale is in AUD.*USD 24\.50.*without a warning.*“Your order Etsy 70010007”/)
 mine.price = null
 assert.match((await tell('70010007', ...aud)).income.next, /Do not type the AUD amount in Pier/)
 assert.equal(await refused('70010007', { paidCents: 2200 }, { shippingCents: 450 }), 'elsewhere_amount')
 assert.deepEqual((await read()).of('70010007').map(entry => [entry.currency, entry.total]), [['AUD', 2650]])

 // One order, two parcels: the second leaves too, once, though the call is the same.
 await tell('70010008', { quantity: 3 })
 const [line] = [...stock.orders.values()].at(-1).lines, parcels = async () => { const { status, income } = await tell('70010008', { quantity: 3 }, { sent: true }); return [status, income.parcels] }
 line.reserved = '1'
 assert.deepEqual(await parcels(), ['short', 1])
 line.reserved = '1'
 assert.deepEqual(await parcels(), ['short', 2])
 line.reserved = '1'
 for (const _call of [1, 2]) assert.deepEqual(await parcels(), ['sent', 3])

 // Pier's answer is lost. It is asked again for the same order, with the amount or without it as at first.
 for (const [reference, before, after, price] of [['70010004', {}, { paidCents: 2100 }, undefined], ['70010005', { paidCents: 2600 }, {}, '26.00']]) {
  const orders = stock.orders.size, commands = edge.pierCalls.length
  stock.loseNext = true
  const { result } = await invoke('sale.elsewhere', sale(reference, before), agent)
  assert.equal(result.isError, true)
  const error = result._meta['com.runeditrun/error']
  assert.deepEqual(JSON.parse(result.content[0].text), { ...error, message: 'Pier returned HTTP 503. Check this order in Pier before reconciling.' })
  assert.deepEqual([error.code, error.uncertain], ['pier_refused', true])
  assert.match(error.next, /Do not resubmit.*original sale in Pier.*place and order number.*stall\.sales\.export.*leftOut/)
  assert.equal(stock.orders.size, orders + 1)
  assert.match((await read()).about(reference)[0].reason, /Pier has not confirmed this sale/)
  assert.equal(edge.pierCalls.length, commands + 1)
  const again = await tell(reference, after)
  assert.deepEqual([again.income.goodsCents, stock.orders.size, inPier()], [after.paidCents ?? before.paidCents, orders + 1, [['1', price]]])
 }

 // Money that went back is one total. The same total twice is one refund, and it can neither shrink nor pass the sale.
 const back = refundedCents => state('70010001', { refundedCents })
 assert.deepEqual((await Promise.all([back(500), back(500)])).map(answer => answer.income.refundedCents), [500, 500])
 assert.equal((await back(1200)).income.refundedCents, 1200)
 for (const cents of [1199, 5451]) assert.equal(await refused('70010001', { quantity: 3 }, { refundedCents: cents }), 'elsewhere_refund')
 now = await read()
 assert.deepEqual(now.refunds.filter(entry => entry.saleId === listed.id).map(({ saleNumber, total, reason }) => [saleNumber, total, reason]), [[listed.number, 500, 'given back in another place'], [listed.number, 700, 'given back in another place']])
 // A person cancels a sale in Pier. The export says what is missing until the agent has said what went back.
 await tell('70010006', { paidCents: 2300 })
 const canceled = [...stock.orders.values()].at(-1)
 Object.assign(canceled, { cancelledAt: new Date().toISOString() }); Object.assign(canceled.lines[0], { cancelled: '1', reserved: '0' })
 assert.deepEqual((await read()).about('70010006').map(entry => entry.kind), ['refund'])
 assert.deepEqual([(await tell('70010006', {}, { refundedCents: 2300 })).status, (await read()).about('70010006')], ['cancelled', []])
 // Without Pier nobody knows whether Pier enters a sale, so none goes to the books until it answers again.
 stock.silent = true
 now = await read()
 stock.silent = false
 assert.deepEqual([now.of('70010003').length, now.about('70010003').map(entry => entry.kind)], [0, ['sale']])
 await checkPierKeepsSales({ stock, sku, tell, state, read, shelf })
}

/** Pier from v0.1.12 on takes what the buyer paid beside the order and says who enters it. Either Pier or the export has a sale, never both. */
async function checkPierKeepsSales({ stock, sku, tell, state, read, shelf }) {
 const last = () => [...stock.orders.values()].at(-1), late = reference => state(reference, { items: [{ sku, paidCents: 2200 }] })
 const books = async reference => { const now = await read(); return [now.of(reference).map(sale => sale.total), now.about(reference).map(entry => entry.kind)] }
 // Sold while Pier was older: one sale waits there without an amount, one is in the books at Pier's list price.
 await tell('70020001')
 const waiting = last()
 await tell('70020002')
 Object.assign(last(), { posted: true }).lines[0].price = '24.50'
 stock.sales = { mayTellAmounts: false, enteredBy: 'pier' }

 // The owner has not let this shop state money in Pier. The goods leave the shelf all the same, and the answer says whose turn it is.
 const { income: held, status } = await tell('70020003', { quantity: 3, paidCents: 5000 }, { shippingCents: 450 }), order = last()
 assert.deepEqual([held.books, status, order.outsideSale.amounts], [{ enteredBy: 'pier', status: 'waiting', currency: null }, 'set_aside', null])
 stock.sales.mayTellAmounts = true
 const stockOnly = await tell('70020003', { quantity: 3 }, {}, shelf)
 assert.deepEqual([stockOnly.income.goodsCents, order.outsideSale.amounts], [undefined, null])
 const count = stock.orders.size, told = await tell('70020003', { quantity: 3 })
 assert.deepEqual([stock.orders.size, told.income.pierGoodsCents], [count, 5000])
 assert.deepEqual(order.outsideSale.amounts, { currency: 'USD', lines: [{ itemId: order.lines[0].itemId, paid: '50.00' }], postage: '4.50', goods: '50.00' })
 for (const refundedCents of [500, 500, 1200]) await state('70020003', { refundedCents })
 assert.deepEqual(order.outsideSale.refunds.map(({ id, amount }) => [id, amount]), [[`R-${order.outsideSale.id}-1`, '5.00'], [`R-${order.outsideSale.id}-2`, '7.00']])
 assert.deepEqual([await books('70020003'), (await read()).about('70020003')[0].id], [[[], ['sale']], order.outsideSale.id])

 // The amount told late reaches the sale that waits. The one in the books is the owner's to correct, once.
 await late('70020001')
 assert.equal(waiting.outsideSale.amounts.goods, '22.00')
 const posted = (await late('70020002')).income
 assert.deepEqual([posted.pierGoodsCents, posted.goodsCents, await books('70020002')], [2450, 2200, [[], ['sale']]])
 // Pier posts US dollars into US dollar books only. In others this sale waits, and the call and the export both name the currency that holds it.
 const inUsd = (stock.sales.bookCurrency = 'USD', (await tell('70020003', { quantity: 3 })).income)
 stock.sales.bookCurrency = 'AUD'
 const inAud = (await tell('70020003', { quantity: 3 })).income, reason = (await read()).about('70020003')[0].reason
 assert.deepEqual([inUsd.books.currency, inAud.books.currency, [inUsd.next, inAud.next, reason].map(text => /\bAUD\b/.test(text))], ['USD', 'AUD', [false, true, true]])
 delete stock.sales.bookCurrency
 // The owner has the export enter new sales. Those are listed there, and the earlier one still is not.
 stock.sales.enteredBy = 'stall-export'
 stock.sales.exportDays = [{ from: null, until: null }]
 assert.equal((await tell('70020004', { paidCents: 2300 })).income.books.enteredBy, 'stall-export')
 assert.deepEqual([await books('70020004'), await books('70020003')], [[[2300], []], [[], ['sale']]])
 stock.sales.enteredBy = 'pier'
 stock.sales.exportDays[0].until = last().createdAt.slice(0, 10)
 assert.deepEqual(await books('70020004'), [[2300], []])
 stock.sales.exportDays = []
 assert.deepEqual(await books('70020004'), [[], ['sale']])
 stock.sales = undefined
}
