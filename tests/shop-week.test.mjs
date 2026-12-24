// The week in examples/shop-week, worked by an agent that uses only the answers of
// its tools. SHOP_WEEK_TRACE=<file> writes every event, call and answer as JSON lines.
import assert from 'node:assert/strict'
import { appendFile, writeFile } from 'node:fs/promises'
import test from 'node:test'
import { openShopWeek, week } from './shop-week.mjs'

const trace = process.env.SHOP_WEEK_TRACE
const sum = values => values.reduce((total, value) => total + value, 0)

/** What the script alone says was sold, worked out without the shop. */
function expectedSales() {
 const { orders, priceChange, weekendOffer, shippingCents } = week, rank = text => ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(text.slice(0, 3)) + text.slice(3)
 const price = Object.fromEntries(week.products.map(p => [p.sku, p.unitCents]))
 const units = {}
 let gross = 0, discounts = 0
 for (const [time, , items] of orders) {
  const goods = sum(Object.entries(items).map(([sku, quantity]) => {
   units[sku] = (units[sku] ?? 0) + quantity
   return quantity * (sku === priceChange.sku && rank(time) >= rank(priceChange.at) ? priceChange.unitCents : price[sku])
  }))
  gross += goods
  if (rank(time) >= rank(weekendOffer.startsAt)) discounts += goods * weekendOffer.percent / 100
 }
 return { units, gross, discounts, shipping: orders.length * shippingCents }
}

