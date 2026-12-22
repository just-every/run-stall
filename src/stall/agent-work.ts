import surface from '../../agent-surface.json'
import type { Bindings } from '../auth.server'
import { defineTool, type JsonSchema } from '../modules/agent-door/index.ts'
import { analyticsTestOrder } from './analytics/test-mode'
import { withConnections } from './connections'
import { physicalLines, Problem, type Order } from './model'
import { parcelClaimRecords } from './parcel-claims'
import { catalogue, decimal, SCALE } from './pier'
import { netLineCents } from './promotions/paid-values'
import { routineNotice } from './returns/eligibility'
import { riskBlock } from './risk'
import { orders } from './store'
import { unresolvedRefund } from './ui/order-status'

const day = 24 * 60 * 60 * 1000

// The order of this list is the order of work. What could make a later step wrong comes
// first, then customers who are already waiting, then the ordinary queue.
const work = {
 read_message: 'This customer wrote to the shop after paying and the order has not been sent. Do not dispatch it yet. A person reads the message in the desk under Requests, because it may change the order or its address.',
 check_risk: 'A risk hold or an unfinished risk check stops this order from being sent. The owner or an administrator reviews it in the desk.',
 resolve_shortfall: 'This order is paid and Pier could not hold all of its units. A person restocks in Pier and reconciles the order, or agrees something else with the customer. Do not dispatch it.',
 reserve_stock: 'This order is paid and its stock is not reserved. A person reconciles it in the desk.',
 resolve_claim: 'A parcel claim is open and the customer has neither a refund nor a replacement recorded against it. A person closes it on the order.',
 finish_refund: 'This refund is recorded and the customer has not been paid. A person approves, reconciles or retries it on the order.',
 prepare_refund: 'The returned goods are inspected and approved and no refund is drafted.',
 accept_return: 'This return request meets the published rules and waits for an answer.',
 decide_request: 'This request needs a personal answer. A person decides it in the desk under Requests.',
 finish_shipment: 'Delivery of this order was started or changed by hand, or it is a pickup, local delivery or partly refunded order. A person finishes it in the desk.',
 dispatch: 'This order is paid and fully reserved, and nothing holds it. Send the oldest first.',
} as const
type Kind = keyof typeof work
const kinds = Object.keys(work) as Kind[]
type Step = { do: Kind; since: string; orderId: string; orderRevision: string; caseId?: string; caseRevision?: string; amountCents?: number }
type Call = (step: Step) => { tool: string; arguments: Record<string, string> }
// Steps an agent may take, as the exact call. Every other step belongs to a person.
const agentCalls: Partial<Record<Kind, Call>> = {
 prepare_refund: step => ({ tool: 'stall.return.prepare_refund', arguments: { caseId: step.caseId!, orderId: step.orderId, revision: step.orderRevision } }),
 accept_return: step => ({ tool: 'stall.return.accept', arguments: { caseId: step.caseId!, revision: step.caseRevision!, orderRevision: step.orderRevision } }),
 dispatch: step => ({ tool: 'stall.shipment.dispatch', arguments: { orderId: step.orderId, revision: step.orderRevision } }),
}

const uuid = { type: 'string', format: 'uuid' }
const string = { type: 'string' }
const instant = { type: 'string', format: 'date-time' }
const count = { type: 'integer', minimum: 0 }
const units = { type: 'number', minimum: 0 }
const fields = (properties: Record<string, JsonSchema>, required = Object.keys(properties)) => ({
 type: 'object' as const, additionalProperties: false, required, properties,
})
const amount = fields({ count, cents: count })

/** What each unsent unit is worth to the customer. An order nobody has sent is owed in full. */
function unsentCents(order: Order, paid: number) {
 if (!['paid', 'reserved', 'shortfall'].includes(order.status) || !physicalLines(order.lines).length) return 0
 const parcels = order.shipment?.dispatches ?? []
 if (!parcels.length) return paid
 const sent = new Map<string, bigint>()
 for (const { lines = [] } of parcels) for (const line of lines) sent.set(line.itemId, (sent.get(line.itemId) ?? 0n) + decimal(line.quantity))
 return Math.min(paid, physicalLines(order.lines).reduce((sum, line) => {
  const all = BigInt(line.quantity) * SCALE, left = all - (sent.get(line.itemId!) ?? 0n)
  return left > 0n ? sum + Number(BigInt(netLineCents(order, line)) * left / all) : sum
 }, 0))
}

