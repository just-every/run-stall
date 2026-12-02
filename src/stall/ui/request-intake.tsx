import { useEffect, useState } from 'react'
import { HydrationUnit } from '../../base/hydration/unit'
import type { ContactMessage } from '../contact'
import { errorMessage, request } from './api'
import { Notice } from './primitives'
import { humanLabel, shortId, When } from './presentation'
import { ReturnCases, type StaffCase } from './return-cases'
import type { Run } from './types'

type Intake = { requests: { id: string; orderId: string; kind: string; createdAt: string }[]; canManage: boolean; limit: number; tasks: { id: string; sourceId: string; eventKey: string; status: string }[] }
type Inbox = { messages: ContactMessage[]; nextCursor: string | null }
const forwarding: Record<ContactMessage['mailStatus'], string> = {
  held: 'Held for spam review',
  forwarding: 'Email forwarding unconfirmed',
  sent: 'Email accepted by the mail provider',
  failed: 'Email forwarding failed',
  unavailable: 'Email forwarding unavailable',
  suppressed: 'Email suppressed in this environment',
}
const spamReasons: Record<NonNullable<ContactMessage['reviewReason']>, string> = {
  honeypot: 'Hidden field filled',
  sender_limit: 'Sender submission limit reached',
  client_limit: 'Network submission limit reached',
}
export function RequestIntake({ canManageOrders, run }: { canManageOrders: boolean; run: Run }) {
  const [data, setData] = useState<Intake>(), [cases, setCases] = useState<StaffCase[]>([]), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const [inbox, setInbox] = useState<Inbox>()
  async function load() {
    setBusy(true)
    setError('')
    const results = await Promise.allSettled([
      request<Inbox>('/api/stall/contact/inbox').then(setInbox),
      ...(canManageOrders ? [
        request<Intake>('/api/stall/workflows').then(setData),
        request<{ cases: StaffCase[] }>('/api/stall/returns').then(returns => setCases(returns.cases)),
      ] : []),
    ])
    setError(results.flatMap(result => result.status === 'rejected' ? [errorMessage(result.reason)] : []).join(' '))
    setBusy(false)
  }
  async function olderMessages(cursor: string) {
    setBusy(true)
    setError('')
    try {
      const page = await request<Inbox>(`/api/stall/contact/inbox?before=${encodeURIComponent(cursor)}`)
      setInbox(current => ({ messages: [...(current?.messages ?? []), ...page.messages], nextCursor: page.nextCursor }))
    } catch (error) { setError(errorMessage(error)) }
    finally { setBusy(false) }
  }
  useEffect(() => { void load() }, [canManageOrders])
  return <HydrationUnit><section className="st-orders st-stack" aria-labelledby="requests-title">
    <div className="st-view-head"><h1 id="requests-title">Customer requests</h1></div>
    {error && <Notice error>{error}</Notice>}
    <button className="st-secondary" disabled={busy} onClick={() => void load()}>{busy ? 'Refreshing requests…' : 'Refresh requests'}</button>
    {inbox && <section aria-labelledby="contact-inbox-title" className="st-stack">
      <h2 id="contact-inbox-title">Storefront messages</h2>
      {!inbox.messages.length && <p>No storefront messages yet.</p>}
      {inbox.messages.map(item => <article className="st-panel st-stack" aria-label={`Message ${item.id}`} key={item.id} style={{ overflowWrap: 'anywhere' }}>
        <h3>{item.email}</h3>
        <p>Received <When at={item.receivedAt} /></p>
        {item.orderReference && <p>Order reference: {item.orderReference}</p>}
        <p style={{ whiteSpace: 'pre-wrap' }}>{item.message}</p>
        <p><strong>{forwarding[item.mailStatus]}</strong>{item.reviewReason && <> · {spamReasons[item.reviewReason]}</>}</p>
      </article>)}
      {inbox.nextCursor && <div><button className="st-secondary" disabled={busy} onClick={() => void olderMessages(inbox.nextCursor!)}>Load older storefront messages</button></div>}
    </section>}
    {canManageOrders && <><p>Return and cancellation requests awaiting a person’s review. This list records intake, including requests without an active workflow rule. It records no decision, refund, cancellation or physical receipt.</p>
      <p><a href="#settings">Configure assigned follow-up in Settings → Workflows</a>. Rules create tasks and staff alerts at their next scan. Without a rule there is no assigned task or alert.</p></>}
    {data?.canManage && <ReturnCases cases={cases} reload={load} run={run} />}
    {data?.canManage && <><h2>Request intake log</h2><p>Newest {data.limit} requests shown. Every entry still requires human review.</p>
      {!data.requests.length && <p>No customer requests yet.</p>}
      {data.requests.map(item => <article className="st-panel st-stack" aria-label={`Request ${item.id}`} key={item.id}>
        <h2>{humanLabel(item.kind)} request · {shortId(item.id)}</h2>
        <p>Requested <When at={item.createdAt} /></p><p style={{ overflowWrap: 'anywhere' }}>Request reference: {item.id}</p>
        <a style={{ overflowWrap: 'anywhere' }} href={`#orders/${encodeURIComponent(item.orderId)}`}>Open order {item.orderId}</a>
        <p>Intake recorded; no decision recorded here.</p>
        <p>{data.tasks.some(task => task.eventKey === 'request:' + item.id) ? 'Workflow follow-up exists. Open Settings → Workflows to review its status.' : 'No workflow follow-up in the newest tasks. Check Settings → Workflows for assignment and alerts.'}</p>
      </article>)}
    </>}
  </section></HydrationUnit>
}