test('An agent runs a shop for a week from its tools and tells the owner what sold, what is owed and what to restock', { timeout: 240_000 }, async t => {
 const lines = []
 if (trace) await writeFile(trace, '')
 const shop = await openShopWeek(entry => lines.push(JSON.stringify(entry) + '\n'))
 t.after(async () => { if (trace) await appendFile(trace, lines.join('')); await shop.close() })
 const { until, tool, owner, orderOf } = shop
 const work = () => tool('stall.work.list')
 const who = step => Object.keys(orderOf).find(name => orderOf[name] === step.orderId)
 const people = list => list.steps.filter(step => step.by === 'person').map(step => [step.do, who(step)])

 /** Makes every call the list offers, in its order, and returns the first list and what was sent. */
 async function morning(day) {
  await until(`${day} 09:00`)
  const list = await work(), sent = []
  assert.equal(list.total, list.steps.length)
  for (const step of list.steps.filter(step => step.by === 'agent')) {
   const answer = await tool(step.call.tool, step.call.arguments)
   assert.equal(answer.refused, undefined, `${step.do}: ${answer.message}`)
   if (step.do === 'dispatch') sent.push(who(step))
  }
  const after = await work()
  assert.deepEqual(after.steps.filter(step => step.by === 'agent'), [], 'nothing the agent may do is left')
  t.diagnostic(`${day}: first ${list.steps[0].do} (${who(list.steps[0])}), sent ${sent.length}, for a person ${JSON.stringify(people(after))}`)
  return { list, sent, after }
 }

 const monday = await morning('Mon')
 assert.deepEqual(monday.sent, ['Ada Finch', 'Ben Okoro'], 'the oldest order goes first')
 await morning('Tue')

 // A wrong address, reported the evening before. The order must not go out on the old one.
 const wednesday = await morning('Wed')
 assert.deepEqual([wednesday.list.steps[0].do, who(wednesday.list.steps[0])], ['read_message', week.wrongAddress.who])
 assert.ok(!wednesday.sent.includes(week.wrongAddress.who))
 assert.equal((await shop.order(week.wrongAddress.who)).status, 'reserved')
 assert.ok(!JSON.stringify(wednesday.list).includes(week.wrongAddress.message) && !JSON.stringify(wednesday.list).includes('@'))
 assert.deepEqual(wednesday.list.unpaidCheckouts.count, 1, 'the failed payment is neither work nor a sale')
 await owner.ship(week.wrongAddress.who, 'Relabelled to the corrected address')

 // The owner passes on a chipped bowl. The agent drafts the money, the owner approves it.
 const { chippedBowl, priceChange } = week
 const chipped = await tool('stall.order.read', { orderId: orderOf[chippedBowl.who] })
 const drafted = await tool('stall.refund.prepare', { orderId: chipped.orderId, revision: chipped.revision, amountCents: chippedBowl.refundCents, reason: chippedBowl.reason })
 assert.equal(drafted.status, 'draft')
 assert.deepEqual(people(await work()), [['finish_refund', chippedBowl.who]])
 await owner.approveRefund(chippedBowl.who)

 await until(priceChange.at)
 const scope = 'catalog:prepare catalog:publish', { sku, name, description } = week.products.find(p => p.sku === priceChange.sku)
 const listing = await tool('stall.catalog.inspect', { sku }, scope)
 const draft = await tool('stall.catalog.prepare', { sku, revision: listing.revision, name, description, unitCents: priceChange.unitCents }, scope)
 assert.equal((await tool('stall.catalog.publish', { sku, revision: draft.revision }, scope)).refused, undefined)
 shop.setPrice(sku, priceChange.unitCents)

 const thursday = await morning('Thu')
 const friday = await morning('Fri')
 // The last jug sold on Etsy while this buyer was paying. The refund waits for the owner on the same step.
 const soldOut = week.orders.filter(([, , items]) => items['JUG-SAND']).at(-1)[1], soldOutCents = (await shop.order(soldOut)).totalCents
 assert.equal(friday.after.steps.find(step => step.do === 'resolve_shortfall').amountCents, soldOutCents)
 assert.ok(friday.list.steps.every(step => !('test' in step)), 'orders paid with real money carry no test mark')
 const open = [['resolve_shortfall', soldOut], ['resolve_claim', week.lostParcel.who]]
 assert.deepEqual(people(thursday.after), open)
 // The agent accepted the return on Friday. The customer knows it only once a person sends the mail.
 assert.deepEqual(people(friday.after), [...open, ['tell_customer', week.return.who]])
 assert.equal(friday.list.steps.filter(step => step.do === 'accept_return').length, 1)

 // The goods come back on Friday afternoon, the owner inspects them and records postage.
 await until('Fri 15:30')
 const refund = (await work()).steps.find(step => step.do === 'prepare_refund')
 assert.equal(who(refund), week.return.who)
 assert.equal((await tool(refund.call.tool, refund.call.arguments)).amountCents, week.products.find(p => p.sku === week.return.sku).unitCents)
 await owner.recordPostage()

 // Friday's report to the owner.
 await until(week.report)
 const today = new Intl.DateTimeFormat('en-CA', { timeZone: week.timeZone }), report = await work()
 const to = today.format(new Date(report.observedAt)), from = today.format(new Date(Date.parse(report.observedAt) - 4 * 86_400_000))
 const [sales] = (await tool('stall.sales.reconcile', { from, to })).currencies
 const expected = expectedSales(), shipped = (await shop.state()).orders.filter(order => order.status === 'shipped').length
 const net = expected.gross - expected.discounts + expected.shipping - chippedBowl.refundCents
 assert.equal(sales.paidOrders, week.orders.length)
 assert.deepEqual(Object.fromEntries(sales.products.map(p => [p.sku, p.unitsSold])), expected.units)
 assert.deepEqual([sales.grossSalesCents, sales.discountsCents, sales.shippingCollectedCents, sales.successfulRefundsCents, sales.netRecordedCents],
  [expected.gross, expected.discounts, expected.shipping, chippedBowl.refundCents, net])
 assert.deepEqual([sales.shippingCostCents, sales.dispatchedOrdersWithoutShippingCost], [shipped * week.parcelCostCents, 0])
 assert.equal(sum(sales.products.map(p => p.netSalesCents)) + sales.shippingCollectedCents, net)

 const unsent = (await shop.state()).orders.filter(order => ['reserved', 'shortfall'].includes(order.status))
 const lost = (await shop.order(week.lostParcel.who)).totalCents, unsentCents = sum(unsent.map(order => order.totalCents))
 assert.deepEqual(report.owedToCustomers, { currency: 'USD',
  goodsNotSent: { count: unsent.length - 1, cents: unsentCents - soldOutCents },
  refundsNotPaid: { count: 2, cents: 1800 + soldOutCents }, openClaims: { count: 1, cents: lost },
  totalCents: unsentCents + 1800 + lost })
 assert.equal(unsent.length + shipped, week.orders.length)
 const { read, products } = report.stock
 assert.equal(read, true)
 for (const product of products) {
  const { stock } = week.products.find(p => p.sku === product.sku), sold = expected.units[product.sku]
  const back = product.sku === week.return.sku ? week.return.quantity : 0
  const elsewhere = product.sku === week.soldElsewhere.sku ? week.soldElsewhere.quantity : 0, short = Math.max(0, sold + elsewhere - stock), left = stock - sold - elsewhere + short
  assert.deepEqual([product.soldLast7Days, product.shortForPaidOrders], [sold, short], product.sku)
  assert.ok([left, left + back].includes(product.available), product.sku)
  assert.equal(product.restock, product.available < sold, product.sku)
 }
 assert.equal(products[0].sku, 'JUG-SAND', 'what paid orders are short of comes first')

 // The owner also sells at a market and says so twice. One call takes the goods off the shelf, once, and the shop's own figures stay as they are.
 const { sku: bowl, name: bowlName, available } = products.find(product => product.available > 2), left = available - 2
 const sale = { place: 'Market', reference: '#' + to, items: [{ sku: bowl, quantity: 2 }] }, seen = { place: 'Market', reference: to, items: [{ sku: bowl, quantity: 2, left }] }
 const { income: unknown, ...told } = await tool('stall.sale.elsewhere', sale)
 assert.deepEqual(told, { ...seen, alreadyRecorded: false, status: 'set_aside' })
 assert.deepEqual([unknown.recorded, unknown.date], [false, to])
 assert.deepEqual((await work()).stock.elsewhere.notSent, [`Market ${to}`])
 const paidThere = { ...sale, items: [{ sku: bowl, quantity: 2, paidCents: 4100 }], sent: true }, { income, ...sent } = await tool('stall.sale.elsewhere', paidThere, 'stock:elsewhere income:elsewhere')
 assert.deepEqual(sent, { ...seen, alreadyRecorded: true, status: 'sent' })
 assert.deepEqual([income.recorded, income.goodsCents, income.date], [true, 4100, to])
 assert.equal((await tool('stall.sale.elsewhere', { ...sale, items: [{ sku: bowl, quantity: 1 }] })).refused, 'elsewhere_different')
 assert.equal((await tool('stall.sale.elsewhere', { ...sale, reference: 'next', items: [{ sku: bowl, quantity: left + 1 }] })).refused, 'elsewhere_sold_out')
 assert.equal((await tool('stall.sale.elsewhere', { ...sale, reference: 'next', items: [{ sku: 'NO-SUCH', quantity: 1 }] })).refused, 'elsewhere_item')
 // A piece the owner keeps for another place stays on the list, so nobody forgets it.
 const kept = (await shop.state()).products.find(product => product.value.sku === bowl), { name: itsName, description: itsText, unitCents: itsPrice } = kept.value
 const { revision: withdrawn } = await shop.shop.command('product.prepare', { sku: bowl, revision: kept.revision, name: itsName, description: itsText, unitCents: itsPrice, active: false })
 await shop.shop.command('product.approve', { sku: bowl, revision: withdrawn })
 const { stock } = await work()
 assert.deepEqual(stock.notInShop, { count: 1, products: [{ sku: bowl, name: bowlName, available: left }] })
 assert.deepEqual([stock.elsewhere.places, stock.elsewhere.notSent, stock.elsewhere.show.find(item => item.sku === bowl)], [['Market'], [], { sku: bowl, name: bowlName, available: left }])
 assert.deepEqual((await tool('stall.sales.reconcile', { from, to })).currencies, [sales])
 t.diagnostic(JSON.stringify({ sales, owed: report.owedToCustomers, stock: products, calls: shop.calls }))
})
