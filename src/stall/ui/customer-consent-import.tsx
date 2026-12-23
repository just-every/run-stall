import { useRef, useState } from 'react'
import { errorMessage, request } from './api'
import { JsonRowsFile } from './json-rows-file'
import { Notice } from './primitives'
import { When } from './presentation'

type ConsentRow = { email: string; channel: string; status: string; proof?: { source?: string; at?: string; reference?: string } }
const said: Record<string, string> = { subscribed: 'Yes', unsubscribed: 'No', unknown: 'Not known' }

/** Marketing choices people made in the old shop. The owner stands behind every yes; a no always stays a no. */
export function ConsentImport() {
  const [rows, setRows] = useState<ConsentRow[]>([]), [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('')
  const lock = useRef(false)
  const count = (status: string) => rows.filter(row => row.status === status).length
  async function apply() {
    if (lock.current || !confirmed) return
    lock.current = true; setBusy(true); setError('')
    try {
      const { imported } = await request<{ imported: number }>('/api/stall/customers/consent/import', { rows, confirmed: true })
      setNotice(`${imported} marketing choices recorded. No message was sent.`)
      setRows([]); setConfirmed(false)
    } catch (error) { setError(errorMessage(error)) }
    finally { lock.current = false; setBusy(false) }
  }
  return <details className="st-panel st-stack"><summary>Import marketing choices</summary>
    <p>Bring in who said yes and who said no to marketing in your old shop. A yes needs the date and place where the person said it. Someone who already said no here stays a no. No message is sent.</p>
    <JsonRowsFile label="Marketing choices JSON file" disabled={busy} onRows={chosen => { setRows(chosen as ConsentRow[]); setConfirmed(false); setError(''); setNotice('') }} />
    {error && <Notice error>{error}</Notice>}{notice && <Notice>{notice}</Notice>}
    {rows.length > 0 && <section className="st-stack" aria-label="Marketing choices to import">
      <p>{count('subscribed')} yes · {count('unsubscribed')} no · {count('unknown')} not known</p>
      <ol>{rows.map((row, index) => <li key={index} style={{ overflowWrap: 'anywhere' }}>{row.email} · {row.channel} · {said[row.status] ?? row.status}{row.proof?.at && <> · {row.proof.source} · <When at={row.proof.at} /></>}</li>)}</ol>
      <label className="st-checkbox"><input type="checkbox" checked={confirmed} disabled={busy} onChange={event => setConfirmed(event.target.checked)} />Everyone marked yes agreed to marketing on the date and in the place shown.</label>
      <div className="st-actions"><button disabled={busy || !confirmed} onClick={() => void apply()}>{busy ? 'Recording choices…' : `Record ${rows.length} marketing choices`}</button></div>
    </section>}
  </details>
}
