import surface from '../../agent-surface.json'
import type { Bindings } from '../auth.server'
import { defineTool, type JsonSchema, type ToolContext, type ToolDefinition } from '../modules/agent-door/index.ts'
import { businessActor, commerceRefusal, type BusinessDoor } from './agent-authority'
import { acceptSummary, caseRefundSummary, dispatchSummary } from './agent-order-summary'
import { withConnections } from './connections'
import { checkDispatch, dispatchReserved } from './fulfilment'
import { Problem } from './model'
import { authorize, authorizeCommand } from './permissions'
import { refundCommand } from './refunds'
import { decideReturn } from './returns/decide'
import { routineNotice, type CaseLine } from './returns/eligibility'

const uuid = { type: 'string', format: 'uuid' }
const string = { type: 'string' }
const fields = (properties: Record<string, JsonSchema>, required = Object.keys(properties)) => ({
 type: 'object' as const, additionalProperties: false, required, properties,
})
/** What the customer asks for, never the words they wrote. */
const requestedLine = fields({ sku: string, quantity: { type: 'integer' }, reason: string, toSku: string }, ['sku', 'quantity'])
const page = { after: uuid, limit: { type: 'integer', minimum: 1, maximum: 50 } }
const list = (key: string, row: JsonSchema) => fields({ [key]: { type: 'array', items: row }, nextCursor: uuid }, [key])
const read: ToolDefinition['classify'] = ({ limit, caseId, orderId }) => [{ class: 'standard', facts: { measure: caseId || orderId ? 1 : Number(limit ?? 25) } }]
const external: ToolDefinition['classify'] = () => [{ class: 'external', facts: { counterparty: 'known', measure: 1 } }]
const dispatch = surface.tools.find(t => t.name === 'stall.shipment.dispatch')!
const prepareRefund = surface.tools.find(t => t.name === 'stall.return.prepare_refund')!
const accept = surface.tools.find(t => t.name === 'stall.return.accept')!
const parcel = (args: Record<string, unknown>) => ({ orderId: String(args.orderId), revision: String(args.revision), ...(args.trackingNumber === undefined ? {} : { tracking: { trackingCode: String(args.trackingNumber) } }) })
/** What to do about an order that no yes could send. */
const notSent = (error: unknown) => 'No parcel was sent. ' + ({
 ADDRESS_DECISION: 'Tell the owner what differs. The choice is made on the order in the desk; stall.work.list shows when it is.',
 TAX_OPEN: 'The owner was not asked. Find the order in stall.work.list: record_tax says who does what. Send it once the list shows dispatch for it, with the revision it has then.',
 TRACKING_USED: 'Check the number on the label. If it is right, a person sends this order from the desk.',
 CHANGED: 'Read the order again with stall.order.list. If it is still reserved, call with its current revision and a new idempotency key.',
}[error instanceof Problem ? error.code : ''] ?? 'Find the order in stall.work.list. It says what has to happen first and who does it.')
const maybeSent = 'Do not resubmit. A parcel may be pending or already dispatched. Check stall.order.list and ask the owner to refresh the shop and match the original parcel in Pier.'
/** The parcel is saved before Pier is asked, so the order tells a send that never began from one that may have gone.
 * After the owner's yes the error goes on as it is: the approval then reads as unclear, not as refused. */
async function dispatchRefusal(ctx: ToolContext, orderId: unknown, error: unknown): Promise<never> {
 const begun = await ctx.db.prepare("SELECT 1 FROM st_orders WHERE id=? AND coalesce(json_extract(value_json,'$.shipment.status'),'draft')<>'draft'").bind(String(orderId)).first()
 if (!begun) return commerceRefusal(error, { next: notSent(error) })
 if (ctx.approvers.length) throw error
 return commerceRefusal(error, { uncertain: true, next: maybeSent })
}
const explanation = 'Your request meets the published return rules. The shop will inspect the goods on receipt.'

