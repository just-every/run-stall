import surface from '../../agent-surface.json'
import type { Bindings } from '../auth.server'
import { defineTool, ToolRefusal, type JsonSchema, type ToolDefinition } from '../modules/agent-door/index.ts'
import { businessActor, type BusinessDoor } from './agent-authority'
import { Problem } from './model'
import { authorizeCommand } from './permissions'
import { refundCommand } from './refunds'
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
const target: ToolDefinition['target'] = args => ({ kind: 'order', id: String(args.orderId) })
const classify: ToolDefinition['classify'] = () => [{ class: 'standard', facts: { measure: 1 } }]

const missingOrder = () => new ToolRefusal('not_found', 'No available paid order matches this reference.', {
 next: 'Confirm the Stall order UUID against trusted records.',
})
const review = { next: 'Ask the reviewer to check the current order and refund history in Stall before proposing another refund.' }

async function paidOrder(db: D1Database, id: string) {
 const order = await readOrder(db, id).catch(error => {
  if (error instanceof Problem) throw missingOrder()
  throw error
 })
 if (order.erasedAt || !order.payment) throw missingOrder()
 return order
}

export function refundTools(env: Bindings, door: BusinessDoor) {
 const goodwill = surface.tools.find(tool => tool.name === 'stall.refund.prepare')!
 return [
  defineTool({
   ...surface.tools.find(tool => tool.name === 'stall.order.read')!,
   classes: ['standard'], target, classify,
   inputSchema: fields({ orderId: uuid }),
   outputSchema: fields({
    orderId: uuid, revision: uuid, currency: { const: 'USD' }, totalCents: cents,
    status: { enum: ['paid', 'shortfall', 'reserved', 'shipped', 'picked_up'] }, netRecordedCents: cents, pendingRefundsCents: cents,
    refunds: { type: 'array', items: fields(receipt) },
   }),
   async run({ orderId }, { db }) {
    const order = await paidOrder(db, String(orderId))
    const refunds = order.refunds.map(({ id, amountCents, status }) => ({ refundId: id, amountCents, status }))
    const sum = (state: string) => refunds.reduce((n, r) => n + (r.status === state ? r.amountCents : 0), 0)
    return { result: {
     orderId, revision: order.revision, currency: order.currency.toUpperCase(), totalCents: order.totalCents,
     status: order.status, netRecordedCents: order.totalCents - sum('succeeded'), pendingRefundsCents: sum('pending'), refunds,
    } }
   },
  }),
  defineTool({
   ...goodwill,
   classes: ['standard'], target, classify,
   inputSchema: {
    ...fields({ orderId: uuid, revision: uuid, kind: { const: 'goodwill' }, amountCents: { type: 'integer', minimum: 1 },
     reason: { type: 'string', minLength: 1, maxLength: 500 }, taxUnchanged: { type: 'boolean' } }),
    required: ['orderId', 'revision', 'amountCents', 'reason'],
   },
   outputSchema: fields({ orderId: uuid, revision: uuid, ...receipt }),
   summary: args => ({ target: { id: String(args.orderId) }, amount: { value: Number(args.amountCents) / 100, currency: 'USD' } }),
   async run(args, ctx) {
    const { db } = ctx
    const actor = await businessActor(door, ctx, goodwill)
    authorizeCommand(actor, 'refund.prepare')
    try {
     const order = await refundCommand(env, actor, 'refund.prepare', { ...args, kind: 'goodwill' })
     const { id, amountCents, status } = order.refunds.at(-1)!
     return { result: { orderId: order.id, revision: order.revision, refundId: id, amountCents, status } }
    } catch (error) {
     if (error instanceof Problem) throw error.code === 'NOT_FOUND' ? missingOrder() : new ToolRefusal(error.code.toLowerCase(), error.message, review)
     // A competing native change can win after the revision check but before saveOrder.
     if ((await paidOrder(db, String(args.orderId))).revision !== args.revision) throw new ToolRefusal('changed', 'The order changed during preparation.', review)
     throw error
    }
   },
  }),
 ]
}
