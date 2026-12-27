import { currencyCode, inShopCurrency } from './market'
import surface from '../../agent-surface.json'
import type { Bindings } from '../auth.server'
import { defineTool, type JsonSchema } from '../modules/agent-door/index.ts'
import { analyticsTestOrder } from './analytics/test-mode'
import { withConnections } from './connections'
import { reminderMailEnabled } from './customers/recovery'
import { addressChoice, addressLine, addressUndecided } from './address-change'
import { asksPierAgain, canceledOrder, disputeOf, physicalLines, Problem, shortageDraft, unrecordedCents, unrecordedRefunds, type OpenTax, type Order } from './model'
import { personalAgentPrefix } from './personal-grants'
import { parcelClaimRecords } from './parcel-claims'
import { otherPlaces } from './elsewhere'
import { catalogue, decimal, freeStock, pierConfigured, pierState, SCALE } from './pier'
import { explainRefusal, mailNames, openNotices, untaken } from './order-notices'
import { settledInStripe } from './payment-labels'
import { netLineCents } from './promotions/paid-values'
import { refundValue } from './refund-values'
import { routineGuards } from './returns/decide'
import { fulfillmentStarted, routineNotice, type CaseRow } from './returns/eligibility'
import { approvedQuantities, parseInspection } from './returns/inspection'
import { riskBlock } from './risk'
import { refreshShipments } from './shipment-sync'
import { readHolds } from './stock-holds'
import { pierNotice } from './pier-holds'
import { orders } from './store'
import { taxCommerceState } from './tax/commerce'
import { openTax, taxTransactionDue, unresolvedRefund, wholePaymentBack, wholeRefundDue } from './ui/order-status'

const day = 24 * 60 * 60 * 1000