async function readStock(env: Bindings, live: Order[], now: number) {
 try {
  const { items } = await catalogue(env.RER_DEMO === '1' ? env : await withConnections(env))
  const since = new Date(now - 7 * day).toISOString()
  const sold = new Map<string, number>(), short = new Map<string, number>()
  for (const order of live) {
   if (order.createdAt >= since) for (const line of physicalLines(order.lines)) sold.set(line.sku, (sold.get(line.sku) ?? 0) + line.quantity)
   if (order.status === 'shortfall') for (const line of physicalLines(order.lines)) {
    const held = (order.reservation?.lines ?? []).find(entry => entry.itemId === line.itemId)
    const missing = BigInt(line.quantity) * SCALE - (held ? decimal(held.reserved) : 0n)
    if (missing > 0n) short.set(line.sku, (short.get(line.sku) ?? 0) + Number(missing) / Number(SCALE))
   }
  }
  const rows = items.flatMap(({ sku, name, available }) => {
   if (available === undefined) return []
   const row = { sku, name, available: Number(available), soldLast7Days: sold.get(sku) ?? 0, shortForPaidOrders: short.get(sku) ?? 0 }
   return [{ ...row, restock: row.available <= 0 || row.shortForPaidOrders > 0 || row.available < row.soldLast7Days }]
  })
  rows.sort((a, b) => Number(b.restock) - Number(a.restock) || b.shortForPaidOrders - a.shortForPaidOrders || a.available - b.available || a.sku.localeCompare(b.sku))
  return { read: true, products: rows }
 } catch (error) {
  // The rest of the list stands without Pier. Say so instead of showing zero stock.
  if (error instanceof Problem) return { read: false, reason: 'Pier stock could not be read. Do not treat it as zero.', products: [] }
  throw error
 }
}

type Case = { caseId: string; caseRevision: string; orderId: string; state: string; since: string; routine: number; inspected: number }

async function readWork(env: Bindings) {
 const db = env.DB, now = Date.now(), recent = new Date(now - 7 * day).toISOString()
 const [all, claims, held, messages, cases] = await Promise.all([
  orders(db), parcelClaimRecords(db),
  db.prepare(`SELECT o.id FROM st_orders o WHERE json_extract(o.value_json,'$.status')='reserved' AND ${riskBlock('o.id')}`).all<{ id: string }>(),
  db.prepare(`SELECT lower(email) AS email,lower(trim(order_reference)) AS reference,received_at AS receivedAt FROM st_contact_messages
   WHERE review_reason IS NOT 'honeypot' ORDER BY received_at`).all<{ email: string; reference: string | null; receivedAt: number }>(),
  db.prepare(`SELECT c.id AS caseId,c.revision AS caseRevision,c.order_id AS orderId,c.state,coalesce(r.created_at,c.created_at) AS since,
   EXISTS(SELECT 1 FROM st_return_events WHERE case_id=c.id AND text=?) AS routine,
   EXISTS(SELECT 1 FROM json_each(r.inspection_json,'$.groups') g WHERE json_extract(g.value,'$.approved')=1) AS inspected
   FROM st_return_cases c LEFT JOIN st_return_receipts r ON r.request_id=c.id WHERE c.state IN ('requested','accepted')`).bind(routineNotice).all<Case>(),
 ])
 const current = all.filter(order => !order.erasedAt)
 const paid = new Map(current.filter(order => order.payment && order.analyticsExcluded !== 'imported').map(order => [order.id, order]))
 const riskHeld = new Set(held.results.map(row => row.id))
 const steps: Step[] = []
 const add = (kind: Kind, order: Order, since: string, more: Partial<Step> = {}) =>
  steps.push({ do: kind, since, orderId: order.id, orderRevision: order.revision, ...more })
 const unpaid = { goodsNotSent: { count: 0, cents: 0 }, refundsNotPaid: { count: 0, cents: 0 }, openClaims: { count: 0, cents: 0 } }
 const owe = (key: keyof typeof unpaid, order: Order, cents: number) => {
  if (cents > 0 && !analyticsTestOrder(order)) { unpaid[key].count++; unpaid[key].cents += cents }
 }

 for (const order of paid.values()) {
  const refund = unresolvedRefund(order)
  const settled = order.refunds.filter(entry => entry.status === 'succeeded' || entry === refund).reduce((sum, entry) => sum + entry.amountCents, 0)
  const kept = Math.max(0, order.totalCents - settled), unsent = unsentCents(order, kept)
  if (refund) {
   add('finish_refund', order, refund.startedAt ?? refund.approval?.at ?? order.createdAt, { amountCents: refund.amountCents })
   owe('refundsNotPaid', order, refund.amountCents)
  }
  for (const claim of claims) if (claim.orderId === order.id && !claim.resolution) {
   add('resolve_claim', order, claim.openedAt, { amountCents: kept - unsent })
   owe('openClaims', order, kept - unsent)
  }
  owe('goodsNotSent', order, unsent)
  if (!['paid', 'reserved', 'shortfall'].includes(order.status) || !physicalLines(order.lines).length) continue

  // An unverified sender may name any order, so a message only asks for a person's eyes.
  const message = messages.results.findLast(entry => entry.receivedAt >= Date.parse(order.createdAt)
   && (entry.reference === order.id || (!!order.customerEmail && entry.email === order.customerEmail.toLowerCase())))
  if (message) { add('read_message', order, new Date(message.receivedAt).toISOString()); continue }
  const kind: Kind = riskHeld.has(order.id) ? 'check_risk'
   : order.status === 'shortfall' ? 'resolve_shortfall'
   : order.status === 'paid' ? 'reserve_stock'
   : order.shipment || order.pickup || order.substitution || (order.shipping && order.shipping.service.kind !== 'ship') || refund
     || order.refunds.some(entry => entry.status === 'succeeded') ? 'finish_shipment' : 'dispatch'
  add(kind, order, order.payment!.paidAt)
 }
 for (const { caseId, caseRevision, orderId, state, since, routine, inspected } of cases.results) {
  const order = paid.get(orderId)
  if (!order) continue
  if (state === 'requested') add(routine ? 'accept_return' : 'decide_request', order, since, { caseId, caseRevision })
  else if (inspected && !order.refunds.some(refund => refund.returnCaseId === caseId || refund === unresolvedRefund(order)))
   add('prepare_refund', order, since, { caseId, caseRevision })
 }
 steps.sort((a, b) => kinds.indexOf(a.do) - kinds.indexOf(b.do) || a.since.localeCompare(b.since) || a.orderId.localeCompare(b.orderId))

 const waiting = current.filter(order => !order.payment && !order.checkoutExpiredAt && !order.bankTransferArchived && order.createdAt >= recent)
 const live = [...paid.values()].filter(order => !analyticsTestOrder(order))
 return {
  observedAt: new Date(now).toISOString(), steps,
  owedToCustomers: { currency: 'USD', ...unpaid, totalCents: Object.values(unpaid).reduce((sum, { cents }) => sum + cents, 0) },
  unpaidCheckouts: { count: waiting.length, cents: waiting.reduce((sum, order) => sum + order.totalCents, 0) },
  messagesLast7Days: messages.results.filter(entry => entry.receivedAt >= now - 7 * day).length,
  stock: await readStock(env, live, now),
 }
}

