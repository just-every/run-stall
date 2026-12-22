import { currencyCode, namesCountry } from '../market'
import { useRef, useState } from 'react'
import { errorMessage, money, request } from './api'
import { Notice } from './primitives'
import { When } from './presentation'
import { useCan } from './authority'

export type OpenOrder = {
  customerEmail: string; name: string; address: { line1: string; line2?: string; city: string; state: string; postal_code: string; country: string }
  lines: { sku: string; quantity: number; unitCents: number }[]; expectedTotalCents: number
  movedFrom: { system: string; recordId: string; placedAt: string; currency?: string; shippingCents?: number; discountCents?: number; taxCents?: number; shippingName?: string; note?: string }
}
type Recorded = { status: string; error?: string }
/** What was paid, under the currency the file gives it; a file that names none is in US dollars. */
function paid(order: OpenOrder, cents: number) {
  const named = String(order.movedFrom.currency ?? 'USD').toUpperCase()
  return named === currencyCode ? money(cents) : `${(cents / 100).toFixed(2)} ${named}`
}

/** Orders paid in the old shop and still to be sent. A person confirms the list once; each order keeps its own result. */
export function OpenOrders({ reload }: { reload: () => Promise<void> }) {
  const can = useCan()
  const [orders, setOrders] = useState<OpenOrder[]>([]), [results, setResults] = useState<Record<string, Recorded>>({})
  const [confirmed, setConfirmed] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const lock = useRef(false)
  async function read(file: File) {
    setOrders([]); setResults({}); setConfirmed(false); setError('')
    try {
      const rows: unknown = JSON.parse(await file.text())
      if (!Array.isArray(rows) || !rows.length || rows.length > 200 || rows.some(row => !row?.movedFrom?.recordId || !Array.isArray(row.lines) || !row.address)) throw new Error('Choose a JSON list of 1 to 200 orders, each with movedFrom, lines and address.')
      setOrders(rows)
    } catch (error) { setError(errorMessage(error)) }
  }
  async function record() {
    if (lock.current) return
    lock.current = true; setBusy(true); setError('')
    try {
      // Sending the same order again returns the one already recorded, so a retry is safe.
      for (const order of orders.filter(order => !results[order.movedFrom.recordId] || results[order.movedFrom.recordId].error)) {
        let recorded: Recorded
        try { recorded = { status: (await request<{ result: { status: string } }>('/api/stall/commands', { type: 'order.manual', payload: order })).result.status } }
        catch (error) { recorded = { status: 'Not recorded', error: errorMessage(error) } }
        setResults(before => ({ ...before, [order.movedFrom.recordId]: recorded }))
      }
      await reload()
    } catch (error) { setError(errorMessage(error)) }
    finally { lock.current = false; setBusy(false) }
  }
  if (!can('order.manual')) return null
  const done = orders.length > 0 && orders.every(order => results[order.movedFrom.recordId] && !results[order.movedFrom.recordId].error)
  return <section className="st-panel st-stack" aria-labelledby="open-orders-heading">
    <h2 id="open-orders-heading">Bring in paid orders still to be sent</h2>
    <p>Each order keeps the price, date and number the customer has. Stock is reserved in Pier. Nobody is charged and no message is sent. The <a href="/docs/move-in#move-a-whole-shopify-shop">move-in guide</a> describes the file.</p>
    <label>Open orders JSON file<input type="file" accept=".json,application/json" disabled={busy} onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void read(file) }} /></label>
    {error && <Notice error>{error}</Notice>}
    {orders.length > 0 && <>
      <div className="st-table-wrap" style={{ overflowX: 'auto', minWidth: 0, maxWidth: '100%' }}><table><caption className="st-sr-only">Paid orders to bring in</caption>
        <thead><tr><th scope="col">Order</th><th scope="col">Placed</th><th scope="col">Customer</th><th scope="col">Items</th><th scope="col">Paid</th><th scope="col">Result</th></tr></thead>
        <tbody>{orders.map(order => { const result = results[order.movedFrom.recordId]; return <tr key={order.movedFrom.recordId}>
          <th scope="row">{order.movedFrom.recordId}</th><td><When at={order.movedFrom.placedAt} /></td>
          <td style={{ overflowWrap: 'anywhere', minWidth: '10rem' }}>{order.name}<div>{order.customerEmail}</div><div>{[order.address.line1, order.address.line2, order.address.city, order.address.state, order.address.postal_code, namesCountry && order.address.country].filter(Boolean).join(', ')}</div>{order.movedFrom.note && <div>Note: {order.movedFrom.note}</div>}</td>
          <td>{order.lines.map(line => <div key={line.sku}>{line.quantity} × {line.sku} at {paid(order, line.unitCents)}</div>)}</td><td>{paid(order, order.expectedTotalCents)}</td>
          <td>{result ? result.error ?? (result.status === 'shortfall' ? 'Recorded. Pier is short of stock.' : 'Recorded') : 'Ready'}</td></tr> })}</tbody></table></div>
      {!done && <label className="st-checkbox"><input type="checkbox" checked={confirmed} disabled={busy} onChange={event => setConfirmed(event.target.checked)} />These orders are paid, unsent and held in the old shop, which will not send them. This shop sends them from now on.</label>}
      <div className="st-actions"><button disabled={busy || !confirmed || done} onClick={() => void record()}>{done ? 'Orders recorded' : `Record ${orders.length} paid orders`}</button></div>
    </>}
  </section>
}
