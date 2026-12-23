import { useRef, useState } from 'react'
import { request, errorMessage } from './api'
import { When } from './presentation'
import { Notice, Section } from './primitives'
export function AgentCredential() {
  const [credential, setCredential] = useState<{ token: string; expiresAt: number | string } | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('')
  const [days, setDays] = useState('7'), [reports, setReports] = useState(false), [stops, setStops] = useState(false)
  const lock = useRef(false)
  async function act(revoke: boolean) {
    if (lock.current) return
    lock.current = true; setBusy(true); setError(''); setNotice(''); setCredential(null)
    try { if (revoke) { await request('/api/stall/agent-token/revoke', {}); setNotice('Agent credentials revoked.') } else setCredential(await request('/api/stall/agent-token', { expiresInDays: Number(days), reports, stops })) }
    catch (error) { setError(errorMessage(error)) } finally { lock.current = false; setBusy(false) }
  }
  return <Section title="Agent access"><p>Give a personal agent a private credential to read shop state and prepare product, shipping and refund drafts. These drafts require a signed-in person’s approval. This credential cannot approve, restore, export or erase data. Business agents use separate grants for product preparation and publication, order and return queues, full dispatch and routine return acceptance. Company policy controls review.</p>
    <label>Personal credential lifetime in days<input type="number" min="1" step="1" value={days} onChange={event => setDays(event.target.value)} /><small>For Pier, choose a long life, such as 365 days. When it runs out, Pier stops reading this shop until you create a new one.</small></label>
    <label className="st-checkbox"><input type="checkbox" checked={reports} onChange={event => setReports(event.target.checked)} />Let this agent read the sales report and today’s work list, so it can tell you what sold, what to send and what you kept</label>
    <label className="st-checkbox"><input type="checkbox" checked={stops} onChange={event => setStops(event.target.checked)} />Let this agent read who said stop to marketing mail, with their email addresses, and add people who said it to you or to another tool. It can never remove a stop</label>
    {error && <Notice error>{error}</Notice>}{notice && <Notice>{notice}</Notice>}<div className="st-actions"><button disabled={busy} onClick={() => void act(false)}>Create agent credential</button><button className="st-secondary" disabled={busy} onClick={() => void act(true)}>Revoke agent credentials</button></div>{credential && <div className="st-review st-stack"><Notice>Copy this credential now. It is displayed once and cleared when you leave this page.</Notice><label>Private agent credential<input readOnly type="password" autoComplete="off" value={credential.token} onFocus={event => event.currentTarget.select()} /></label><p>Expires: <When at={credential.expiresAt} /></p><div className="st-actions"><button className="st-secondary" onClick={() => void navigator.clipboard.writeText(credential.token).then(() => setNotice('Credential copied. Keep it private.')).catch(() => setError('Select and copy the credential field; clipboard is unavailable.'))}>Copy credential</button><button className="st-secondary" onClick={() => setCredential(null)}>Hide credential</button></div></div>}</Section>
}
