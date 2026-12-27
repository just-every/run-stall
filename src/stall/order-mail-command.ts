import type { Bindings } from '../auth.server'
import { operatorMail } from '../mail.server.mjs'
import { sendNotice } from './customer-notices'
import { exactRevision, sendPendingPickup } from './fulfilment'
import { fail, requirePerson, text, type Actor, type Order } from './model'
import { sendConfirmation, sendTracking } from './order-mail'
import { sameNotice, sendableNotices, unclearNotices } from './order-notices'
import { readOrder, saveOrder } from './store'

type MailRequest = { orderId?: unknown; revision?: unknown; notice?: unknown; dispatchId?: unknown; noticeId?: unknown }
type Entry = Pick<ReturnType<typeof sendableNotices>[number], 'notice' | 'dispatchId' | 'noticeId'>

/** A person sends one order mail that is known not to have reached the customer.
 * The claim commits first, so a repeated press or a lost answer never sends it twice. */
export async function sendOrderMail(env: Bindings, actor: Actor, p: MailRequest) {
 requirePerson(actor)
 const order = await readOrder(env.DB, text(p.orderId, 'Order'))
 exactRevision(order, p)
 const wanted = sendableNotices(order).find(entry => sameNotice(entry, p))
 if (!wanted) fail('MAIL_NOT_WAITING', 'This mail already went out, may have, or must not be sent.')
 if (!operatorMail(env) || !env.MAIL_FROM) fail('MAIL_OFF', 'Outbound mail is off. Set it up under Settings first.')
 return mail(env, order, wanted, actor)
}

/** A person looked for an unclear mail in the mail service. Found, it counts as sent. Not found, it is first recorded as not
 * sent, which only one press can do for this revision, and then goes out like any other mail that did not go. */
export async function checkOrderMail(env: Bindings, actor: Actor, p: MailRequest & { sent?: unknown }) {
 requirePerson(actor)
 if (typeof p.sent !== 'boolean') fail('INPUT', 'Say whether the mail was sent.', 400)
 const order = await readOrder(env.DB, text(p.orderId, 'Order'))
 exactRevision(order, p)
 const asked = unclearNotices(order).find(entry => sameNotice(entry, p))
 if (!asked) fail('MAIL_NOT_UNCLEAR', 'Nobody has to look for this mail: its result is known, it is on its way right now, or it must not be sent.')
 if (p.sent) return saveOrder(env, found(order, asked, actor), 'mail.found-sent', actor)
 if (!operatorMail(env) || !env.MAIL_FROM) fail('MAIL_OFF', 'Outbound mail is off. Set it up under Settings first.')
 return mail(env, await saveOrder(env, withResult(order, asked, false), 'mail.found-not-sent', actor), asked, actor)
}

const found = (order: Order, { notice, dispatchId, noticeId }: Entry, actor: Actor): Order => ({ ...withResult(order, { notice, dispatchId, noticeId }, true),
 mailChecked: [...order.mailChecked ?? [], { notice, ...(dispatchId ? { dispatchId } : {}), ...(noticeId ? { noticeId } : {}), by: actor.id, at: new Date().toISOString() }] })

/** The order with what the person found out about one mail. Its time stays that of the try. */
function withResult(order: Order, { notice, dispatchId, noticeId }: Entry, sent: boolean): Order {
 const status = sent ? 'submitted' as const : 'failed' as const
 if (noticeId) return { ...order, customerNotices: order.customerNotices!.map(entry => entry.id === noticeId ? { ...entry, status, unanswered: undefined } : entry) }
 if (dispatchId) return { ...order, shipment: { ...order.shipment!, dispatches: order.shipment!.dispatches!.map(entry => entry.id === dispatchId ? { ...entry, trackingNotice: { status, at: entry.trackingNotice!.at } } : entry) } }
 if (notice === 'pickup') return { ...order, pickup: { ...order.pickup!, ready: { ...order.pickup!.ready, notice: sent ? 'sent' : 'failed' } } }
 return { ...order, confirmation: { at: order.confirmation!.at, ...(sent ? { status: 'sent' } : { status: 'failed', code: 'not_sent' }) } }
}

async function mail(env: Bindings, order: Order, wanted: Entry, actor: Actor) {
 if (wanted.noticeId) return sendNotice(env, order, wanted.noticeId, order.customerNotices!.find(entry => entry.id === wanted.noticeId)!.status, actor)
 if (wanted.notice === 'tracking') return sendTracking(env, order, wanted.dispatchId!, order.shipment!.dispatches!.find(entry => entry.id === wanted.dispatchId)!.trackingNotice?.status, actor)
 if (wanted.notice === 'pickup') {
  const { refusal, ...ready } = order.pickup!.ready
  await saveOrder(env, { ...order, pickup: { ...order.pickup!, ready: { ...ready, notice: 'pending', mailedAt: new Date().toISOString() } } }, 'pickup.notice-requested', actor)
  return sendPendingPickup(env, order.id)
 }
 return sendConfirmation(env, await saveOrder(env, order, 'confirmation.requested', actor))
}
