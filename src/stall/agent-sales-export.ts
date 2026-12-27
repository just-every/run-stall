import surface from '../../agent-surface.json'
import type { Bindings } from '../auth.server'
import { defineTool, ToolRefusal, type JsonSchema } from '../modules/agent-door/index.ts'
import { reportWindow } from './analytics/report'
import type { ReportOrder } from './analytics/report-model'
import { analyticsTestOrder } from './analytics/test-mode'
import { elsewhereEntries, type ElsewhereEntry } from './elsewhere-income'
import { includedTaxRefunded, shareTax, taxInside } from './included-tax'
import { plainMoney } from './market'
import { unrecordedRefunds, type Order, type RefundKind } from './model'
import { decimal, SCALE } from './pier'
import { netLineCents, refundedLineCents } from './promotions/paid-values'
import { orders } from './store'
import type { TaxJurisdiction } from './tax/commerce-provider'
import { localParts } from './workflows/time'

const pageSize = 25
const fields = (properties: Record<string, JsonSchema>) => ({
 type: 'object' as const, additionalProperties: false, required: Object.keys(properties), properties,
})
const list = (items: JsonSchema) => ({ type: 'array', items })
const string = { type: 'string' }, orNull = { type: ['string', 'null'] }
const day = { type: 'string', format: 'date' }, amount = { type: 'integer', minimum: 0 }
const line = fields({
 kind: { enum: ['goods', 'shipping', 'other'] }, description: string, quantity: { type: 'integer', minimum: 1 },
 gross: amount, tax: { type: ['integer', 'null'], minimum: 0 }, taxRate: orNull,
})
const number = { type: 'string', maxLength: 40 }
const money = {
 date: day, currency: { type: 'string', pattern: '^[A-Z]{3}$' },
 payment: fields({ provider: { enum: ['stripe', 'other'] }, reference: orNull }), lines: list(line), total: amount,
}

type Line = { kind: 'goods' | 'shipping' | 'other'; description: string; quantity: number; tax: number | null; taxRate: string | null }
type Part = Line & { cents: number }
type Money = { id: string; date: string; currency: string; lines: NonNullable<ReturnType<typeof exactLines>> }
type Entry = { key: string; at: string; sale?: Money; refund?: Money & { saleId: string; reason: string }; leftOut?: { kind: 'sale' | 'refund'; id: string; reason: string } }

/** State, county and city rates add up to one rate only when each taxed the whole line. */
function taxOf(cents: number, tax?: number, levels: TaxJurisdiction[] = []): Pick<Line, 'tax' | 'taxRate'> {
 if (tax === undefined) return { tax: null, taxRate: null }
 const whole = levels.length > 0 && levels.reduce((sum, level) => sum + level.amountCents, 0) === tax
  && levels.every(level => level.taxableCents === cents || level.taxableCents === cents - tax)
 return { tax, taxRate: whole ? String(Number(levels.reduce((sum, level) => sum + decimal(level.ratePercent), 0n)) / Number(SCALE)) : null }
}

function goods(order: Order, index: number): Part {
 const { sku, name, quantity } = order.lines[index], cents = netLineCents(order, order.lines[index])
 const item = order.tax?.lines.find(item => item.reference === 'line-' + index)
 return { kind: 'goods', description: name, quantity, cents, ...taxOf(cents, item?.taxCents, item?.jurisdictions) }
}

const shippingPart = (order: Order): Part => {
 const cents = order.shippingCents ?? 0
 return { kind: 'shipping', description: order.shipping?.service.name ?? 'Shipping', quantity: 1, cents,
  ...taxOf(cents, order.tax?.shippingTaxCents, order.tax?.shippingJurisdictions) }
}

const saleParts = (order: Order) => [...order.lines.map((_, index) => goods(order, index)), shippingPart(order)]
 .filter(part => part.kind === 'goods' || part.cents || part.tax)

function refundParts(order: Order, index: number): Part[] {
 const refund = order.refunds[index], { taxAllocation, amountCents } = refund
 // Part may already have gone back in Stripe. The balance has no item or tax allocation.
 if (refund.kind === 'address_change') return [{ kind: 'other', description: 'Rest of a payment after an address change',
  quantity: 1, cents: amountCents, tax: null, taxRate: null }]
 if (refund.kind === 'goodwill' || refund.kind === 'cancellation') {
  // Stripe names the tax inside such a refund once it has taken it back. Until then it is unknown, not zero.
  const tax = taxAllocation ? taxAllocation.taxCents : order.tax && refund.taxTreatment !== 'proportional_tax_reversed' ? 0 : null
  return [{ kind: 'other', description: refund.kind === 'cancellation' ? 'Rest of a canceled order' : refund.cause ? 'Lost parcel' : 'Goodwill', quantity: 1, cents: amountCents - (tax ?? 0), tax, taxRate: null }]
 }
 if (refund.kind === 'shipping') return [{ ...shippingPart(order), cents: taxAllocation?.shippingCents ?? amountCents, tax: taxAllocation?.shippingTaxCents ?? null }]
 // Rounding depends on the units refunded before this one.
 const earlier = { ...order, refunds: order.refunds.slice(0, index) }
 return refund.lines.flatMap(({ sku, quantity }) => {
  const source = order.lines.findIndex(line => line.sku === sku)
  if (source < 0) return []
  return [{ ...goods(order, source), quantity, cents: refundedLineCents(earlier, sku, quantity),
   tax: taxAllocation?.lines.find(item => item.reference === 'line-' + source)?.taxCents ?? null }]
 })
}

