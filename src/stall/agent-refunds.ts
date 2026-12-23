import { currencyCode } from './market'
import surface from '../../agent-surface.json'
import type { Bindings } from '../auth.server'
import { defineTool, ToolRefusal, type JsonSchema, type ToolDefinition } from '../modules/agent-door/index.ts'
import { businessActor, type BusinessDoor } from './agent-authority'
import { analyticsTestOrder } from './analytics/test-mode'
import { canceledOrder, Problem } from './model'
import { noticeSchema, noticeView } from './order-notices'
import { authorizeCommand } from './permissions'
import { refundCommand } from './refunds'
import { movedSchema, movedView } from './source-orders'
import { readOrder } from './store'

const uuid = { type: 'string', format: 'uuid' }
const cents = { type: 'integer', minimum: 0 }
const fields = (properties: Record<string, JsonSchema>) => ({
 type: 'object' as const, additionalProperties: false, required: Object.keys(properties), properties,
})
const receipt = {
 refundId: uuid, amountCents: cents,
 status: { enum: ['draft', 'pending', 'succeeded', 'failed', 'canceled'] },
}
const sku = { type: 'string', minLength: 1, maxLength: 100 }
const count = { type: 'integer', minimum: 1, maximum: 1000 }
const target: ToolDefinition['target'] = args => ({ kind: 'order', id: String(args.orderId) })
const classify: ToolDefinition['classify'] = () => [{ class: 'standard', facts: { measure: 1 } }]

const missingOrder = () => new ToolRefusal('not_found', 'No available paid order matches this reference.', {
 next: 'Confirm the Stall order UUID against trusted records.',
})
const review = { next: 'Ask the reviewer to check the current order and refund history in Stall before proposing another refund.' }
const nextStep: Record<string, string> = {
 TAX_GOODWILL: 'Ask the person who wants this refund whether it is a lower price or a gift. Then call again with taxShare or taxUnchanged set to true and a new idempotency key. For a parcel that never arrived, send cause lost_parcel and neither of the two.',
 TAX_RECOVERY: 'Stripe does not hold the tax of this order yet. Find the order in stall.work.list: record_tax says who does what. Propose the refund after that.',
}
/** What the approver must know about an amount that names no items. */
const meaning = (args: Record<string, unknown>) => args.cause ? { items: ['Lost parcel. On an order with sales tax, the amount includes its share of the tax and Stripe takes that share back.'] }
 : args.taxShare === true ? { items: ['Lower price. The amount includes its share of the sales tax and Stripe takes that share back.'] }
 : args.taxUnchanged === true ? { items: ['Gift. The recorded sales tax stays owed in full.'] } : {}

async function paidOrder(db: D1Database, id: string) {
 const order = await readOrder(db, id).catch(error => {
  if (error instanceof Problem) throw missingOrder()
  throw error
 })
 if (order.erasedAt || !order.payment) throw missingOrder()
 return order
}

/** The approver reads the order's own currency. A reference that matches no order is refused when the call runs. */
const currencyOf = async (db: D1Database, id: string) => (await db.prepare("SELECT upper(json_extract(value_json,'$.currency')) AS code FROM st_orders WHERE id=?")
 .bind(id).first<{ code: string }>())?.code ?? currencyCode