// The order of this list is the order of work. What could make a later step wrong comes
// first, then customers who are already waiting, then the ordinary queue.
const work = {
 read_message: 'This customer wrote to the shop after paying and the order has not been sent. Do not dispatch it yet. A person reads the message in the desk under Requests, because it may change the order or its address.',
 check_risk: 'A risk hold or an unfinished risk check stops this order from being sent. The owner or an administrator reviews it in the desk.',
 record_tax: 'Stripe does not hold the sales tax of this order, or of a refund on it, yet.',
 resolve_shortfall: 'This order is paid and Pier could not hold all of its units. When the goods are in Pier, they are set aside there with pier.orders.reserve, or by a person with Reserve newly available stock on the order in Pier. Then a person reconciles the order here. Until then the shop offers them to everybody. Otherwise a person agrees something else with the customer, or cancels the order under More actions, which drafts the whole refund. Do not dispatch it.',
 reserve_stock: 'This order is paid and its stock is not reserved. A person reconciles it in the desk.',
 decide_address: 'This order was paid with another delivery address than postage was worked out for. A person decides on the order: send it anyway, ask the customer first, or cancel it. Do not dispatch it.',
 resolve_claim: 'A parcel claim is open and the customer has neither a refund nor a replacement recorded against it. A person closes it on the order.',
 finish_refund: 'This refund is recorded and the customer has not been paid. A person approves, reconciles or retries it on the order.',
 settle_refund: 'Stall cannot draft this refund for you. Part of the payment was already refunded, its sales tax is unsettled, another refund draft is in the way, or goods left after the cancellation was accepted. A person settles it with the customer. Do not dispatch the order.',
 prepare_refund: 'The returned goods are inspected and approved and no refund is drafted.',
 refund_cancellation: 'The shop accepted this cancellation before anything was sent and no refund is drafted. Draft the whole refund. Never dispatch this order.',
 accept_return: 'This return request meets the published rules and waits for an answer.',
 decide_request: 'This request needs a personal answer. A person decides it in the desk under Requests.',
 finish_shipment: 'Delivery of this order was started or changed by hand, or it is a pickup, local delivery or partly refunded order. A person finishes it in the desk.',
 dispatch: 'This order is paid and fully reserved, and nothing holds it. Send the oldest first.',
 check_mail: 'A person looks for this mail among the sent messages in the mail service. Then they open the order in the desk and select “It was sent” or “It was not sent: send it now”. Never send it again yourself.',
 tell_customer: 'The customer has not had the mail about a parcel that an agent sent or a return that an agent accepted. A person sends it from the order in the desk.',
} as const
/** Who settles an open tax depends on why it is open. The order's own message says why. */
function taxWork(order: Order, { message, refundId }: OpenTax, canceled: boolean, restored: boolean) {
 const waits = refundId ? order.refunds.some(refund => refund.id === refundId && refund.failedAt) ? 'This refund failed, so the sale owes its sales tax again. Only the tax record is open. Until it is closed, Stripe Tax counts too little tax for this sale.' : 'The customer has this refund. Only the tax record is open.'
  : canceled ? 'Its cancellation is accepted. The refund can be drafted once Stripe holds the tax. Never send this order.'
  : 'Until then nothing can be sent, downloaded or refunded from this order.'
 const who = wholeRefundDue(order) ? 'Do not send this order. Stripe can never record its sales tax. A person who may refund opens the order, prepares the refund of the whole payment and approves it. Stall refuses any other refund on it.'
  : taxTransactionDue(order) ? `The owner looks for the transaction in Stripe, under Tax, Transactions, and enters its ID on the order. ${waits}`
  : restored ? `This shop was restored from an archive. Stall asks Stripe again after the owner reviews taxed sales in Settings. ${waits}`
  : `Stall asks Stripe again by itself, every minute for an hour and then twice an hour. A person acts only if the reason names something to put right. ${waits}`
 return `${who} Reason: ${message}`
}
const shopperNote = 'The customer left a note or gift wish at checkout. Tell a person: its words are on the order in the desk and on the packing slip, and the parcel should follow them where the shop agrees.'
const soldOut = 'Someone else got these goods before this order was paid. Stall drafted the whole refund and no money has gone back. A person approves the refund on the order, or restocks in Pier, chooses Reserve newly available stock on the order there and reconciles the order here, which removes the draft, or agrees something else with the customer. Do not dispatch it.'
const askingPier = 'This order is paid and Pier has not set its stock aside yet. Stall offers these pieces to nobody else and asks Pier again every minute. If it stays here, a person looks at the connection to Pier and reconciles the order in the desk.'
const unrecordedRefund = 'Someone refunded this amount in Stripe itself. The customer gets it from Stripe and the sales totals already subtract it. The order does not say yet what it was for. The owner or an administrator opens the order, records the refund and names the goods if it was for goods. No stock has moved for it: goods that come back need a return. Do not draft another refund and do not dispatch the order.'
const disputedPayment = {
 open: 'The customer’s bank took this payment back, and the dispute is open in Stripe. A person answers it there, before the date Stripe names. Do not dispatch the order or draft a refund. If the shop wins, this step goes away by itself.',
 lost: 'The customer’s bank took this payment back for good. The sales totals already subtract it. The owner or an administrator opens the order and records it. Do not draft a refund and do not dispatch the order.',
}
const failedInStripe = 'Someone refunded this amount in Stripe itself, and Stripe says it failed, so the customer does not have it. The sales totals no longer subtract it. Nobody recorded what it was for. The owner or an administrator decides whether it is still owed, and clears it on the order.'
const failedAfterPaid = (code?: string) => `Stripe first reported this refund as paid and it failed later${code && code !== 'unknown' ? ` (${code})` : ''}. The money is back with the shop and the customer does not have it. A person prepares and approves a new refund on the order, or pays the customer another way. Do not tell the customer that the money is on its way.`
type Kind = keyof typeof work
const kinds = Object.keys(work) as Kind[]
type Step = { do: Kind; since: string; orderId: string; orderRevision: string; caseId?: string; caseRevision?: string; amountCents?: number; currency?: string; why?: string; test?: true }
type Call = (step: Step) => { tool: string; arguments: Record<string, string> }
// Steps an agent may take, as the exact call. Every other step belongs to a person.
const agentCalls: Partial<Record<Kind, Call>> = {
 prepare_refund: step => ({ tool: 'stall.return.prepare_refund', arguments: { caseId: step.caseId!, orderId: step.orderId, revision: step.orderRevision } }),
 refund_cancellation: step => ({ tool: 'stall.return.prepare_refund', arguments: { caseId: step.caseId!, orderId: step.orderId, revision: step.orderRevision } }),
 accept_return: step => ({ tool: 'stall.return.accept', arguments: { caseId: step.caseId!, revision: step.caseRevision!, orderRevision: step.orderRevision } }),
 dispatch: step => ({ tool: 'stall.shipment.dispatch', arguments: { orderId: step.orderId, revision: step.orderRevision } }),
}

