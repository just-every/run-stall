import surface from '../../agent-surface.json'
import { defineTool, ToolRefusal } from '../modules/agent-door/index.ts'
import { costState } from './analytics/costs'
import { orderMoney, sumMoney } from './analytics/money'
import { paidOrders, reportWindow } from './analytics/report'
import type { CostRecord } from './analytics/report-model'
import { analyticsTestOrder } from './analytics/test-mode'
import { canceledOrder, moneyBack, physicalLines, unrecordedCents, type Order } from './model'
import { decimal, SCALE } from './pier'
import { orders } from './store'
import { localParts } from './workflows/time'

const day = { type: 'string', format: 'date' }
const instant = { type: 'string', format: 'date-time' }
const cents = { type: 'integer' }
const told = (description: string) => ({ ...cents, description })
const withTax = (text: string) => told(`${text} It includes sales tax, which is not income.`)
const units = { type: 'number', minimum: 0 }
const period = { from: day, to: day, timeZone: { type: 'string' }, start: instant, endExclusive: instant }
const totals = {
 currency: { type: 'string', pattern: '^[A-Z]{3}$' }, paidOrders: { type: 'integer' },
 grossSalesCents: told('Goods at the shop’s prices, before discounts. Tax added at checkout is not in it. Tax inside the prices is.'), grossRecordedCents: withTax('Everything buyers paid.'), successfulRefundsCents: withTax('Everything given back.'),
 pendingRefundsCents: withTax('Refunds not finished yet.'), netRecordedCents: withTax('What buyers paid less what was given back. Take off taxCents for the shop’s own money.'), paidElsewhereOrders: { type: 'integer', minimum: 0 }, paidElsewhereNetCents: withTax('The part of netRecordedCents paid in another shop.'),
 storeCreditOrders: { type: 'integer', minimum: 0 }, storeCreditNetCents: told('The part of netRecordedCents paid with store credit. It brings in no new money and reaches no payout.'), stripeNetCents: withTax('The part of netRecordedCents that Stripe collected, before its fees.'), refundsToRecordCents: withTax('Refunded in Stripe itself and not recorded on the order yet. netRecordedCents already leaves it out.'), dispatchedUnits: units, outstandingReservedUnits: units,
 discountsCents: cents, shippingCollectedCents: cents, shippingCostCents: cents, dispatchedOrdersWithoutShippingCost: { type: 'integer', minimum: 0 },
 paymentFeesCents: cents, cardOrdersWithoutFee: { type: 'integer', minimum: 0 }, taxCents: told('Tax still held inside netRecordedCents, after refunds. It is owed to the state, or to the country when prices include tax. It is not income.'), ordersWithoutTaxRecord: { type: 'integer', minimum: 0 },
 products: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['sku', 'name', 'unitsSold', 'unitsRefunded', 'netSalesCents'],
  properties: { sku: { type: 'string' }, name: { type: 'string' }, unitsSold: units, unitsRefunded: units, netSalesCents: cents } } },
}

const byCurrency = { type: 'array', items: { type: 'object', additionalProperties: false, required: Object.keys(totals), properties: totals } }
const moved = { type: 'array', items: { type: 'object', additionalProperties: false, required: ['currency', 'count', 'cents'], properties: { currency: totals.currency, count: { type: 'integer', minimum: 1 }, cents: withTax('Everything that moved.') } } }

// Reservations are snapshots taken before dispatch. Count confirmed parcels even
// while the next parcel is a draft. Completed pickups also dispatched through Pier.
function stockTotals(rows: Order[]) {
 let dispatched = 0n, outstanding = 0n
 for (const order of rows) {
  if (order.shipment?.status === 'shipped' || order.pickup?.collection?.completedAt) {
   for (const line of physicalLines(order.lines)) dispatched += BigInt(line.quantity) * SCALE
   continue
  }
  const shipped = new Map<string, bigint>()
  for (const parcel of order.shipment?.dispatches ?? []) for (const line of parcel.lines ?? []) {
   const quantity = decimal(line.quantity)
   dispatched += quantity
   shipped.set(line.orderLineId, (shipped.get(line.orderLineId) ?? 0n) + quantity)
  }
  // A canceled order is owed no parcel, whatever Pier held when it was reserved.
  if (!canceledOrder(order)) for (const line of order.reservation?.lines ?? []) {
   const remaining = decimal(line.reserved) - (shipped.get(line.id) ?? 0n)
   if (remaining > 0n) outstanding += remaining
  }
 }
 return { dispatchedUnits: Number(dispatched) / Number(SCALE), outstandingReservedUnits: Number(outstanding) / Number(SCALE) }
}

const wasDispatched = (order: Order) => order.status === 'shipped' || !!order.shipment?.dispatches?.length

