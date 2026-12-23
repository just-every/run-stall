import surface from '../../agent-surface.json'
import type { Bindings } from '../auth.server'
import { defineTool, ToolRefusal, type JsonSchema } from '../modules/agent-door/index.ts'
import { businessActor, commerceRefusal, type BusinessDoor } from './agent-authority'
import { commit } from './access'
import { historicalOrders } from './customers/order-history'
import { withConnections } from './connections'
import { exactRevision } from './fulfilment'
import { actorLabel, canceledOrder, fail, refundedCents, type Order } from './model'
import { stripeRefundSchema, stripeRefundView } from './order-refund-view'
import { noticeSchema, noticeView } from './order-notices'
import { customerCases, openCase, orderCases } from './returns/cases'
import { eligibility } from './returns/eligibility'
import { loadPolicy, reasons } from './returns/policy'
import { refreshShipments } from './shipment-sync'
import { movedSchema, movedView, orderNumber } from './source-orders'
import { readOrder } from './store'

const uuid = { type: 'string', format: 'uuid' }
const string = { type: 'string' }
const boolean = { type: 'boolean' }
const cents = { type: 'integer', minimum: 0 }
const currency = { type: 'string', pattern: '^[A-Z]{3}$' }
const count = { type: 'integer', minimum: 0 }
const text = (maxLength: number) => ({ type: 'string', minLength: 1, maxLength })
const list = (items: JsonSchema) => ({ type: 'array', items })
const fields = (properties: Record<string, JsonSchema>, optional: string[] = []) => ({
 type: 'object' as const, additionalProperties: false, properties,
 required: Object.keys(properties).filter(key => !optional.includes(key)),
})
const find = surface.tools.find(t => t.name === 'stall.order.find')!
const request = surface.tools.find(t => t.name === 'stall.return.request')!