// A shop's own credential drafts through the command API and never sends, accepts or pays.
const ownAgent: Partial<Record<Kind, string>> = {
 dispatch: 'Draft the parcel with the shipment.prepare command. A person approves it on the order.',
 prepare_refund: 'Draft the refund with the refund.prepare command. A person approves it on the order.',
 refund_cancellation: 'A person drafts and approves the whole refund on the order.',
 accept_return: 'A person accepts it in the desk under Requests.',
}

const uuid = { type: 'string', format: 'uuid' }
const string = { type: 'string' }
const instant = { type: 'string', format: 'date-time' }
const count = { type: 'integer', minimum: 0 }
const units = { type: 'number', minimum: 0 }
const fields = (properties: Record<string, JsonSchema>, required = Object.keys(properties)) => ({
 type: 'object' as const, additionalProperties: false, required, properties,
})
const amount = fields({ count, cents: count }), free = fields({ sku: string, name: string, available: units })
const code = { type: 'string', pattern: '^[A-Z]{3}$' }
const owedFields = (currency: JsonSchema) => fields({ currency, goodsNotSent: amount, refundsNotPaid: amount, openClaims: amount, totalCents: count })
const nothingOwed = () => ({ goodsNotSent: { count: 0, cents: 0 }, refundsNotPaid: { count: 0, cents: 0 }, openClaims: { count: 0, cents: 0 } })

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
  const connected = env.RER_DEMO === '1' ? env : await withConnections(env)
  // Holds first, then Pier, so an order that is reserved in between is seen twice and never missed.
  const holds = await readHolds(env.DB), state = pierConfigured(connected) ? await pierState(connected) : undefined
  const { items } = await catalogue(connected, { snapshot: state }), told = await pierNotice(env.DB), notice = told ? { notice: told.message } : {}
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
  const rows = items.flatMap(({ sku, name, available, held }) => {
   if (available === undefined) return []
   const row = { sku, name, available: Number(available), ...(held ? { heldAtPayment: held.quantity, heldUntil: held.until } : {}), soldLast7Days: sold.get(sku) ?? 0, shortForPaidOrders: short.get(sku) ?? 0 }
   // A piece that a buyer is paying for is still on the shelf.
   const left = row.available + (held?.quantity ?? 0)
   return [{ ...row, restock: left <= 0 || row.shortForPaidOrders > 0 || left < row.soldLast7Days }]
  })
  rows.sort((a, b) => Number(b.restock) - Number(a.restock) || b.shortForPaidOrders - a.shortForPaidOrders || a.available - b.available || a.sku.localeCompare(b.sku))
  if (!state) return { read: true, ...notice, products: rows }
  const find = freeStock(connected, state, holds), offered = new Set(items.map(item => item.sku)), { soldItems, ...others } = await otherPlaces(env.DB, state.orders ?? [], since)
  const shelf = (state.items as { id: string; sku: string; name: string; archived: boolean }[]).filter(item => !item.archived)
   .map(({ id, sku, name }) => ({ id, sku, name, available: Number(find(sku)!.available) }))
  const plain = ({ sku, name, available }: typeof shelf[number]) => ({ sku, name, available })
  const kept = shelf.filter(item => item.available > 0 && !offered.has(item.sku)).sort((a, b) => a.name.localeCompare(b.name))
  return { read: true, ...notice, products: rows, notInShop: { count: kept.length, products: kept.slice(0, 50).map(plain) },
   ...(others.places.length ? { elsewhere: { ...others, show: shelf.filter(item => soldItems.has(item.id) || sold.has(item.sku)).map(plain) } } : {}) }
 } catch (error) {
  // The rest of the list stands without Pier. Say so instead of showing zero stock.
  if (error instanceof Problem) return { read: false, reason: 'Pier stock could not be read. Do not treat it as zero.', products: [] }
  throw error
 }
}