export function operationTools(env: Bindings, door: BusinessDoor) {
 return [
  defineTool({
   ...surface.tools.find(t => t.name === 'stall.order.list')!, classes: ['standard'], classify: read,
   inputSchema: fields({ ...page, orderId: uuid }, []),
   outputSchema: list('orders', fields({ orderId: uuid, revision: uuid, status: string, shipment: string, service: string })),
   async run({ after = '', limit = 25, orderId = null }, { db }) {
    const { results } = await db.prepare(`SELECT id AS orderId,revision,CASE WHEN coalesce(json_extract(value_json,'$.shipment.status'),'draft')='draft' AND coalesce(json_array_length(value_json,'$.shipment.dispatches'),0)=0
     AND EXISTS(SELECT 1 FROM json_each(value_json,'$.refunds') r WHERE json_extract(r.value,'$.kind')='cancellation' AND json_extract(r.value,'$.status')='succeeded')
     THEN 'canceled' ELSE json_extract(value_json,'$.status') END AS status,
     coalesce(json_extract(value_json,'$.shipment.status'),'none') AS shipment,
     coalesce(json_extract(value_json,'$.shipping.service.kind'),'ship') AS service
     FROM st_orders WHERE id>? AND (? IS NULL OR id=?) AND json_extract(value_json,'$.payment') IS NOT NULL
     AND json_extract(value_json,'$.erasedAt') IS NULL ORDER BY id LIMIT ?`)
     .bind(after, orderId, orderId, Number(limit)+1).all<{orderId:string}>()
    const orders = results.slice(0, Number(limit))
    return { result: { orders, ...(results.length > orders.length ? { nextCursor: orders.at(-1)!.orderId } : {}) } }
   },
  }),
  defineTool({
   ...dispatch, classes: ['external'],
   async classify(args, ctx, completed) {
    if (!completed && !ctx.approvers.length) await checkDispatch(ctx.db, parcel(args)).catch(error => dispatchRefusal(ctx, args.orderId, error))
    return external(args, ctx, completed)
   },
   target: args => ({ kind: 'order', id: String(args.orderId) }),
   inputSchema: fields({ orderId: uuid, revision: uuid, trackingNumber: { type: 'string', minLength: 1, maxLength: 100 } }, ['orderId', 'revision']),
   outputSchema: fields({ orderId: uuid, revision: uuid, status: { const: 'shipped' }, parcelId: uuid }),
   summary: (args, { db }) => dispatchSummary(db, args),
   async run(args, ctx) {
    const actor = await businessActor(door, ctx, dispatch)
    authorizeCommand(actor, 'shipment.approve')
    try {
     const connected = env.RER_DEMO === '1' ? env : await withConnections(env)
     const order = await dispatchReserved(connected, actor, parcel(args), ctx.operationId)
     return { result: { orderId: order.id, revision: order.revision, status: order.status, parcelId: order.shipment!.id } }
    } catch (error) { return dispatchRefusal(ctx, args.orderId, error) }
   },
  }),
  defineTool({
   ...surface.tools.find(t => t.name === 'stall.return.list')!, classes: ['standard'], classify: read,
   inputSchema: fields({ ...page, caseId: uuid }, []),
   outputSchema: list('cases', fields({ caseId: uuid, orderId: uuid, revision: uuid, orderRevision: uuid,
    kind: string, state: string, lines: { type: 'array', items: requestedLine }, hasNote: { type: 'boolean' },
    routine: { type: 'boolean' }, received: { type: 'boolean' }, inspected: { type: 'boolean' } })),
   async run({ after = '', limit = 25, caseId = null }, { db }) {
    const { results } = await db.prepare(`SELECT c.id AS caseId,c.order_id AS orderId,c.revision,o.revision AS orderRevision,c.kind,c.state,
     c.lines_json AS linesJson,c.note IS NOT NULL AS hasNote,EXISTS(SELECT 1 FROM st_return_events WHERE case_id=c.id AND text=?) AS routine,
     r.id IS NOT NULL AS received,r.inspection_json IS NOT NULL AS inspected
     FROM st_return_cases c JOIN st_orders o ON o.id=c.order_id LEFT JOIN st_return_receipts r ON r.request_id=c.id
     WHERE c.id>? AND (? IS NULL OR c.id=?) AND json_extract(o.value_json,'$.erasedAt') IS NULL ORDER BY c.id LIMIT ?`)
     .bind(routineNotice, after, caseId, caseId, Number(limit)+1).all<{caseId:string; linesJson:string; hasNote:number; routine:number; received:number; inspected:number}>()
    const cases = results.slice(0, Number(limit)).map(({linesJson, hasNote, routine, received, inspected, ...row}) =>
     ({...row, lines: (JSON.parse(linesJson) as CaseLine[]).map(({ sku, quantity, reason, toSku }) => ({ sku, quantity, ...(reason ? { reason } : {}), ...(toSku ? { toSku } : {}) })),
      hasNote: !!hasNote, routine: !!routine, received: !!received, inspected: !!inspected}))
    return { result: { cases, ...(results.length > cases.length ? { nextCursor: cases.at(-1)!.caseId } : {}) } }
   },
  }),
  defineTool({
   ...accept, classes: ['external'], classify: external,
   target: args => ({ kind: 'return', id: String(args.caseId) }),
   inputSchema: fields({ caseId: uuid, revision: uuid, orderRevision: uuid }),
   outputSchema: fields({ caseId: uuid, state: { const: 'accepted' } }),
   summary: (args, { db }) => acceptSummary(db, args, explanation),
   async run(args, ctx) {
    const actor = await businessActor(door, ctx, accept)
    authorize(actor, 'admin')
    try {
     const result = await decideReturn(env, actor, {
      caseId: args.caseId, revision: args.revision, decision: 'accept', explanation,
     }, String(args.orderRevision))
     return { result: { caseId: args.caseId, state: result.state } }
    } catch (error) { commerceRefusal(error) }
   },
  }),
  defineTool({
   ...prepareRefund, classes: ['standard'], classify: () => [{ class: 'standard', facts: { measure: 1 } }],
   target: args => ({ kind: 'order', id: String(args.orderId) }),
   inputSchema: fields({ orderId: uuid, revision: uuid, caseId: uuid }),
   outputSchema: fields({ orderId: uuid, revision: uuid, refundId: uuid, status: { const: 'draft' },
    amountCents: { type: 'integer', minimum: 1 } }),
   summary: (args, { db }) => caseRefundSummary(db, args),
   async run(args, ctx) {
    const actor = await businessActor(door, ctx, prepareRefund)
    authorizeCommand(actor, 'refund.prepare')
    try {
     const connected = env.RER_DEMO === '1' ? env : await withConnections(env)
     const canceled = await env.DB.prepare("SELECT 1 FROM st_return_cases WHERE id=? AND kind='cancellation'").bind(String(args.caseId)).first()
     const order = await refundCommand(connected, actor, 'refund.prepare', { ...args, reason: canceled ? 'Accepted cancellation' : 'Inspected return' })
     const { id, amountCents, status } = order.refunds.at(-1)!
     return { result: { orderId: order.id, revision: order.revision, refundId: id, amountCents, status } }
    } catch (error) { commerceRefusal(error) }
   },
  }),
 ]
}