function summarize(currency: string, rows: Order[], costs: Map<string, CostRecord>) {
 const reports = rows.map(order => orderMoney(order, costs.get(order.id) ?? null, true))
 const money = sumMoney(reports.map(report => report.money))
 let pendingRefundsCents = 0
 for (const order of rows) for (const refund of moneyBack(order)) {
  if (refund.status === 'pending') pendingRefundsCents += refund.amountCents
 }
 const netOf = (keep: (order: Order) => boolean) => reports.reduce((sum, report, i) => sum + (keep(rows[i]) ? report.money.netCollectedCents : 0), 0)
 const byCredit = (order: Order) => order.payment?.source === 'store_credit'
 const products = new Map<string, { sku: string; name: string; unitsSold: number; unitsRefunded: number; netSalesCents: number }>()
 for (const { lines } of reports) for (const { sku, name, quantity, refundedQuantity, netSalesCents } of lines) {
  const product = products.get(sku) ?? { sku, name, unitsSold: 0, unitsRefunded: 0, netSalesCents: 0 }
  product.unitsSold += quantity
  product.unitsRefunded += refundedQuantity ?? 0
  product.netSalesCents += netSalesCents
  products.set(sku, product)
 }
 return {
  currency, paidOrders: rows.length, grossSalesCents: money.grossSalesCents,
  grossRecordedCents: rows.reduce((sum, order) => sum + order.totalCents, 0),
  successfulRefundsCents: money.refundsCents, pendingRefundsCents,
  netRecordedCents: money.netCollectedCents,
  // Orders that moved here were paid in another shop, so their money is in no payout of this one.
  paidElsewhereOrders: rows.filter(order => order.movedFrom).length,
  paidElsewhereNetCents: netOf(order => !!order.movedFrom),
  // Store credit brings in no new money, so it reaches no payout either. What Stripe collected is named on its own.
  storeCreditOrders: rows.filter(byCredit).length, storeCreditNetCents: netOf(byCredit),
  stripeNetCents: netOf(order => !!order.payment?.intentId && !order.movedFrom),
  refundsToRecordCents: rows.reduce((sum, order) => sum + unrecordedCents(order), 0),
  ...stockTotals(rows),
  discountsCents: money.discountsCents, shippingCollectedCents: money.shippingCollectedCents,
  // A missing cost is counted, never read as free postage.
  shippingCostCents: reports.reduce((sum, report) => sum + (report.money.shippingCostCents ?? 0), 0),
  dispatchedOrdersWithoutShippingCost: rows.filter((order, i) => wasDispatched(order) && reports[i].money.shippingCostCents === null).length,
  paymentFeesCents: reports.reduce((sum, report) => sum + (report.money.feesCents ?? 0), 0),
  cardOrdersWithoutFee: rows.filter((order, i) => !!order.payment?.sessionId && reports[i].money.feesCents === null).length,
  taxCents: reports.reduce((sum, report) => sum + (report.money.taxCents ?? 0), 0),
  ordersWithoutTaxRecord: reports.filter(report => report.money.taxCents === null).length,
  products: [...products.values()].sort((a, b) => b.unitsSold - a.unitsSold || a.sku.localeCompare(b.sku)),
 }
}

function byCode(rows: Order[], costs: Map<string, CostRecord>) {
 const groups = new Map<string, Order[]>()
 for (const order of rows) {
  const currency = order.currency.toUpperCase()
  groups.set(currency, [...(groups.get(currency) ?? []), order])
 }
 return [...groups].sort(([a], [b]) => a.localeCompare(b)).map(([currency, group]) => summarize(currency, group, costs))
}

/** Money that moved on these dates for orders placed before them. The totals keep a payment and a refund with the day of their order. */
function earlierSales(all: Order[], { from, to, timeZone, start }: { from: string; to: string; timeZone: string; start: string }) {
 const inside = (day: string) => day >= from && day <= to, dayOf = (at: string) => localParts(Date.parse(at), timeZone).date
 const add = (found: Map<string, { currency: string; count: number; cents: number }>, order: Order, cents: number) => {
  const currency = order.currency.toUpperCase(), sum = found.get(currency) ?? { currency, count: 0, cents: 0 }
  found.set(currency, { currency, count: sum.count + 1, cents: sum.cents + cents })
 }
 const payments = new Map(), refunds = new Map()
 // The old shop took and gave back the money of an order that moved here, and a test payment moved none.
 for (const order of paidOrders(all, at => at < start)) {
  if (analyticsTestOrder(order) || order.movedFrom) continue
  if (inside(order.manualPayment?.receivedOn ?? dayOf(order.payment!.paidAt))) add(payments, order, order.totalCents)
  for (const refund of moneyBack(order)) if (refund.status === 'succeeded' && refund.startedAt && inside(dayOf(refund.startedAt))) add(refunds, order, refund.amountCents)
 }
 return { ...(payments.size ? { earlierSalePayments: [...payments.values()] } : {}), ...(refunds.size ? { earlierSaleRefunds: [...refunds.values()] } : {}) }
}

export const salesTool = defineTool({
 ...surface.tools.find(tool => tool.name === 'stall.sales.reconcile')!,
 classes: ['standard'],
 inputSchema: {
  type: 'object', additionalProperties: false, properties: { from: day, to: day },
  oneOf: [{ maxProperties: 0 }, { required: ['from', 'to'] }],
 },
 outputSchema: {
  type: 'object', additionalProperties: false, required: ['period', 'currencies'],
  properties: {
   period: { type: 'object', additionalProperties: false, required: Object.keys(period), properties: period },
   currencies: byCurrency, testCurrencies: byCurrency,
   earlierSalePayments: moved, earlierSaleRefunds: moved,
  },
 },
 classify({ from, to }) {
  if (typeof from === 'string' && typeof to === 'string' && from > to) throw new ToolRefusal('invalid_arguments', 'The sales start date is later than the end date.')
  return [{ class: 'standard', facts: { measure: 1 } }]
 },
 async run({ from, to }, { db }) {
  const query = new URLSearchParams(from === undefined ? {} : { from: String(from), to: String(to) })
  const { period, inside } = await reportWindow(db, query)
  const all = await orders(db), paid = paidOrders(all, inside)
  const { enabled, records } = await costState(db)
  const costs = new Map(enabled ? records.map(record => [record.orderId, record]) : [])
  // Test payments move no money. Report them apart, so a first test sale never reads as no sale or as income.
  const test = byCode(paid.filter(analyticsTestOrder), costs)
  return { result: { period, currencies: byCode(paid.filter(order => !analyticsTestOrder(order)), costs), ...(test.length ? { testCurrencies: test } : {}), ...earlierSales(all, period) } }
 },
})