/** The orders as they stand after a look at Pier. The warehouse may have sent a parcel that no one has opened in the desk yet. */
async function currentOrders(env: Bindings) {
 const recorded = await orders(env.DB), waiting = (order: Order) => !order.erasedAt && !!order.payment && !!order.reservation && ['reserved', 'shortfall'].includes(order.status)
 const unread = (reason: string) => ({ read: false, reason: `Pier shipments could not be read. A listed order may already have left. ${reason}` })
 try {
  const { orders: all, shipmentSync } = await refreshShipments(env.RER_DEMO === '1' ? env : await withConnections(env), undefined, recorded, waiting)
  return { all, shipments: shipmentSync.error ? unread(shipmentSync.error) : { read: true } }
 } catch (error) {
  if (error instanceof Problem) return { all: recorded, shipments: unread(error.message) }
  throw error
 }
}

type Case = CaseRow & { revision: string; note: string | null; policy_json: string; created_at: string; decided_at: string | null
 receivedAt: string | null; routine: number; inspection: string | null }

/** Whether the native rules would take this refund now, so the list never offers a call Stall refuses. */
function refundable(order: Order, input: { kind: string; lines?: { sku: string; quantity: number }[] }) {
 try { return !!refundValue(order, input) } catch (error) { if (error instanceof Problem) return false; throw error }
}
/** An attempt to refund a cancellation that Stall refuses because goods have since left. */
const lapsed = (order: Order, refund: Order['refunds'][number]) => refund.kind === 'cancellation' && fulfillmentStarted(order) && !['pending', 'succeeded'].includes(refund.status)

/** What differs, in words, and the postage that is missing. */
function addressStep(order: Order): Partial<Step> {
 const { chargedCents, neededCents, decision } = order.addressChange!
 return { why: `${addressLine(order)} ${decision ? 'A person is asking the customer.' : `A person decides on the order. ${addressChoice}`} Do not dispatch it.`,
  ...(neededCents === undefined ? {} : { amountCents: neededCents - chargedCents }) }
}