/** The lines of one record with its tax: the tax inside the shop's prices when the order holds one, else the tax added at checkout. */
function taxedLines({ includedTax }: Order, parts: Part[], total: number, insideCents: () => number, addedCents?: number) {
 if (!includedTax) return exactLines(parts, total, addedCents)
 const tax = insideCents()
 return exactLines(shareTax(parts, tax, includedTax), total, tax)
}

/** The record's own total says whether its tax was added to the prices or was already inside them. */
function exactLines(parts: Part[], total: number, tax = 0) {
 const cents = parts.reduce((sum, part) => sum + part.cents, 0)
 const added = cents + tax === total
 if (parts.reduce((sum, part) => sum + (part.tax ?? 0), 0) !== tax || !added && cents !== total) return null
 return parts.map(({ kind, description, quantity, cents, tax, taxRate }) =>
  ({ kind, description, quantity, gross: cents + (added ? tax ?? 0 : 0), tax, taxRate: tax === null ? null : taxRate }))
}

function noMoneyHere(order: ReportOrder) {
 if (analyticsTestOrder(order)) return 'Test payment. It moved no money.'
 if (order.payment?.source === 'store_credit') return 'Paid with store credit. No money moved for this order.'
 if (order.movedFrom) return 'Paid in another shop before the order moved here. The money is in that shop.'
 if (order.imported || order.analyticsExcluded === 'imported') return importedHistory
}
const importedHistory = 'Imported history. The money was taken in another system.'
const notExact = 'The recorded lines, shipping and tax do not add up to the amount. Check this record in Stall.'

// The part of the id that customers see comes first. Sixty random bits keep numbers apart.
const saleNumber = (id: string) => id.slice(0, 18)
// The reason staff typed can name a person, so the answer gives the kind of refund.
const reasons: Record<RefundKind, string> = {
 lines: 'items', shipping: 'shipping', goodwill: 'goodwill', address_change: 'address change', cancellation: 'cancellation',
}
const backElsewhere = 'given back in another place'

export function orderEntries(order: ReportOrder, dayOf: (at: string) => string): Entry[] {
 const { payment, id } = order
 if (!payment) return []
 const barred = noMoneyHere(order), currency = order.currency.toUpperCase(), number = saleNumber(id)
 const provider = payment.source === 'staff' ? 'other' : 'stripe'
 // A staff payment has its own received day. It can be recorded later.
 const date = order.manualPayment?.receivedOn ?? dayOf(payment.paidAt)
 const entry = (kind: 'sale' | 'refund', id: string, date: string, at: string, lines: ReturnType<typeof exactLines>, record: object, reason = lines ? undefined : notExact): Entry => ({
  key: `${date}_${id}`, at, ...(reason ? { leftOut: { kind, id, reason } } : { [kind]: { id, date, currency, lines, ...record } }),
 })
 const sale = entry('sale', id, date, payment.paidAt, taxedLines(order, saleParts(order), order.totalCents, () => taxInside(order.totalCents, order.includedTax!), order.tax?.taxCents),
  { number, payment: { provider, reference: payment.intentId ?? null }, total: order.totalCents }, barred)
 const unusable = (id: string, at: string, reason: string) => entry('refund', id, dayOf(at), at, null, {}, barred ?? reason)
 // Its goods are not known until a person records it, so it cannot be a line of the books yet.
 const toRecord = unrecordedRefunds(order).map(({ stripeId, amountCents, at, dispute }) => unusable(stripeId, at,
  `${plainMoney(amountCents, order.currency)} was ${dispute ? 'taken back by the customer’s bank' : 'refunded in Stripe itself'} on order ${id} and nobody has recorded it there. Read this period again when a person has.`))
 return [sale, ...toRecord, ...order.refunds.flatMap((refund, index) => {
  if (refund.failedAt) return [unusable(refund.id, refund.failedAt,
   `This refund of ${plainMoney(refund.amountCents, order.currency)} on order ${id} was recorded as paid on ${dayOf(refund.startedAt ?? refund.failedAt)} and failed on this day. The money is back with the shop. If your books have its credit (${'R-' + saleNumber(refund.id)}, or PIER-CR-… when Pier entered it), ask the owner whether the buyer will be paid again. If yes, keep that credit: it stands for the new payment. Pantry then refuses the new refund, or it waits in Pier for Skip. If both credits went in, take one of them back. If the buyer will not be paid again, take the credit back, once. docs/agents.md says how.`)]
  if (refund.status !== 'pending' && refund.status !== 'succeeded') return []
  const kind = refund.kind ?? 'lines', whole = (kind === 'address_change' || kind === 'cancellation') && refund.amountCents === order.totalCents
  const lines = taxedLines(order, whole ? saleParts(order) : refundParts(order, index), refund.amountCents,
   () => includedTaxRefunded(order, order.includedTax!, index), whole ? order.tax?.taxCents : refund.taxAllocation?.taxCents)
  const problem = barred ?? (refund.status === 'pending' ? 'This refund is still pending. Read this period again when it is complete.'
   : refund.startedAt ? undefined : 'The day of this refund was not recorded.')
  return [entry('refund', refund.id, refund.startedAt ? dayOf(refund.startedAt) : date, refund.startedAt ?? payment.paidAt, lines, {
   number: 'R-' + saleNumber(refund.id), saleId: id, saleNumber: number,
   payment: { provider, reference: refund.stripeId ?? null }, reason: reasons[kind], total: refund.amountCents,
  }, problem)]
 })]
}

