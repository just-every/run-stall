import { useCan } from './authority'
import { openTax, taxTransactionDue, wholeRefundDue } from './order-status'
import { When } from './presentation'
import { TaxTransactionRecovery } from './tax-recovery'
import type { Order, Run } from './types'

/** An order whose sales tax Stripe does not hold: what is wrong, since when, and the one step that settles it. */
export function OpenOrderTax({ order, run, owner }: { order: Order; run: Run; owner: boolean }) {
  const can = useCan(), open = openTax(order)
  if (!open) return null
  return <section className="st-panel-block" aria-label="Open sales tax">
    <h3>{open.refundId ? 'Sales tax of a refund is still open' : 'Sales tax is still open'}</h3>
    <p>{open.message}</p>
    <p className="st-small">Since <When at={open.since} /></p>
    {wholeRefundDue(order)
      ? <p>{can('refund.prepare') ? 'Return the whole payment: open More actions, then Prepare a refund. The buyer can then order again.' : 'Someone who may refund orders returns the whole payment. The buyer can then order again.'}</p>
      : !taxTransactionDue(order)
        ? <p>Stall asks Stripe again by itself: every minute for the first hour, then twice an hour. If the message names something to fix, fix it, then choose Reconcile to ask now. In a shop restored from an archive, the owner reviews taxed sales first.</p>
        : owner
          ? <TaxTransactionRecovery order={{ orderId: order.id, ...(open.refundId ? { refundId: open.refundId } : {}) }} onRecovered={() => void run('order.reconcile', { orderId: order.id })} />
          : <p>The owner opens this order and enters the ID of its transaction from Stripe Tax.</p>}
  </section>
}