async function readWork(env: Bindings) {
 const db = env.DB, now = Date.now(), recent = new Date(now - 7 * day).toISOString()
 const [{ all, shipments }, claims, { restored }, held, messages, cases] = await Promise.all([
  currentOrders(env), parcelClaimRecords(db), taxCommerceState(env),
  db.prepare(`SELECT o.id FROM st_orders o WHERE json_extract(o.value_json,'$.status')='reserved' AND ${riskBlock('o.id')}`).all<{ id: string }>(),
  db.prepare(`SELECT lower(email) AS email,lower(trim(order_reference)) AS reference,received_at AS receivedAt FROM st_contact_messages
   WHERE review_reason IS NOT 'honeypot' ORDER BY received_at`).all<{ email: string; reference: string | null; receivedAt: number }>(),
  db.prepare(`SELECT c.*,r.created_at AS receivedAt,r.inspection_json AS inspection,
   EXISTS(SELECT 1 FROM st_return_events WHERE case_id=c.id AND text=?) AS routine
   FROM st_return_cases c LEFT JOIN st_return_receipts r ON r.request_id=c.id WHERE c.state IN ('requested','accepted')`).bind(routineNotice).all<Case>(),
 ])
 const current = all.filter(order => !order.erasedAt)
 const paid = new Map(current.filter(order => order.payment && order.analyticsExcluded !== 'imported').map(order => [order.id, order]))
 const riskHeld = new Set(held.results.map(row => row.id))
 const cancellations = new Map(cases.results.filter(row => row.kind === 'cancellation').map(row => [row.order_id, row]))
 const steps: Step[] = [], mailOn = reminderMailEnabled(env)
 const add = (kind: Kind, order: Order, since: string, more: Partial<Step> = {}) =>
  steps.push({ do: kind, since, orderId: order.id, orderRevision: order.revision, ...(inShopCurrency(order) ? {} : { currency: order.currency.toUpperCase() }), ...(analyticsTestOrder(order) ? { test: true } : {}), ...more })
 // One sum for each currency. A shop whose market changed can still owe money in the old one.
 const owed = new Map([[currencyCode, nothingOwed()]])
 const owe = (key: keyof ReturnType<typeof nothingOwed>, order: Order, cents: number) => {
  if (cents <= 0 || analyticsTestOrder(order)) return
  const currency = order.currency.toUpperCase(), sums = owed.get(currency) ?? nothingOwed()
  sums[key].count++; sums[key].cents += cents
  owed.set(currency, sums)
 }

 for (const order of paid.values()) {
  const cancellation = cancellations.get(order.id), started = fulfillmentStarted(order)
  const canceled = cancellation?.state === 'accepted' && !started
  const outside = unrecordedCents(order), dispute = disputeOf(order)
  const left = order.totalCents - outside - order.refunds.reduce((sum, entry) => sum + (entry.status === 'succeeded' ? entry.amountCents : 0), 0)
  if (outside) {
   // Until a person records it, no draft can be approved and nothing may be sent, so no other step on this order would work.
   add('settle_refund', order, unrecordedRefunds(order)[0].at, { amountCents: outside, why: dispute ? disputedPayment[dispute] : unrecordedRefund })
   owe('goodsNotSent', order, canceled ? 0 : unsentCents(order, Math.max(0, left)))
   continue
  }
  for (const { at, amountCents } of order.stripeRefunds ?? []) add('settle_refund', order, at, { amountCents, why: failedInStripe })
  // A failed attempt is owed only while the payment still covers it.
  const refund = left > 0 ? unresolvedRefund({ ...order, refunds: order.refunds.filter(entry => !lapsed(order, entry)) }) : undefined
  const refundCents = refund ? Math.min(refund.amountCents, left) : 0
  // An order whose tax can never be recorded is never sent: its whole payment goes back.
  const tax = openTax(order), saleTax = !!tax && !order.tax?.transactionId, never = wholeRefundDue(order), undone = canceled || never
  const kept = Math.max(0, left - refundCents), unsent = undone ? 0 : unsentCents(order, kept)
  // The refund of a sold-out order is one of the ways to resolve its shortage, not a second step.
  const shortage = !!refund && shortageDraft(refund) && order.status === 'shortfall' && !cancellation
  if (refund && !shortage) add('finish_refund', order, refund.failedAt ?? refund.startedAt ?? refund.approval?.at ?? order.createdAt, { amountCents: refundCents, ...(refund.failedAt ? { why: failedAfterPaid(refund.refusal) } : {}) })
  if (tax && !(never && refund)) add('record_tax', order, tax.since, { why: taxWork(order, tax, canceled, restored), ...(never ? { amountCents: kept } : {}) })
  // The whole payment of an accepted cancellation is one debt, drafted or not.
  owe('refundsNotPaid', order, undone ? refundCents + kept : refundCents)
  for (const claim of claims) if (claim.orderId === order.id && !claim.resolution) {
   add('resolve_claim', order, claim.openedAt, { amountCents: kept - unsent })
   owe('openClaims', order, kept - unsent)
  }
  owe('goodsNotSent', order, unsent)
  if (cancellation?.state === 'accepted') {
   const more = { caseId: cancellation.id, caseRevision: cancellation.revision }, since = cancellation.decided_at ?? cancellation.created_at
   if (canceled && !refund && !saleTax && kept > 0)
    add((!order.tax || order.tax.transactionId) && refundable(order, { kind: 'cancellation' }) ? 'refund_cancellation' : 'settle_refund', order, since, more)
   // Goods left anyway. A refund or a return on a fully sent order shows that a person has taken it up.
   if (started && kept > 0 && !refund && (order.status !== 'shipped' && order.status !== 'picked_up' || !order.refunds.some(entry => entry.status === 'succeeded')
     && !cases.results.some(row => row.order_id === order.id && row.kind !== 'cancellation'))) add('settle_refund', order, since, more)
  }
  const mails = openNotices(order, now), unclearMail = mails.find(entry => entry.status === 'unconfirmed'), unsentMail = mailOn && mails.find(entry => entry.status === 'not_sent')
  if (unclearMail) add('check_mail', order, unclearMail.at, { why: `The ${mailNames[unclearMail.notice]} may have been sent: the mail service gave no clear answer. ${work.check_mail}` })
  if (unsentMail) {
   const refused = unsentMail.refusal ? explainRefusal(unsentMail.refusal) : unsentMail.untaken && untaken
   add('tell_customer', order, unsentMail.at, refused ? { why: `The ${unsentMail.notice} mail was not sent. ${refused.why} ${refused.next}` } : {})
  }
  if (!['paid', 'reserved', 'shortfall'].includes(order.status) || !physicalLines(order.lines).length || canceledOrder(order) || (canceled && left <= 0) || wholePaymentBack(order)) continue

  // An unverified sender may name any order, so a message only asks for a person's eyes.
  const message = messages.results.findLast(entry => entry.receivedAt >= Date.parse((canceled && cancellation?.decided_at) || order.createdAt)
   && (entry.reference === order.id || (!!order.customerEmail && entry.email === order.customerEmail.toLowerCase())))
  if (message) { add('read_message', order, new Date(message.receivedAt).toISOString()); continue }
  // Nothing goes out while a cancellation waits for an answer or after it was accepted.
  if (cancellation && (cancellation.state === 'accepted' || !started)) continue
  // Stall reserves stock only after Stripe holds the tax of the sale.
  if (saleTax) continue
  const kind: Kind = riskHeld.has(order.id) ? 'check_risk'
   : order.status === 'shortfall' ? 'resolve_shortfall'
   : order.status === 'paid' ? 'reserve_stock'
   : addressUndecided(order) ? 'decide_address'
   : order.shipment || order.pickup || order.substitution || (order.shipping && order.shipping.service.kind !== 'ship') || refund
     || order.refunds.some(entry => entry.status === 'succeeded') ? 'finish_shipment' : 'dispatch'
  const { note, giftMessage, giftReceipt } = order.shopper ?? {}
  add(kind, order, order.payment!.paidAt, kind === 'resolve_shortfall' && shortage ? { why: soldOut, amountCents: refundCents }
   : kind === 'reserve_stock' && asksPierAgain(order) ? { why: askingPier }
   : kind === 'decide_address' ? addressStep(order)
   : kind === 'dispatch' && (note || giftMessage || giftReceipt) ? { why: `${work.dispatch} ${shopperNote}` } : {})
 }
 for (const row of cases.results) {
  const order = paid.get(row.order_id), more = { caseId: row.id, caseRevision: row.revision }, since = row.receivedAt ?? row.created_at
  if (!order) continue
  // A refund made in Stripe comes first, and may be this one.
  if (unrecordedCents(order) && row.state !== 'requested') continue
  if (row.state === 'requested') {
   // The same check that acceptance makes, so a refund or a policy change since the request sends it to a person.
   const acceptable = !!row.routine && await routineGuards(env, row, order, order.revision).then(() => true, error => { if (error instanceof Problem) return false; throw error })
   add(acceptable ? 'accept_return' : 'decide_request', order, since, more)
   continue
  }
  // A person recorded a refund made in Stripe since this return was asked for. They have settled it.
  if (order.refunds.some(entry => settledInStripe(entry) && entry.status === 'succeeded' && !entry.returnCaseId && entry.startedAt! >= row.created_at)) continue
  const inspection = parseInspection(row.inspection), lines = inspection ? approvedQuantities(inspection) : []
  const open = order.refunds.filter(entry => !lapsed(order, entry))
  if (row.kind !== 'return' || open.some(entry => entry.returnCaseId === row.id || entry === unresolvedRefund({ ...order, refunds: open }))) continue
  // Units already refunded as purchased items need no second refund.
  const committed = order.refunds.filter(entry => ['pending', 'succeeded'].includes(entry.status))
  const refunded = (sku: string) => committed.reduce((sum, entry) => sum + (entry.lines.find(line => line.sku === sku)?.quantity ?? 0), 0)
  if (!lines.some(({ sku }) => refunded(sku) < order.lines.find(line => line.sku === sku)!.quantity)
   || committed.reduce((sum, entry) => sum + entry.amountCents, 0) >= order.totalCents) continue
  add(open.length === order.refunds.length && refundable(order, { kind: 'lines', lines }) ? 'prepare_refund' : 'settle_refund', order, since, more)
 }
 steps.sort((a, b) => kinds.indexOf(a.do) - kinds.indexOf(b.do) || a.since.localeCompare(b.since) || a.orderId.localeCompare(b.orderId))

 const [here, ...elsewhere] = [...owed].map(([currency, sums]) => ({ currency, ...sums, totalCents: Object.values(sums).reduce((sum, { cents }) => sum + cents, 0) }))
 const waiting = current.filter(order => inShopCurrency(order)).filter(order => !order.payment && !order.checkoutExpiredAt && !order.bankTransferArchived && (order.bankTransfer || order.createdAt >= recent) && !analyticsTestOrder(order))
 // Goods of an order that is canceled or never sent were not sold and need no restocking.
 const live = [...paid.values()].filter(order => !analyticsTestOrder(order) && !canceledOrder(order) && !wholePaymentBack(order) && !wholeRefundDue(order) && (cancellations.get(order.id)?.state !== 'accepted' || fulfillmentStarted(order)))
 return {
  observedAt: new Date(now).toISOString(), steps,
  owedToCustomers: here, ...(elsewhere.length ? { owedInOtherCurrencies: elsewhere } : {}),
  unpaidCheckouts: { count: waiting.length, cents: waiting.reduce((sum, order) => sum + order.totalCents, 0) },
  messagesLast7Days: messages.results.filter(entry => entry.receivedAt >= now - 7 * day).length,
  shipments, stock: await readStock(env, live, now),
 }
}

