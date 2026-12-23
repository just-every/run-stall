import { explainRefusal, orderNotices, sendableNotices, type NoticeKind } from '../order-notices'
import { useCan } from './authority'
import type { Order, Run } from './types'

const names: Record<NoticeKind, string> = { confirmation: 'confirmation email', pickup: 'ready-for-pickup email', tracking: 'tracking email' }

/** Order mail that did not reach the customer: why, and the button to send it when that is allowed. */
export function UnsentMail({ order, busy, run, canApprove }: { order: Order; busy: boolean; run: Run; canApprove: boolean }) {
  const can = useCan(), sendable = sendableNotices(order)
  const refused = orderNotices(order).flatMap(entry => entry.refusal ? [{ ...entry, ...explainRefusal(entry.refusal) }] : [])
  if (!refused.length && !sendable.length) return null
  return <section className="st-panel-block"><h3>Mail not sent</h3>
    {refused.map(entry => <p className="st-small" key={entry.notice + (entry.dispatchId ?? '')}>The {names[entry.notice]}{entry.parcel && ` for ${entry.parcel}`} was not sent. {entry.why} {entry.next}</p>)}
    {sendable.filter(entry => entry.byAgent).map(entry => <p className="st-small" key={entry.dispatchId}>An agent sent {entry.parcel}. The customer has not had its tracking email.</p>)}
    {sendable.filter(entry => entry.byHand).map(entry => <p className="st-small" key={entry.dispatchId}>The customer has not had an email about {entry.parcel}. Pier has no tracking code for it, so the email gives this shipping reference.</p>)}
    {canApprove && can('order.mail.send') && !!sendable.length && <div className="st-actions">{sendable.map(entry =>
      <button className="st-secondary" key={entry.notice + (entry.dispatchId ?? '')} disabled={busy} onClick={() => void run('order.mail.send', { orderId: order.id, revision: order.revision, notice: entry.notice, ...(entry.dispatchId ? { dispatchId: entry.dispatchId } : {}) })}>
        Send {names[entry.notice]}{entry.parcel && sendable.length > 1 && ` for ${entry.parcel}`}</button>)}</div>}
  </section>
}