export function refundTools(env: Bindings, door: BusinessDoor) {
 const proposal = surface.tools.find(tool => tool.name === 'stall.refund.prepare')!
 return [
  defineTool({
   ...surface.tools.find(tool => tool.name === 'stall.order.read')!,
   classes: ['standard'], target, classify,
   inputSchema: fields({ orderId: uuid }),
   outputSchema: { ...fields({
    orderId: uuid, revision: uuid, currency: { type: 'string', pattern: '^[A-Z]{3}$' }, totalCents: cents,
    status: { enum: ['paid', 'shortfall', 'reserved', 'shipped', 'picked_up', 'canceled'] }, netRecordedCents: cents, pendingRefundsCents: cents,
    refunds: { type: 'array', items: fields(receipt) }, test: { type: 'boolean' },
    lines: { type: 'array', items: fields({ sku, quantity: count, unitCents: cents, refundedQuantity: cents }) },
    mail: noticeSchema, movedFrom: movedSchema,
   }), required: ['orderId', 'revision', 'currency', 'totalCents', 'status', 'netRecordedCents', 'pendingRefundsCents', 'refunds', 'test', 'lines', 'mail'] },
   async run({ orderId }, { db }) {
    const order = await paidOrder(db, String(orderId))
    const refunds = order.refunds.map(({ id, amountCents, status }) => ({ refundId: id, amountCents, status }))
    // Same rule as a new refund: pending and succeeded attempts use up quantity.
    const refunded = (id: string) => order.refunds.filter(r => ['pending', 'succeeded'].includes(r.status))
     .reduce((n, r) => n + (r.lines.find(line => line.sku === id)?.quantity ?? 0), 0)
    const lines = order.lines.map(({ sku, quantity, unitCents }) => ({ sku, quantity, unitCents, refundedQuantity: refunded(sku) }))
    const sum = (state: string) => refunds.reduce((n, r) => n + (r.status === state ? r.amountCents : 0), 0)
    return { result: {
     orderId, revision: order.revision, currency: order.currency.toUpperCase(), totalCents: order.totalCents,
     status: canceledOrder(order) ? 'canceled' : order.status, netRecordedCents: order.totalCents - sum('succeeded'), pendingRefundsCents: sum('pending'), refunds, test: analyticsTestOrder(order), lines,
     mail: noticeView(order), ...movedView(order),
    } }
   },
  }),
  defineTool({
   ...proposal,
   classes: ['standard'], target, classify,
   inputSchema: {
    ...fields({ orderId: uuid, revision: uuid, kind: { const: 'goodwill' }, amountCents: { type: 'integer', minimum: 1 },
     lines: { type: 'array', minItems: 1, maxItems: 100, items: fields({ sku, quantity: count }) },
     reason: { type: 'string', minLength: 1, maxLength: 500 },
     cause: { const: 'lost_parcel', description: 'Give this with amountCents when a sent parcel never arrived. The sale is undone, so any sales tax goes back by itself: send neither taxShare nor taxUnchanged.' },
     taxShare: { type: 'boolean', description: 'For an amountCents refund on an order with sales tax. true: the buyer pays a lower price, as for a flaw or a price difference. amountCents already includes its share of the tax, and Stripe takes that share back.' },
     taxUnchanged: { type: 'boolean', description: 'For an amountCents refund on an order with sales tax. true: the money is a gift, as for a late parcel. The recorded sales tax stays owed in full. Send one of taxShare and taxUnchanged, never both.' } }),
    required: ['orderId', 'revision', 'reason'],
    oneOf: [{ required: ['amountCents'] }, { required: ['lines'] }],
   },
   outputSchema: fields({ orderId: uuid, revision: uuid, ...receipt }),
   summary: async (args, { db }) => ({ target: { id: String(args.orderId) }, ...(Array.isArray(args.lines)
    ? { items: (args.lines as { sku: string; quantity: number }[]).map(line => `Refund ${line.quantity} × ${line.sku} at the price paid`) }
    : { amount: { value: Number(args.amountCents) / 100, currency: await currencyOf(db, String(args.orderId)) }, ...meaning(args) }) }),
   async run(args, ctx) {
    const { db } = ctx
    const actor = await businessActor(door, ctx, proposal)
    authorizeCommand(actor, 'refund.prepare')
    try {
     const order = await refundCommand(env, actor, 'refund.prepare', { ...args, kind: args.kind ?? (args.lines ? 'lines' : 'goodwill') })
     const { id, amountCents, status } = order.refunds.at(-1)!
     return { result: { orderId: order.id, revision: order.revision, refundId: id, amountCents, status } }
    } catch (error) {
     if (error instanceof Problem) throw error.code === 'NOT_FOUND' ? missingOrder() : new ToolRefusal(error.code.toLowerCase(), error.message, nextStep[error.code] ? { next: nextStep[error.code] } : review)
     // A competing native change can win after the revision check but before saveOrder.
     if ((await paidOrder(db, String(args.orderId))).revision !== args.revision) throw new ToolRefusal('changed', 'The order changed during preparation.', review)
     throw error
    }
   },
  }),
 ]
}