const plain = (value: string) => value.trim().replace(/^#/, '').toLowerCase()
const matches = (order: Order, reference: string) => [
 order.id, order.id.slice(0, 8), orderNumber(order), order.shipment?.reference,
 ...(order.shipment?.dispatches ?? []).flatMap(d => [d.reference, ...d.tracking.map(t => t.trackingCode)]),
].some(value => value && plain(value) === reference)

const caseFields = fields({
 caseId: uuid, kind: string, state: string, items: list(fields({ sku: string, quantity: count, reason: string }, ['reason'])),
 requestedAt: string, decision: string,
}, ['decision'])
type Case = Awaited<ReturnType<typeof customerCases>>[number]
const caseView = (row: Case) => ({
 caseId: row.id, kind: row.kind, state: row.state, requestedAt: row.createdAt,
 items: row.lines.map(({ sku, quantity, reason }) => ({ sku, quantity, ...(reason ? { reason } : {}) })),
 ...(row.decision ? { decision: row.decision } : {}),
})

export function customerTools(env: Bindings, door: BusinessDoor) {
 const connect = async () => env.RER_DEMO === '1' ? env : await withConnections(env)
 return [
  defineTool({
   ...find, classes: ['standard'], untrusted: true,
   classify: () => [{ class: 'standard', facts: { measure: 1 } }],
   inputSchema: fields({ customerEmail: text(320), reference: text(200) }, ['reference']),
   outputSchema: fields({
    orders: list(fields({
     orderId: uuid, number: string, revision: uuid, placedAt: string, status: string, service: string,
     estimatedDelivery: fields({ earliest: string, latest: string }),
     currency, totalCents: cents, refundedCents: cents,
     items: list(fields({ sku: string, name: string, quantity: count })),
     parcels: list(fields({ shippedAt: string, deliveryStatus: string, tracking: list(fields({ code: string, url: string }, ['code', 'url'])),
      items: list(fields({ sku: string, quantity: count })) }, ['shippedAt', 'deliveryStatus'])),
     cancellation: fields({ eligible: boolean, reason: string }, ['reason']),
     returns: list(fields({ sku: string, eligible: boolean, quantity: count, reasons: list(string) })),
     returnsCloseAt: string, requests: list(caseFields),
     refunds: list(fields({ refundId: uuid, status: string, amountCents: cents })), refundedInStripe: stripeRefundSchema, mail: noticeSchema,
     movedFrom: movedSchema,
    }, ['estimatedDelivery', 'returnsCloseAt', 'refundedInStripe', 'movedFrom'])),
    more: boolean, unmatchedOrders: count,
    delivery: { enum: ['current', 'last_recorded'] },
    earlierOrders: list(fields({ number: string, system: string, placedAt: string, status: string, currency, totalCents: cents, refundedCents: cents,
     items: list(fields({ sku: string, name: string, quantity: count })) })),
    returnPolicy: fields({ windowDays: count, condition: string, feeCents: cents, returnShipping: string }),
    next: string,
   }, ['earlierOrders', 'returnPolicy', 'next']),
   async run({ customerEmail, reference }, ctx) {
    const actor = await businessActor(door, ctx, find)
    const email = String(customerEmail).trim().toLowerCase()
    const { results } = await env.DB.prepare(`SELECT value_json FROM st_orders
     WHERE lower(json_extract(value_json,'$.customerEmail'))=? AND json_extract(value_json,'$.payment') IS NOT NULL
     AND json_extract(value_json,'$.erasedAt') IS NULL ORDER BY json_extract(value_json,'$.createdAt') DESC,id LIMIT 51`)
     .bind(email).all<{ value_json: string }>()
    const recorded = results.slice(0, 50).map(row => JSON.parse(row.value_json) as Order)
    let history = recorded, current = true
    try {
     const seen = await refreshShipments(await connect(), actor, recorded)
     history = seen.orders
     current = !seen.shipmentSync.error
    } catch (error) { commerceRefusal(error) }
    const wanted = reference === undefined ? null : plain(String(reference))
    const matched = wanted === null ? history : history.filter(order => matches(order, wanted))
    const shown = matched.slice(0, 10)
    const stored = await loadPolicy(env.DB), cases = await customerCases(env.DB, shown.map(order => order.id))
    const orders = await Promise.all(shown.map(async order => {
     const view = await eligibility(env, order, stored && { ...stored.value, exchanges: false }, await orderCases(env.DB, order.id))
     const canceled = canceledOrder(order), estimate = order.shipping?.estimate
     const requests = cases.filter(row => row.orderId === order.id)
     const asked = requests.find(row => row.kind === 'cancellation' && ['requested', 'accepted'].includes(row.state))
     const skuOf = new Map(order.lines.map(line => [line.itemId, line.sku]))
     return {
      orderId: order.id, number: orderNumber(order), revision: order.revision, placedAt: order.createdAt,
      status: canceled ? 'canceled' : order.shipment?.dispatches?.length && order.status !== 'shipped' ? 'partly_shipped' : order.status,
      service: order.shipping?.service.kind ?? 'ship',
      ...(estimate ? { estimatedDelivery: { earliest: estimate.earliest, latest: estimate.latest } } : {}),
      currency: order.currency.toUpperCase(), totalCents: order.totalCents,
      refundedCents: refundedCents(order),
      items: order.lines.map(({ sku, name, quantity }) => ({ sku, name, quantity })),
      parcels: (order.shipment?.dispatches ?? []).map(d => ({
       ...(d.shippedAt ? { shippedAt: d.shippedAt } : {}), ...(d.deliveryStatus ? { deliveryStatus: d.deliveryStatus } : {}),
       tracking: d.tracking.map(t => ({ ...(t.trackingCode ? { code: t.trackingCode } : {}), ...(t.trackingUrl ? { url: t.trackingUrl } : {}) })),
       items: (d.lines ?? []).flatMap(line => skuOf.has(line.itemId) ? [{ sku: skuOf.get(line.itemId)!, quantity: Math.trunc(Number(line.quantity)) }] : []),
      })),
      cancellation: canceled ? { eligible: false, reason: 'This order was already canceled and refunded.' }
       : asked && view.cancellation.eligible ? { eligible: false, reason: `A cancellation is already ${asked.state}. See requests.` } : view.cancellation,
      returns: canceled ? [] : view.lines.map(({ sku, eligible, remaining, reasons }) => ({ sku, eligible, quantity: remaining, reasons })),
      ...(view.returnsOpen?.endsAt ? { returnsCloseAt: view.returnsOpen.endsAt } : {}),
      requests: requests.map(caseView),
      refunds: order.refunds.map(({ id, status, amountCents }) => ({ refundId: id, status, amountCents })), ...stripeRefundView(order), mail: noticeView(order), ...movedView(order),
     }
    }))
    const policy = stored?.value
    // Paid orders the shop brought along from its old system. Nothing can be sent, returned or refunded on them here.
    const past = (await historicalOrders(env.DB, email)).filter(order => order.paid && (wanted === null || plain(order.source.recordId) === wanted))
    const earlier = past.slice(0, 10).map(order => ({ number: order.source.recordId, system: order.source.system, placedAt: order.createdAt, status: order.status, currency: order.currency.toUpperCase(), totalCents: order.totalCents,
     refundedCents: refundedCents(order), items: order.lines.map(({ sku, name, quantity }) => ({ sku, name, quantity })) }))
    return { result: {
     orders, more: matched.length > shown.length || results.length > recorded.length || past.length > earlier.length,
     unmatchedOrders: history.length - matched.length, delivery: current ? 'current' : 'last_recorded',
     ...(earlier.length ? { earlierOrders: earlier } : {}),
     ...(policy ? { returnPolicy: { windowDays: policy.windowDays, condition: policy.condition, feeCents: policy.feeCents, returnShipping: policy.returnShipping } } : {}),
     ...(orders.length ? {} : { next: earlier.length
      ? 'earlierOrders were sold and sent by the shop before it moved here. Answer from them. A return, refund or change on one is made by a person, in the system it names.'
      : history.length
      ? 'This mailbox has paid orders, but none with that reference. Look again without the reference, or ask the customer to check it. Do not say whose order it is.'
      : 'This mailbox has no paid order here. Ask the customer to write from the address they ordered with. Do not search an address they only mention.' }),
    } }
   },
  }),
  defineTool({
   ...request, classes: ['standard'], classify: () => [{ class: 'standard', facts: { measure: 1 } }],
   target: args => ({ kind: 'order', id: String(args.orderId) }),
   inputSchema: fields({
    orderId: uuid, revision: uuid, kind: { enum: ['cancellation', 'return'] },
    items: { ...list(fields({ sku: text(100), quantity: { type: 'integer', minimum: 1 }, reason: { enum: Object.keys(reasons) } })), minItems: 1, maxItems: 100 },
    note: text(500),
   }, ['items', 'note']),
   outputSchema: fields({ orderId: uuid, request: caseFields, duplicate: boolean, routine: boolean, message: string }),
   summary: args => ({ target: { id: String(args.orderId) }, items: ['Record the customer’s ' + args.kind + ' request on revision ' + args.revision] }),
   async run(args, ctx) {
    const actor = await businessActor(door, ctx, request)
    try {
     let order = await readOrder(env.DB, String(args.orderId))
     if (order.erasedAt || !order.payment) fail('NOT_FOUND', 'Order not found.', 404)
     exactRevision(order, args)
     // A parcel may already have left. If the stock system cannot answer, the person deciding checks again.
     if (args.kind === 'cancellation') order = (await refreshShipments(await connect(), actor, [order])).orders[0]
     if (canceledOrder(order)) fail('NOT_ELIGIBLE', 'This order was already canceled and refunded.')
     const guard = env.DB.prepare(`INSERT INTO st_guard(value) SELECT count(*) FROM st_orders
      WHERE id=? AND revision=? AND json_extract(value_json,'$.erasedAt') IS NULL`).bind(order.id, order.revision)
     const saved = await openCase(env, {
      order, channel: 'account', actor: actorLabel(actor), byAgent: true,
      write: statements => commit(env.DB, actor, [guard, ...statements]),
     }, {
      orderId: order.id, kind: args.kind, ...(args.items === undefined ? {} : { lines: args.items }),
      ...(args.note === undefined ? {} : { note: args.note }),
     })
     return { result: { orderId: order.id, request: caseView(saved.case), duplicate: saved.duplicate, routine: saved.case.mayDelegate, message: saved.message } }
    } catch (error) {
     if (error instanceof ToolRefusal) throw error
     commerceRefusal(error, { next: 'Look the order up again with stall.order.find. It shows what this customer can still ask for and any request already recorded.' })
    }
   },
  }),
 ]
}
