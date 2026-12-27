import type { Bindings } from '../auth.server'
import { operatorMail } from '../mail.server.mjs'
import { mailsForAgents } from './customer-mail-rule'
import { money } from './market'
import type { Actor, CustomerNotice, Order, Refund } from './model'
import { deliver, helpText, orderAfterMailConflict, plainHtml } from './order-mail'
import { disputeLabel, settledInStripe } from './payment-labels'
import { businessTimeZone } from './preferences'
import { orderNumber } from './source-orders'
import type { Policy } from './returns/policy'
import { readOrder, saveOrder } from './store'

type Told = Pick<CustomerNotice, 'id' | 'kind' | 'day' | 'amountCents'>
/** One mail for each refund or accepted return, recorded in the same write as the event itself, so a stop
 * right after it loses no mail and a repeat adds no second one. What an agent did waits for a person, unless the
 * owner lets Stall write about it: `sendNotices` asks that again when the mail goes out. */
export function queueNotice(order: Order, told: Told, agent?: 'may mail' | 'held'): Order {
 if (order.erasedAt || !order.customerEmail || order.customerNotices?.some(notice => notice.id === told.id)) return order
 return { ...order, customerNotices: [...order.customerNotices ?? [], { ...told, status: agent === 'held' ? 'suppressed' : 'queued', ...(agent ? { byAgent: true } : {}), at: new Date().toISOString() }] }
}

/** The order with this refund on it. Once it is paid, its mail waits to go out and its request says so. A cancellation
 * is complete only then. */
export function withRefund(env: Bindings, order: Order, refund: Refund): { order: Order; after: () => D1PreparedStatement[] } {
 const known = order.refunds.find(entry => entry.id === refund.id), next = { ...order, refunds: known ? order.refunds.map(entry => entry === known ? refund : entry) : [...order.refunds, refund] }
 if (refund.status !== 'succeeded' || known?.status === 'succeeded') return { order: next, after: () => [] }
 const at = new Date().toISOString(), day = settledInStripe(refund) ? refund.startedAt ?? at : at
 return {
  // The customer took a disputed payment back through their bank, so no mail promises them a refund.
  order: refund.label === disputeLabel ? next : queueNotice(next, { id: refund.id, kind: refund.kind === 'cancellation' ? 'cancellation' : 'refund', day, amountCents: refund.amountCents }),
  // Without this the request keeps saying that no money has moved.
  after: () => refund.returnCaseId ? [env.DB.prepare('INSERT INTO st_return_events(id,case_id,at,text) SELECT ?,id,?,? FROM st_return_cases WHERE id=?')
   .bind(crypto.randomUUID(), at, `Refunded: ${money(refund.amountCents, order.currency)}.`, refund.returnCaseId)] : [],
 }
}

/** The order once a refund it had recorded as paid failed after all. That money is owed again. The mail about it is
 * dropped if it never went out, and taken back with one more mail if the customer may have read it. */
export function withFailure(env: Bindings, order: Order, refund: Refund, refusal: string): { order: Order; after: () => D1PreparedStatement[] } {
 const failedAt = new Date().toISOString(), told = order.customerNotices?.find(notice => notice.id === refund.id)
 const read = !!told && (told.restored || told.status === 'submitted' || told.status === 'uncertain')
 const next: Order = { ...order, refunds: order.refunds.map(entry => entry.id === refund.id ? { ...entry, status: 'failed', refusal, failedAt } : entry),
  ...(told && !read ? { customerNotices: order.customerNotices!.filter(notice => notice !== told) } : {}) }
 return {
  order: read ? queueNotice(next, { id: `failed-${refund.id}`, kind: 'refund_failed', day: failedAt, amountCents: refund.amountCents }) : next,
  after: () => refund.returnCaseId ? [env.DB.prepare('INSERT INTO st_return_events(id,case_id,at,text) SELECT ?,id,?,? FROM st_return_cases WHERE id=?')
   .bind(crypto.randomUUID(), failedAt, `The refund of ${money(refund.amountCents, order.currency)} did not go through. The shop still has to pay it.`, refund.returnCaseId)] : [],
 }
}

function paidBack(order: Order, refund?: Refund) {
 if (refund?.source === 'store_credit') return 'It is back in your store credit.'
 if (order.movedFrom) return `The shop paid it back through ${order.movedFrom.system}, where you paid.`
 if (refund?.source === 'staff') return 'The shop paid it back to you directly.'
 return 'It goes back to the way you paid. Your bank may take 5 to 10 days to show it.'
}