/** A sale made in another place, in the shape of this shop's own. Nobody told Stall what tax is inside it. */
function elsewhereEntry(entry: ElsewhereEntry): Entry {
 if ('leftOut' in entry) return entry
 const shaped = <T extends { lines: object[]; reference: string; at: string }>({ lines, reference, at, ...rest }: T) =>
  ({ ...rest, payment: { provider: 'other', reference }, lines: lines.map(line => ({ ...line, tax: null, taxRate: null })) as Money['lines'] })
 const { key, at } = entry
 return 'sale' in entry ? { key, at, sale: shaped(entry.sale) } : { key, at, refund: { ...shaped(entry.refund), reason: backElsewhere } }
}

async function historyEntries(db: D1Database, dayOf: (at: string) => string): Promise<Entry[]> {
 // An order that was never paid is not money anywhere.
 const { results } = await db.prepare(`SELECT id,json_extract(value_json,'$.createdAt') AS at FROM st_customer_order_history WHERE json_extract(value_json,'$.paid')
  UNION ALL SELECT id,json_extract(value_json,'$.createdAt') FROM st_analytics_history`).all<{ id: string; at: string }>()
 return results.map(({ id, at }) => ({ key: `${dayOf(at)}_${id}`, at, leftOut: { kind: 'sale', id, reason: importedHistory } }))
}

/** One page of the records inside the shop's days, oldest first. The key of the last one starts the next page. */
export function entryPage<T extends { key: string }>(all: T[], period: { from: string; to: string }, cursor: string) {
 const entries = all.filter(({ key }) => key.slice(0, 10) >= period.from && key.slice(0, 10) <= period.to && key > cursor)
  .sort((a, b) => a.key < b.key ? -1 : 1)
 const page = entries.slice(0, pageSize)
 return { page, next: entries.length > page.length ? page.at(-1)!.key : null }
}

export const salesExportTool = (env: Bindings) => defineTool({
 ...surface.tools.find(tool => tool.name === 'stall.sales.export')!,
 classes: ['standard'],
 inputSchema: {
  type: 'object', additionalProperties: false,
  properties: { from: day, to: day, cursor: { type: 'string', maxLength: 200, pattern: '^\\d{4}-\\d{2}-\\d{2}_.' } },
  oneOf: [{ required: ['from', 'to'] }, { not: { anyOf: [{ required: ['from'] }, { required: ['to'] }] } }],
 },
 outputSchema: fields({
  format: { const: 'rer-sales/1' }, unit: { const: 'minor' }, seller: { const: 'stall' },
  period: fields({ from: day, to: day, timeZone: string }),
  sales: list(fields({ id: string, number, ...money })),
  refunds: list(fields({ id: string, number, saleId: string, saleNumber: number, ...money, reason: { enum: [...Object.values(reasons), backElsewhere] } })),
  leftOut: list(fields({ kind: { enum: ['sale', 'refund'] }, id: string, reason: string })),
  next: orNull,
 }),
 classify({ from, to }) {
  if (typeof from === 'string' && typeof to === 'string' && from > to) throw new ToolRefusal('invalid_arguments', 'The sales start date is later than the end date.')
  return [{ class: 'standard', facts: { measure: 1 } }]
 },
 async run({ from, to, cursor = '' }, { db }) {
  const query = new URLSearchParams(from === undefined ? {} : { from: String(from), to: String(to) })
  const { period } = await reportWindow(db, query)
  const dayOf = (at: string) => localParts(Date.parse(at), period.timeZone).date
  const { page, next } = entryPage([...(await orders(db)).flatMap(order => orderEntries(order, dayOf)), ...(await elsewhereEntries(env, dayOf)).map(elsewhereEntry), ...await historyEntries(db, dayOf)], period, String(cursor))
  return { result: {
   format: 'rer-sales/1', unit: 'minor', seller: 'stall', period: { from: period.from, to: period.to, timeZone: period.timeZone },
   sales: page.flatMap(({ sale }) => sale ?? []), refunds: page.flatMap(({ refund }) => refund ?? []), leftOut: page.flatMap(({ leftOut }) => leftOut ?? []),
   next,
  } }
 },
})
