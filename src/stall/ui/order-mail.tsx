import { explainRefusal, mailNames as names, orderNotices, sendableNotices, unclearNotices } from '../order-notices'
import { useCan } from './authority'
import { Icon } from './icons'
import { usePerson, When } from './presentation'
import { Section } from './primitives'
import type { Order, Run } from './types'

type Entry = ReturnType<typeof orderNotices>[number]
const keyOf = (entry: Entry) => entry.notice + (entry.dispatchId ?? entry.noticeId ?? '')

/** What became of the email about one refund. Nothing is shown when none was due. */
export function RefundMail({ order, refundId }: { order: Order; refundId: string }) {
  const entry = orderNotices(order).find(notice => notice.noticeId === refundId)
  if (!entry) return null
  return <p className="st-small">{entry.off ? 'No email went out: customer email is off.' : { sent: 'The customer has an email about it.', not_sent: 'The email to the customer was not sent.', waiting: 'The email to the customer goes out within a minute.', unconfirmed: 'The email to the customer may not have arrived.' }[entry.status]}</p>
}

const named = (order: Order, entry: Pick<Entry, 'notice' | 'dispatchId'>) => { const parcel = order.shipment?.dispatches?.find(dispatch => dispatch.id === entry.dispatchId); return `${names[entry.notice]}${parcel ? ` for ${parcel.reference}` : ''}` }
const target = (order: Order, entry: Entry) => ({ orderId: order.id, revision: order.revision, notice: entry.notice, ...(entry.dispatchId ? { dispatchId: entry.dispatchId } : {}), ...(entry.noticeId ? { noticeId: entry.noticeId } : {}) })

/** Order mail nobody knows the result of. The person who looked in the mail service closes the question here. */
export function UnclearMail({ order, busy, run, canApprove }: { order: Order; busy: boolean; run: Run; canApprove: boolean }) {
  const can = useCan(), person = usePerson()
  const answer = (entry: Entry, sent: boolean) => void run('order.mail.check', { ...target(order, entry), sent })
  return <>
    {unclearNotices(order).map(entry => <div className="st-note" key={keyOf(entry)}><Icon name="spark" /><div>
      <h3>Did this email go out?</h3>
      <p>Stall gave the {named(order, entry)} to your mail service (<When at={entry.at} />) and got no clear answer. The customer may have it or not. Look for {order.customerEmail} among the sent messages in your mail service, then say here what you found. Nothing is sent again by itself.</p>
      {canApprove && can('order.mail.check') && <div className="st-actions">
        <button className="st-secondary" disabled={busy} onClick={() => answer(entry, true)}>It was sent</button>
        <button className="st-secondary" disabled={busy} onClick={() => answer(entry, false)}>It was not sent: send it now</button></div>}
    </div></div>)}
    {order.mailChecked?.map(check => <p className="st-small" key={check.at}>{person(check.by)} found the {named(order, check)} among the sent messages · <When at={check.at} /></p>)}
  </>
}

/** Order mail that did not reach the customer: why, and the button to send it when that is allowed. */
export function UnsentMail({ order, busy, run, canApprove, agentMail }: { order: Order; busy: boolean; run: Run; canApprove: boolean; agentMail: boolean }) {
  const can = useCan(), sendable = sendableNotices(order)
  const refused = orderNotices(order).flatMap(entry => entry.refusal ? [{ ...entry, ...explainRefusal(entry.refusal) }] : [])
  if (!refused.length && !sendable.length) return null
  const send = (entry: Entry) => run('order.mail.send', target(order, entry))
  const byAgent = sendable.filter(entry => entry.byAgent), several = (entry: Entry) => entry.parcel && sendable.length > 1 && ` for ${entry.parcel}`
  return <section className="st-panel-block"><h3>Mail not sent</h3>
    {refused.map(entry => <p className="st-small" key={keyOf(entry)}>The {names[entry.notice]}{entry.parcel && ` for ${entry.parcel}`} was not sent. {entry.why} {entry.next}</p>)}
    {sendable.filter(entry => entry.untaken).map(entry => <p className="st-small" key={keyOf(entry)}>The {names[entry.notice]}{entry.parcel && ` for ${entry.parcel}`} was not sent: the mail service did not take it. The customer has not had it.</p>)}
    {byAgent.map(entry => <p className="st-small" key={keyOf(entry)}>{entry.notice === 'return' ? 'An agent accepted a return. The customer has not had an email about it.' : `An agent sent ${entry.parcel}. The customer has not had its tracking email.`}</p>)}
    {sendable.filter(entry => entry.byHand).map(entry => <p className="st-small" key={keyOf(entry)}>The customer has not had an email about {entry.parcel}. Pier has no tracking code for it, so the email gives this shipping reference.</p>)}
    {canApprove && can('order.mail.send') && !!sendable.length && <div className="st-actions">
      {byAgent[0] && !agentMail && can('order.mail.rule') && <button disabled={busy} onClick={() => void (async () => { if (await run('order.mail.rule', { on: true })) await send(byAgent[0]) })()}>
        Send {names[byAgent[0].notice]}{several(byAgent[0])}, and later ones without asking</button>}
      {sendable.map(entry => <button className="st-secondary" key={keyOf(entry)} disabled={busy} onClick={() => void send(entry)}>
        Send {names[entry.notice]}{several(entry)}</button>)}</div>}
  </section>
}

/** One yes for mail about what agents do, and the way to take it back. */
export function AgentMail({ on, busy, run }: { on: boolean; busy: boolean; run: Run }) {
  return <Section title="Email about agents’ work">
    <p>{on ? 'Stall emails the customer by itself once an agent’s parcel has tracking, and when an agent accepts a return.' : 'When an agent sends a parcel or accepts a return, the email to the customer waits on the order until a person sends it.'}</p>
    <p className="st-small">Stall writes the text and uses the address on the order. Emails that already wait stay on their orders.</p>
    <div className="st-actions"><button className={on ? 'st-secondary' : undefined} disabled={busy} onClick={() => void run('order.mail.rule', { on: !on })}>{on ? 'Ask each time again' : 'Send these emails without asking'}</button></div>
  </Section>
}
