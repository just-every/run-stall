import surface from '../../agent-surface.json'
import { defineTool, ToolRefusal } from '../modules/agent-door/index.ts'
import { orderMoney, sumMoney } from './analytics/money'
import { paidOrders, reportWindow } from './analytics/report'
import { analyticsTestOrder } from './analytics/test-mode'
import { physicalLines, type Order } from './model'
import { decimal, SCALE } from './pier'
import { orders } from './store'

const day = { type: 'string', format: 'date' }
const instant = { type: 'string', format: 'date-time' }
const cents = { type: 'integer' }
const units = { type: 'number', minimum: 0 }
const period = { from: day, to: day, timeZone: { type: 'string' }, start: instant, endExclusive: instant }
const totals = {
 currency: { type: 'string', pattern: '^[A-Z]{3}$' }, paidOrders: { type: 'integer' },
 grossSalesCents: cents, grossRecordedCents: cents, successfulRefundsCents: cents,
 pendingRefundsCents: cents, netRecordedCents: cents, dispatchedUnits: units, outstandingReservedUnits: units,
}

const byCurrency = { type: 'array', items: { type: 'object', additionalProperties: false, required: Object.keys(totals), properties: totals } }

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
  for (const line of order.reservation?.lines ?? []) {
   const remaining = decimal(line.reserved) - (shipped.get(line.id) ?? 0n)
   if (remaining > 0n) outstanding += remaining
  }
 }
 return { dispatchedUnits: Number(dispatched) / Number(SCALE), outstandingReservedUnits: Number(outstanding) / Number(SCALE) }
}

function summarize(currency: string, rows: Order[]) {
 const money = sumMoney(rows.map(order => orderMoney(order, null, false).money))
 let pendingRefundsCents = 0
 for (const order of rows) for (const refund of order.refunds) {
  if (refund.status === 'pending') pendingRefundsCents += refund.amountCents
 }
 return {
  currency, paidOrders: rows.length, grossSalesCents: money.grossSalesCents,
  grossRecordedCents: rows.reduce((sum, order) => sum + order.totalCents, 0),
  successfulRefundsCents: money.refundsCents, pendingRefundsCents,
  netRecordedCents: money.netCollectedCents, ...stockTotals(rows),
 }
}

function byCode(rows: Order[]) {
 const groups = new Map<string, Order[]>()
 for (const order of rows) {
  const currency = order.currency.toUpperCase()
  groups.set(currency, [...(groups.get(currency) ?? []), order])
 }
 return [...groups].sort(([a], [b]) => a.localeCompare(b)).map(([currency, group]) => summarize(currency, group))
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
  },
 },
 classify({ from, to }) {
  if (typeof from === 'string' && typeof to === 'string' && from > to) throw new ToolRefusal('invalid_arguments', 'The sales start date is later than the end date.')
  return [{ class: 'standard', facts: { measure: 1 } }]
 },
 async run({ from, to }, { db }) {
  const query = new URLSearchParams(from === undefined ? {} : { from: String(from), to: String(to) })
  const { period, inside } = await reportWindow(db, query)
  const paid = paidOrders(await orders(db), inside)
  // Test payments move no money. Report them apart, so a first test sale never reads as no sale or as income.
  const test = byCode(paid.filter(analyticsTestOrder))
  return { result: { period, currencies: byCode(paid.filter(order => !analyticsTestOrder(order))), ...(test.length ? { testCurrencies: test } : {}) } }
 },
})
