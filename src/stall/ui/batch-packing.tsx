import { useState } from 'react'
import { errorMessage, request } from './api'
import { Notice } from './primitives'
import { shortId } from './presentation'
import type { BatchOutcome, BatchReview } from '../shipping-batch-model'

export function BatchPacking({ orderIds, busy, lockSelection, refresh }: {
  orderIds: string[]; busy: boolean; lockSelection: (locked: boolean) => void; refresh: () => void
}) {
  const [review, setReview] = useState<BatchReview>()
  const [references, setReferences] = useState<Record<string, string>>({})
  const [editing, setEditing] = useState(false)
  const [working, setWorking] = useState(false)
  const [dispatchAttempted, setDispatchAttempted] = useState(false)
  const [outcomes, setOutcomes] = useState<BatchOutcome[]>([])
  const [error, setError] = useState('')
  const complete = outcomes.length > 0 && outcomes.every(order => order.status === 'shipped')
  const disabled = busy || working

  async function reviewBatch() {
    setWorking(true); setError(''); lockSelection(true)
    try {
      const { result } = await request<{ result: BatchReview }>('/api/stall/commands', {
        type: 'shipment.batch.review', payload: { orders: orderIds.map(orderId => ({ orderId, reference: references[orderId]?.trim() })) },
      })
      setReview(result)
      setReferences(Object.fromEntries(result.eligible.map(order => [order.orderId, order.reference])))
      setEditing(!result.id)
    } catch (error) {
      setError(errorMessage(error))
      if (!review) lockSelection(false)
    } finally { setWorking(false) }
  }

  async function approve() {
    if (!review?.id) return
    setWorking(true); setError(''); setDispatchAttempted(true)
    try {
      const { result } = await request<{ result: { outcomes: BatchOutcome[] } }>('/api/stall/commands', {
        type: 'shipment.batch.approve', payload: { id: review.id, revision: review.revision },
      })
      setOutcomes(result.outcomes)
      refresh()
    } catch (error) { setError(errorMessage(error)) }
    finally { setWorking(false) }
  }

  function editSelection() {
    setReview(undefined); setEditing(false); setDispatchAttempted(false); setOutcomes([]); setError('')
    lockSelection(false)
  }

  return <section className="st-panel st-stack st-batch-packing" aria-labelledby="batch-packing-title">
    <h2 id="batch-packing-title">Batch packing</h2>
    {error && <Notice error>{error}</Notice>}
    {!review && <div className="st-actions">
      <span>{orderIds.length ? `${orderIds.length} selected` : 'Select orders in the table to pack together.'}</span>
      <button disabled={disabled || !orderIds.length} onClick={() => void reviewBatch()}>Review batch</button>
    </div>}
    {review && <>
      {review.eligible.length > 0 && <>
        <h3>Tracking references</h3>
        {editing ? <div className="st-stack">{review.eligible.map(order => <label key={order.orderId}>
          Tracking reference for order {shortId(order.orderId)}
          <input value={references[order.orderId] ?? ''} maxLength={160} required disabled={disabled}
            onChange={event => setReferences({ ...references, [order.orderId]: event.target.value })} />
        </label>)}</div> : <ul>{review.eligible.map(order => <li key={order.orderId}>Order {shortId(order.orderId)} · {order.reference}</li>)}</ul>}
      </>}
      {review.skipped.length > 0 && <>
        <h3>Skipped orders</h3>
        <ul>{review.skipped.map(order => <li key={order.orderId}>Order {shortId(order.orderId)} · {order.reason}</li>)}</ul>
      </>}
      {outcomes.length > 0 && <div aria-live="polite">
        <h3>Dispatch results</h3>
        <ul>{outcomes.map(order => <li key={order.orderId}>Order {shortId(order.orderId)} · {order.status === 'shipped' ? 'Dispatched' : order.reason}</li>)}</ul>
      </div>}
      <div className="st-actions">
        {editing && review.eligible.length > 0 && <button disabled={disabled || review.eligible.some(order => !references[order.orderId]?.trim())}
          onClick={() => void reviewBatch()}>Review tracking references</button>}
        {review.id && !editing && <>
          <a href={`/api/stall/packing-slip?batchId=${encodeURIComponent(review.id)}`} target="_blank" rel="noreferrer">Print pick list and packing slips<span className="st-sr-only"> (new tab)</span></a>
          {!complete && <button disabled={disabled} onClick={() => void approve()}>{dispatchAttempted ? 'Retry dispatch' : 'Approve dispatch'}</button>}
          {!dispatchAttempted && <button className="st-secondary" disabled={disabled} onClick={() => setEditing(true)}>Edit tracking references</button>}
        </>}
        {!dispatchAttempted && <button className="st-secondary" disabled={disabled} onClick={editSelection}>Edit selection</button>}
        {dispatchAttempted && error && <button className="st-secondary" disabled={disabled} onClick={editSelection}>Review selection again</button>}
      </div>
    </>}
  </section>
}
