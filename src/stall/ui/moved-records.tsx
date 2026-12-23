import { useRef, useState } from 'react'
import { errorMessage, money, request } from './api'
import { Notice } from './primitives'
import { useCan } from './authority'
import { When } from './presentation'

type Kind = 'customers' | 'consent' | 'history'
type Row = Record<string, any>
type Part = { name: string; kind: Kind; rows: Row[] }
type Done = { added: number; known: number }

// A person must exist before their choices and their orders are easy to check, so the files run in this order.
const kinds: Kind[] = ['customers', 'consent', 'history']
const titles: Record<Kind, string> = { customers: 'Customers', consent: 'Marketing choices', history: 'Finished orders' }
const kindOf = (row: Row): Kind | undefined => typeof row?.recordId === 'string' && Array.isArray(row.lines) ? 'history'
  : typeof row?.email !== 'string' ? undefined : 'channel' in row && 'status' in row ? 'consent' : 'name' in row ? 'customers' : undefined
const total = (rows: Row[], value: (row: Row) => number) => rows.reduce((sum, row) => sum + value(row), 0)

async function readPart(file: File): Promise<Part> {
  let rows: unknown
  try { rows = JSON.parse(await file.text()) } catch { throw new Error(`${file.name} is not a JSON file.`) }
  const kind = Array.isArray(rows) ? kindOf(rows[0]) : undefined
  if (!Array.isArray(rows) || !kind || rows.length > 200 || rows.some(row => kindOf(row) !== kind)) throw new Error(`${file.name} is not a list of 1 to 200 customers, marketing choices or finished orders.`)
  return { name: file.name, kind, rows }
}

/** What each kind of file holds, so the owner can compare it with the old shop before anything is written. */
function summary(kind: Kind, rows: Row[]) {
  if (kind === 'customers') return `${rows.length} people`
  if (kind === 'consent') {
    const no = (channel: string) => rows.filter(row => row.channel === channel && row.status === 'unsubscribed').length, yes = rows.filter(row => row.status === 'subscribed').length
    return `${no('email')} said no to email · ${no('sms')} said no to texts · ${yes} said yes, with proof`
  }
  const refunds = (row: Row) => total((row.refunds ?? []).filter((refund: Row) => refund.status === 'succeeded'), refund => refund.amountCents)
  return `${rows.length} orders · ${money(total(rows.filter(row => row.paid), row => row.totalCents))} paid · ${money(total(rows, refunds))} refunded`
}

/** Customers, their marketing choices and finished orders from the old shop, in one pass over every prepared file. */
export function MovedRecords() {
  const can = useCan()
  const [parts, setParts] = useState<Part[]>([]), [source, setSource] = useState(''), [done, setDone] = useState<Record<string, Done>>({})
  const [confirmed, setConfirmed] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('')
  const lock = useRef(false)
  async function choose(files: File[]) {
    setParts([]); setDone({}); setConfirmed(false); setError(''); setNotice('')
    try {
      const read = await Promise.all(files.map(readPart))
      setParts(read.sort((a, b) => kinds.indexOf(a.kind) - kinds.indexOf(b.kind) || a.name.localeCompare(b.name, 'en', { numeric: true })))
    } catch (error) { setError(errorMessage(error)) }
  }
  async function bring({ kind, rows }: Part): Promise<Done> {
    if (kind === 'consent') { await request('/api/stall/customers/consent/import', { rows, confirmed: true }); return { added: rows.length, known: 0 } }
    const door = `/api/stall/customers/${kind === 'customers' ? 'import' : 'history'}`, input = { rows, ...(kind === 'history' ? { source: source.trim() } : {}) }
    const { fingerprint } = await request<{ fingerprint: string }>(`${door}/preview`, input)
    const { imported, completed = 0, duplicates } = await request<{ imported: number; completed?: number; duplicates: number }>(`${door}/apply`, { ...input, fingerprint, confirmed: true })
    return { added: imported, known: completed + duplicates }
  }
  async function run() {
    if (lock.current) return
    lock.current = true; setBusy(true); setError('')
    const finished = { ...done }
    try {
      for (const [index, part] of parts.entries()) {
        if (finished[part.name]) continue
        setNotice(`Bringing in file ${index + 1} of ${parts.length}.`)
        try { finished[part.name] = await bring(part) }
        catch (error) { throw new Error(`${part.name}: ${errorMessage(error)} The files before it are in. Mend it, or press again to continue from here.`) }
        setDone({ ...finished })
      }
      setNotice('Every file is in. Compare the counts below with the old shop.')
    } catch (error) { setNotice(''); setError(errorMessage(error)) }
    finally { lock.current = false; setBusy(false) }
  }
  if (!can('admin')) return null
  const complete = parts.length > 0 && parts.every(part => done[part.name])
  const agreed = parts.filter(part => part.kind === 'consent').flatMap(part => part.rows.filter(row => row.status === 'subscribed'))
  return <section className="st-panel st-stack" aria-labelledby="moved-records-heading">
    <h2 id="moved-records-heading">Bring in customers, marketing choices and past orders</h2>
    <p>Choose all the prepared customers, consent and history files together. People and orders that are already here are skipped. Nobody is charged and no message is sent. The <a href="/docs/move-in#move-a-whole-shop">move-in guide</a> describes the files.</p>
    <label>Prepared JSON files<input type="file" multiple accept=".json,application/json" disabled={busy} onChange={event => { const files = [...event.target.files ?? []]; event.target.value = ''; if (files.length) void choose(files) }} /></label>
    {error && <Notice error>{error}</Notice>}{notice && <Notice>{notice}</Notice>}
    {parts.length > 0 && <>
      {parts.some(part => part.kind === 'history') && <label>Name of the old shop system<input maxLength={100} value={source} disabled={busy || Object.keys(done).length > 0} placeholder="Shopify, WooCommerce, Squarespace or Etsy" onChange={event => { setSource(event.target.value); setConfirmed(false) }} /><small>Write the same name every time. An order is recognized by this name and its old number.</small></label>}
      <dl className="st-definition">{kinds.map(kind => { const own = parts.filter(part => part.kind === kind), results = own.flatMap(part => done[part.name] ?? []); return own.length > 0 && <div key={kind}>
        <dt>{titles[kind]} · {own.length} {own.length === 1 ? 'file' : 'files'}</dt>
        <dd>{summary(kind, own.flatMap(part => part.rows))}{results.length > 0 && <div><strong>{total(results, result => result.added)} brought in{total(results, result => result.known) > 0 && ` · ${total(results, result => result.known)} already here`}</strong></div>}</dd></div> })}</dl>
      {agreed.length > 0 && <details><summary>See who said yes to marketing, where and when</summary><ol>{agreed.map((row, index) => <li key={index} style={{ overflowWrap: 'anywhere' }}>{row.email} · {row.channel} · {row.proof?.source ?? 'no place given'} · {row.proof?.at ? <When at={row.proof.at} /> : 'no date given'}</li>)}</ol></details>}
      {!complete && <label className="st-checkbox"><input type="checkbox" checked={confirmed} disabled={busy} onChange={event => setConfirmed(event.target.checked)} />These counts match the old shop, and I approve bringing in these people, their choices and their past orders.{agreed.length > 0 && ' Everyone marked yes agreed to marketing on the date and in the place shown.'}</label>}
      <div className="st-actions"><button disabled={busy || !confirmed || complete || !source.trim() && parts.some(part => part.kind === 'history')} onClick={() => void run()}>{complete ? 'Files brought in' : `Bring in ${parts.length} ${parts.length === 1 ? 'file' : 'files'}`}</button></div>
    </>}
  </section>
}