async function message(env: Bindings, order: Order, notice: CustomerNotice) {
 const refund = order.refunds.find(entry => entry.id === notice.id), caseId = notice.kind === 'return' ? notice.id : refund?.returnCaseId
 const request = caseId ? await env.DB.prepare('SELECT kind,lines_json,decision_note,policy_json FROM st_return_cases WHERE id=?').bind(caseId).first<{ kind: string; lines_json: string; decision_note: string | null; policy_json: string }>() : null
 const policy: Partial<Policy> = notice.kind === 'return' ? JSON.parse(request?.policy_json ?? '{}') : {}, feeCents = policy.feeCents ?? 0
 const day = new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: await businessTimeZone(env.DB) }).format(new Date(notice.day)), amount = money(notice.amountCents, order.currency)
 const lines: { sku: string; quantity: number }[] = notice.kind === 'return' ? JSON.parse(request?.lines_json ?? '[]') : refund?.kind === 'cancellation' ? order.lines : refund?.lines ?? []
 const items = lines.map(({ sku, quantity }) => `${quantity} × ${order.lines.find(line => line.sku === sku)?.name ?? sku}`)
 // The shop wrote this for the customer. A refund's own reason is a note for staff and stays here.
 const said = request?.decision_note && notice.kind !== 'refund' && notice.kind !== 'refund_failed' ? ['', `The shop says: ${request.decision_note}`] : []
 const exchange = request?.kind === 'exchange'
 const [subject, ...body] = notice.kind === 'return'
  ? [exchange ? 'Your exchange is accepted' : 'Your return is accepted', `The shop accepted your ${exchange ? 'exchange' : 'return'} on ${day}.`, '', ...items, '', ...(notice.amountCents ? [`You paid for these items: ${amount}`] : []),
   exchange ? 'Your replacement is set aside. Send the original items back as the return policy describes.' : 'Send the items back as the return policy describes. The shop decides about the refund once it has received and checked them.',
   ...(policy.returnShipping ? [`Return shipping: ${policy.returnShipping}`] : []),
   ...(feeCents && !exchange ? [`The shop may keep its return fee of ${money(feeCents, order.currency)} from the refund.`] : [])]
  : notice.kind === 'refund_failed'
   ? ['Your refund did not go through', `Your refund of ${amount} did not go through. The money came back to the shop, so you do not have it yet.`,
    'An earlier email from us may say that it was refunded. That is no longer right. The shop still has to pay it. If the card or account you paid with is closed or replaced, please tell the shop.']
  : notice.kind === 'cancellation'
   ? ['Your order is canceled', `Your order is canceled and will not be sent. ${amount} was refunded on ${day}.`, paidBack(order, refund)]
   : ['Your refund', `${amount} was refunded on ${day}.`, ...(items.length ? ['', ...items, ''] : []), paidBack(order, refund)]
 const text = [...body, ...said, '', ...(order.movedFrom?.recordId ? [`${order.movedFrom.system} order: ${orderNumber(order)}`] : []), helpText(env, order)].join('\n')
 return { deliveryId: `stall-${notice.kind === 'refund_failed' ? 'refund' : notice.kind}-${notice.id}`, subject, text, html: plainHtml(text) }
}

async function change(env: Bindings, order: Order, id: string, from: CustomerNotice['status'], to: Partial<CustomerNotice>, actor?: Actor) {
 for (let attempt = 0; attempt < 3; attempt++) {
  const current = order.customerNotices?.find(notice => notice.id === id)
  if (current?.status !== from) break
  // The shop this order was copied from may have sent it. What happens after the copy is told as usual.
  if (from !== 'uncertain' && (current.restored || order.erasedAt || !order.customerEmail)) break
  const { refusal, off, unanswered, ...kept } = current, next = { ...kept, ...to, at: new Date().toISOString() }
  const customerNotices = order.customerNotices!.map(notice => notice === current ? next : notice)
  try { return { order: await saveOrder(env, { ...order, customerNotices }, `customer-mail.${to.status}`, actor, 'mail'), changed: true } }
  catch (error) {
   order = await orderAfterMailConflict(env, order, from, error)
  }
 }
 return { order, changed: false }
}

/** Claim one mail, then send it once. A lost answer stays unconfirmed and is not sent again. */
export async function sendNotice(env: Bindings, order: Order, id: string, from: CustomerNotice['status'], actor?: Actor): Promise<Order> {
 // While customer mail is off nothing is sent, and nothing waits to go out later by itself.
 if (!operatorMail(env) || !env.MAIL_FROM) return (await change(env, order, id, from, { status: 'suppressed', off: true }, actor)).order
 const claim = await change(env, order, id, from, { status: 'uncertain' }, actor)
 order = claim.order
 if (!claim.changed) return order
 let result: Awaited<ReturnType<typeof deliver>>
 const unanswered = () => change(env, order, id, 'uncertain', { status: 'uncertain', unanswered: true }).then(saved => saved.order, () => order)
 try { result = await deliver(env, order, await message(env, order, order.customerNotices!.find(notice => notice.id === id)!)) } catch { return unanswered() }
 if (result.status === 'uncertain') return unanswered()
 return (await change(env, order, id, 'uncertain', result.status === 'accepted' ? { status: 'submitted' }
  : result.status === 'development' ? { status: 'suppressed', off: true } : { status: 'failed', ...(result.refusal ? { refusal: result.refusal } : {}) })).order
}
/** The event is already recorded. Trouble with its mail must not read as trouble with the refund or the return. */
export async function sendNotices(env: Bindings, order: Order): Promise<Order> {
 try {
  for (const { id, byAgent } of order.customerNotices?.filter(notice => notice.status === 'queued') ?? [])
   order = byAgent && !await mailsForAgents(env.DB) ? (await change(env, order, id, 'queued', { status: 'suppressed' })).order : await sendNotice(env, order, id, 'queued')
  return order
 } catch { return readOrder(env.DB, order.id) }
}
/** Part of the minute's job: mails whose event was recorded just before the work stopped. */
export async function sendWaitingNotices(env: Bindings) {
 const { results } = await env.DB.prepare(`SELECT id FROM st_orders WHERE json_extract(value_json,'$.erasedAt') IS NULL
  AND EXISTS(SELECT 1 FROM json_each(value_json,'$.customerNotices') WHERE json_extract(value,'$.status')='queued') LIMIT 20`).all<{ id: string }>()
 for (const { id } of results) await sendNotices(env, await readOrder(env.DB, id))
}
