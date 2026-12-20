import surface from '../../agent-surface.json'
import type { Bindings } from '../auth.server'
import { defineTool, ToolRefusal, type JsonSchema, type ToolDefinition } from '../modules/agent-door/index.ts'
import { Problem, type Actor } from './model'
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
 next: 'Ask the person handling the verified case to confirm the Stall order UUID.',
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

export function refundTools(env: Bindings) {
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
   ...surface.tools.find(tool => tool.name === 'stall.refund.prepare')!,
   classes: ['standard'], target, classify,
   inputSchema: {
    ...fields({ orderId: uuid, revision: uuid, kind: { const: 'goodwill' }, amountCents: { type: 'integer', minimum: 1 },
     reason: { type: 'string', minLength: 1, maxLength: 500 }, taxUnchanged: { type: 'boolean' } }),
    required: ['orderId', 'revision', 'amountCents', 'reason'],
   },
   outputSchema: fields({ orderId: uuid, revision: uuid, ...receipt }),
   summary: args => ({ target: { id: String(args.orderId) }, amount: { value: Number(args.amountCents) / 100, currency: 'USD' } }),
   async run(args, ctx) {
    const { db, person, agent, consent } = ctx
    if (!consent || ctx.door !== 'mcp') throw new ToolRefusal('insufficient_scope', 'A goodwill draft requires Business consent through MCP.')
    const sponsor = await db.prepare("SELECT version FROM oa_operators WHERE id=? AND role='owner' AND status='active'")
     .bind(person.id).first<{ version: number }>()
    if (!sponsor) throw new ToolRefusal('sponsor_unavailable', 'The sponsoring owner is no longer available.')
    const actor: Actor = {
     id: person.id, role: person.role, email: person.email, version: sponsor.version,
     agent: true, grantId: agent.id, businessConsent: consent,
    }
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
