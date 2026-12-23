import type { Bindings } from '../auth.server'
import { operatorMail } from '../mail.server.mjs'
import { sendNotice } from './customer-notices'
import { exactRevision, sendPendingPickup } from './fulfilment'
import { fail, requirePerson, text, type Actor } from './model'
import { sendConfirmation, sendTracking } from './order-mail'
import { sendableNotices } from './order-notices'
import { readOrder, saveOrder } from './store'

/** A person sends one order mail that is known not to have reached the customer.
 * The claim commits first, so a repeated press or a lost answer never sends it twice. */
export async function sendOrderMail(env: Bindings, actor: Actor, p: { orderId?: unknown; revision?: unknown; notice?: unknown; dispatchId?: unknown; noticeId?: unknown }) {
 requirePerson(actor)
 const order = await readOrder(env.DB, text(p.orderId, 'Order'))
 exactRevision(order, p)
 const wanted = sendableNotices(order).find(entry => entry.notice === p.notice && entry.dispatchId === p.dispatchId && entry.noticeId === p.noticeId)
 if (!wanted) fail('MAIL_NOT_WAITING', 'This mail already went out, may have, or must not be sent.')
 if (!operatorMail(env) || !env.MAIL_FROM) fail('MAIL_OFF', 'Outbound mail is off. Set it up under Settings first.')
 if (wanted.noticeId) return sendNotice(env, order, wanted.noticeId, order.customerNotices!.find(entry => entry.id === wanted.noticeId)!.status, actor)
 if (wanted.notice === 'tracking') return sendTracking(env, order, wanted.dispatchId!, order.shipment!.dispatches!.find(entry => entry.id === wanted.dispatchId)!.trackingNotice?.status, actor)
 if (wanted.notice === 'pickup') {
  const { refusal, ...ready } = order.pickup!.ready
  await saveOrder(env, { ...order, pickup: { ...order.pickup!, ready: { ...ready, notice: 'pending' } } }, 'pickup.notice-requested', actor)
  return sendPendingPickup(env, order.id)
 }
 return sendConfirmation(env, await saveOrder(env, { ...order, confirmation: { status: 'failed', at: new Date().toISOString() } }, 'confirmation.requested', actor))
}
