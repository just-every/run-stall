import type { Bindings } from '../auth.server'
import { commit } from './access'
import { actorLabel, fail, text, type Actor, type Order } from './model'
import { exactRevision } from './fulfilment'
import { refundCommand } from './refunds'
import { openCase, orderCases } from './returns/cases'
import { decideReturn } from './returns/decide'
import { requireDecider } from './returns/policy'
import { refreshShipments } from './shipment-sync'
import { readOrder } from './store'

/** The shop cannot send a paid order, for example because the last piece broke.
 * This records and accepts the cancellation a customer would otherwise have to
 * ask for, then drafts the whole refund. A person still approves the money.
 * Each step keeps what an earlier attempt already recorded. */
export async function cancelOrder(env: Bindings, actor: Actor, p: any): Promise<Order> {
 requireDecider(actor)
 if (Object.keys(p).some(key => !['orderId', 'revision', 'explanation'].includes(key))) fail('INPUT', 'Supply the order, its reviewed revision and an explanation for the customer.', 400)
 const explanation = text(p.explanation, 'Explanation for the customer', 500)
 let order = await readOrder(env.DB, text(p.orderId, 'Order', 100))
 if (order.erasedAt) fail('NOT_FOUND', 'Order not found.', 404)
 exactRevision(order, p)
 order = (await refreshShipments(env, actor, [order])).orders[0]
 const cancellation = async () => (await orderCases(env.DB, order.id)).filter(row => row.kind === 'cancellation').at(-1)
 let row = await cancellation()
 if (row?.state === 'refused') fail('DECIDED', 'The shop already refused to cancel this order, and the customer has read that decision. Settle the payment with the customer.')
 if (!row) {
  const guard = env.DB.prepare('INSERT INTO st_guard(value) SELECT count(*) FROM st_orders WHERE id=? AND revision=?').bind(order.id, order.revision)
  await openCase(env, { order, channel: 'account', actor: actorLabel(actor), by: 'shop', write: statements => commit(env.DB, actor, [guard, ...statements]) }, { orderId: order.id, kind: 'cancellation' })
  row = await cancellation()
 }
 if (!row) fail('CHANGED', 'The order changed. Review its current state.')
 if (row.state === 'requested') await decideReturn(env, actor, { caseId: row.id, revision: row.revision, decision: 'accept', explanation })
 return refundCommand(env, actor, 'refund.prepare', { orderId: order.id, revision: order.revision, caseId: row.id, reason: explanation })
}