function present(step: Step, personal: boolean) {
 const { do: kind, since, orderId, caseId, amountCents, currency } = step, call = personal ? undefined : agentCalls[kind]?.(step)
 const why = [step.why ?? work[kind], personal && ownAgent[kind]].filter(Boolean).join(' ')
 return { do: kind, by: call ? 'agent' : 'person', why, since, orderId, ...(step.test ? { test: true } : {}), ...(caseId ? { caseId } : {}),
  ...(amountCents === undefined ? {} : { amountCents, ...(currency ? { currency } : {}) }), ...(call ? { call } : {}) }
}

export function workTool(env: Bindings) {
 return defineTool({
  ...surface.tools.find(tool => tool.name === 'stall.work.list')!, classes: ['standard'],
  classify: ({ limit }) => [{ class: 'standard', facts: { measure: Number(limit ?? 50) } }],
  inputSchema: fields({ by: { enum: ['agent', 'person'] }, limit: { type: 'integer', minimum: 1, maximum: 50 } }, []),
  outputSchema: fields({
   observedAt: instant, total: count,
   steps: { type: 'array', items: fields({
    do: { enum: kinds }, by: { enum: ['agent', 'person'] }, why: string, since: instant, orderId: uuid, caseId: uuid, amountCents: count, currency: code, test: { const: true },
    call: fields({ tool: string, arguments: fields({ orderId: uuid, caseId: uuid, revision: uuid, orderRevision: uuid }, ['revision']) }),
   }, ['do', 'by', 'why', 'since', 'orderId']) },
   owedToCustomers: owedFields({ const: currencyCode }), owedInOtherCurrencies: { type: 'array', items: owedFields(code) },
   unpaidCheckouts: amount, messagesLast7Days: count,
   shipments: fields({ read: { type: 'boolean' }, reason: string }, ['read']),
   stock: fields({ read: { type: 'boolean' }, reason: string, notice: string, products: { type: 'array', items: fields({
    sku: string, name: string, available: units, heldAtPayment: units, heldUntil: instant, soldLast7Days: units, shortForPaidOrders: units, restock: { type: 'boolean' },
   }, ['sku', 'name', 'available', 'soldLast7Days', 'shortForPaidOrders', 'restock']) }, notInShop: fields({ count, products: { type: 'array', items: free } }),
   elsewhere: fields({ places: { type: 'array', items: string }, notSent: { type: 'array', items: string }, show: { type: 'array', items: free } }) }, ['read', 'products']),
  }, ['observedAt', 'total', 'steps', 'owedToCustomers', 'unpaidCheckouts', 'messagesLast7Days', 'shipments', 'stock']),
  async run({ by, limit = 50 }, { agent }) {
   const { steps, observedAt, ...rest } = await readWork(env)
   const rows = steps.map(step => present(step, agent.id.startsWith(personalAgentPrefix))).filter(step => by === undefined || step.by === by)
   return { result: { observedAt, total: rows.length, steps: rows.slice(0, Number(limit)), ...rest } }
  },
 })
}
