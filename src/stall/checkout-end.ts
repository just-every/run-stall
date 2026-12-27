import type { Bindings } from '../auth.server'
import type { Order } from './model'
import { releaseHold } from './pier-holds'
import { readOrder, saveOrder } from './store'
import { stripe } from './stripe'

/** A bank debit is confirmed days after the buyer finished paying. */
const bankMs = 14 * 24 * 3600000

/** Stripe can no longer take this payment. The goods, a reserved discount and the basket are free again in one write. */
export async function closeCheckout(env: Bindings, order: Order): Promise<Order> {
 if (order.payment || order.checkoutExpiredAt) return order
 try {
  // Retire the old review even if the buyer reviews identical lines. Keep any reminder for those lines.
  const revision = crypto.randomUUID()
  const basket = `order_id=? AND checkout_key NOT LIKE 'restored:%' AND checkout_key NOT LIKE 'recovered:%'`
  const closed = await saveOrder(env, { ...order, checkoutExpiredAt: new Date().toISOString() }, 'checkout.expired', undefined, 'stripe', { before: [], after: () => [
   env.DB.prepare("DELETE FROM st_promotion_allocations WHERE order_id=? AND status='reserved'").bind(order.id),
   env.DB.prepare(`UPDATE st_cart_recovery SET cart_revision=? WHERE (cart_id,cart_revision) IN
    (SELECT id,revision FROM st_shop_carts WHERE ${basket})`).bind(revision, order.id),
   env.DB.prepare(`UPDATE st_shop_carts SET revision=?,checkout_key=NULL,checkout_intent=NULL,order_id=NULL,review_digest=NULL
    WHERE ${basket}`).bind(revision, order.id),
  ] })
  if (order.hold?.pier) await releaseHold(env, order.pierOrigin!, order.hold.pier.id)
  return closed
 } catch (error) {
  const latest = await readOrder(env.DB, order.id)
  if (latest.revision === order.revision) throw error
  return latest
 }
}

/** A download has a payment page and a locked basket, but no stock hold. */
export async function settleHold(env: Bindings, order: Order, session: any, current?: () => Promise<Order>): Promise<Order> {
 if (order.payment || order.checkoutExpiredAt) return order
 if (session.status === 'expired' && session.payment_status === 'unpaid') return closeCheckout(env, order)
 if (!order.hold && order.shipping?.service.kind !== 'digital') return order
 if (session.status !== 'complete' || session.payment_status !== 'unpaid' || typeof session.payment_intent !== 'string') return order
 // The buyer finished and the money is still on its way, or did not come.
 const intent = await stripe(env, '/payment_intents/' + encodeURIComponent(session.payment_intent))
 // A bank payment can settle while the buyer waits for this second Stripe answer.
 if (current) {
  order = await current()
  if (order.payment || order.checkoutExpiredAt) return order
 }
 // Only a failure of this session's own debit can release the basket.
 if (intent?.object === 'payment_intent' && intent.id === session.payment_intent &&
     ['requires_payment_method', 'canceled'].includes(intent.status)) return closeCheckout(env, order)
 if (!order.hold || order.hold.bank) return order
 return saveOrder(env, { ...order, hold: { ...order.hold, until: new Date(Date.now() + bankMs).toISOString(), bank: true } }, 'checkout.payment-processing')
}