function present(step: Step) {
 const { do: kind, since, orderId, caseId, amountCents } = step, call = agentCalls[kind]?.(step)
 return { do: kind, by: call ? 'agent' : 'person', why: work[kind], since, orderId, ...(caseId ? { caseId } : {}),
  ...(amountCents === undefined ? {} : { amountCents }), ...(call ? { call } : {}) }
}

export function workTool(env: Bindings) {
 return defineTool({
  ...surface.tools.find(tool => tool.name === 'stall.work.list')!, classes: ['standard'],
  classify: ({ limit }) => [{ class: 'standard', facts: { measure: Number(limit ?? 50) } }],
  inputSchema: fields({ by: { enum: ['agent', 'person'] }, limit: { type: 'integer', minimum: 1, maximum: 50 } }, []),
  outputSchema: fields({
   observedAt: instant, total: count,
   steps: { type: 'array', items: fields({
    do: { enum: kinds }, by: { enum: ['agent', 'person'] }, why: string, since: instant, orderId: uuid, caseId: uuid, amountCents: count,
    call: fields({ tool: string, arguments: fields({ orderId: uuid, caseId: uuid, revision: uuid, orderRevision: uuid }, ['revision']) }),
   }, ['do', 'by', 'why', 'since', 'orderId']) },
   owedToCustomers: fields({ currency: { const: 'USD' }, goodsNotSent: amount, refundsNotPaid: amount, openClaims: amount, totalCents: count }),
   unpaidCheckouts: amount, messagesLast7Days: count,
   stock: fields({ read: { type: 'boolean' }, reason: string, products: { type: 'array', items: fields({
    sku: string, name: string, available: units, soldLast7Days: units, shortForPaidOrders: units, restock: { type: 'boolean' },
   }) } }, ['read', 'products']),
  }),
  async run({ by, limit = 50 }) {
   const { steps, observedAt, ...rest } = await readWork(env)
   const rows = steps.map(present).filter(step => by === undefined || step.by === by)
   return { result: { observedAt, total: rows.length, steps: rows.slice(0, Number(limit)), ...rest } }
  },
 })
}
