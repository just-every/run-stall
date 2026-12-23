import type { ApprovalSummary } from '../modules/agent-door/index.ts'
import { exactly, outdated, sum } from './agent-summary'
import { countryName, namesCountry } from './market'
import { customerName, physicalLines, Problem, type Order } from './model'
import { refundValue } from './refund-values'
import { returnRefundQuantities } from './returns/inspection'
import type { CaseLine, CaseRow } from './returns/eligibility'
import { reasons } from './returns/policy'
import { orderNumber } from './source-orders'
import { readOrder } from './store'

// What the owner reads before they answer a held call about an order. Each summary rests on the exact
// revision the agent named, so it stays the same while the request waits and the order does not change.
type Args = Record<string, unknown>
const draftOnly = 'A yes drafts this refund. No money moves until a person approves it in Stall.'
const mailRule = 'The email to the customer waits for a person, unless you chose that Stall sends it by itself.'
/** A reference that does not resolve still gives a plain summary. The tool itself refuses the call when it runs. */
const absent = (error: unknown) => { if (error instanceof Problem) return null; throw error }

const item = (order: Order, { sku, quantity }: { sku: string; quantity: number }) => {
 const name = order.lines.find(line => line.sku === sku)?.name
 return `${quantity} × ${name && name !== sku ? `${name}, ${sku}` : sku}`
}
const reasonWords = (reason?: string) => reason && Object.hasOwn(reasons, reason) ? ': ' + reasons[reason as keyof typeof reasons] : ''
const paid = (order: Order) => {
 const back = order.refunds.reduce((total, refund) => total + (['pending', 'succeeded'].includes(refund.status) ? refund.amountCents : 0), 0)
 return [`Paid for the order: ${sum(order.totalCents, order.currency)}`, ...(back ? [`Refunded before: ${sum(back, order.currency)}`] : [])]
}

async function aboutOrder(db: D1Database, id: string, revisions: unknown[], describe: (order: Order) => ApprovalSummary | Promise<ApprovalSummary>): Promise<ApprovalSummary> {
 const order = await readOrder(db, id).catch(absent)
 if (!order || order.erasedAt || !order.payment) return { target: { id }, items: [exactly('Stall has no paid order with this reference, so a yes will do nothing.', ...revisions)] }
 const name = customerName(order)
 const target = { id, name: `Order ${orderNumber(order)}${name ? `, ${name}` : ''}`, ...(order.customerEmail ? { email: order.customerEmail } : {}) }
 if (order.revision !== revisions.at(-1)) return { target, items: [outdated('order', ...revisions)] }
 return { target, ...await describe(order) }
}

/** What an amount that names no items means for the sales tax of the order. */
const meaning = (order: Order, args: Args) => args.cause ? `Lost parcel.${order.tax ? ' The amount includes its share of the sales tax, and Stripe takes that share back.' : ''}`
 : order.tax && args.taxShare === true ? 'Lower price. The amount includes its share of the sales tax, and Stripe takes that share back.'
 : order.tax && args.taxUnchanged === true ? 'Gift. The recorded sales tax stays owed in full.' : 'A goodwill amount. No item is refunded.'

function refund(order: Order, input: Args, first: string, items: string[]): ApprovalSummary {
 try {
  const { amountCents, taxAllocation } = refundValue(order, input)
  return { amount: { value: amountCents / 100, currency: order.currency.toUpperCase() },
   items: [first, ...items, ...(taxAllocation?.taxCents ? [`Sales tax in this refund: ${sum(taxAllocation.taxCents, order.currency)}`] : []), ...paid(order)] }
 } catch (error) {
  if (error instanceof Problem) return { items: [first, ...items, ...paid(order), `Stall cannot draft this refund: ${error.message}`] }
  throw error
 }
}

export const refundSummary = (db: D1Database, args: Args) => aboutOrder(db, String(args.orderId), [args.revision], order => {
 const lines = args.lines as { sku: string; quantity: number }[] | undefined
 return refund(order, { ...args, kind: args.kind ?? (lines ? 'lines' : 'goodwill') }, exactly(draftOnly, args.revision),
  [...(lines ? lines.map(line => 'Refund ' + item(order, line)) : [meaning(order, args)]), `Reason: ${args.reason}`])
})

export const dispatchSummary = (db: D1Database, args: Args) => aboutOrder(db, String(args.orderId), [args.revision], order => {
 const to = order.shippingDetails?.address
 const place = to && [to.city, to.state, ...(namesCountry ? [countryName(to.country)] : [])].filter(Boolean).join(', ')
 return { items: [exactly('The warehouse sends the whole order.', args.revision), ...physicalLines(order.lines).map(line => 'Send ' + item(order, line)),
  ...(place ? [`Goes to: ${place}`] : []), ...(args.trackingNumber ? [`Tracking number for the customer: ${args.trackingNumber}`] : []), ...paid(order), mailRule] }
})

export const requestSummary = (db: D1Database, args: Args) => aboutOrder(db, String(args.orderId), [args.revision], order => ({
 items: [exactly('This only records what the customer asked for. No goods or money move.', args.revision),
  ...(args.kind === 'cancellation' ? ['The customer asks to cancel the whole order'] : []),
  ...((args.items ?? []) as CaseLine[]).map(line => `The customer asks to return ${item(order, line)}${reasonWords(line.reason)}`),
  ...(args.note ? [`Customer’s note: ${args.note}`] : []), ...paid(order)],
}))

const readCase = (db: D1Database, id: unknown) => db.prepare('SELECT id,order_id,kind,state,lines_json,revision FROM st_return_cases WHERE id=?')
 .bind(id).first<CaseRow & { revision: string }>()

export async function acceptSummary(db: D1Database, args: Args, explanation: string): Promise<ApprovalSummary> {
 const row = await readCase(db, args.caseId), revisions = [args.revision, args.orderRevision]
 const target = { id: String(args.caseId) }
 if (!row || row.revision !== args.revision) return { target, items: [outdated('return', ...revisions)] }
 const about = await aboutOrder(db, row.order_id, revisions, order => ({ text: explanation,
  items: [exactly('This accepts the return. A refund is decided after the goods are inspected.', ...revisions),
   ...(JSON.parse(row.lines_json) as CaseLine[]).map(line => `Take back ${item(order, line)}${reasonWords(line.reason)}`), ...paid(order), mailRule] }))
 return { ...about, target: { ...about.target, ...target } }
}

export const caseRefundSummary = (db: D1Database, args: Args) => aboutOrder(db, String(args.orderId), [args.revision], async order => {
 const row = await readCase(db, args.caseId), first = exactly(draftOnly, args.revision)
 if (!row || row.order_id !== order.id || row.state !== 'accepted') return { items: [first, 'Stall has no accepted request with this reference on this order.'] }
 if (row.kind === 'cancellation') return refund(order, { kind: 'cancellation' }, first, ['The accepted cancellation of the whole order', ...order.lines.map(line => 'Not sent: ' + item(order, line))])
 const lines = await returnRefundQuantities(db, row.id, order.id).catch(absent)
 if (!lines) return { items: [first, 'The returned goods have no inspection that approves a refund yet.'] }
 const asked = JSON.parse(row.lines_json) as CaseLine[]
 return refund(order, { kind: 'lines', lines }, first, lines.map(line => `Refund returned ${item(order, line)}${reasonWords(asked.find(entry => entry.sku === line.sku)?.reason)}`))
})
