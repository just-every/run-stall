import { useEffect, useState, type FormEvent } from 'react'
import type { ParcelClaim, ParcelClaimDesk } from '../parcel-claims'
import { errorMessage, money, request } from './api'
import { shortId, usePerson, When } from './presentation'
import type { Order, Run } from './types'

type ClaimDetails = Pick<ParcelClaim, 'assigneeId' | 'evidence' | 'carrierReference' | 'insuranceReference'>
const field = (form: FormData, name: string) => String(form.get(name) ?? '')

function ClaimFields({ claim, staff }: { claim?: ClaimDetails; staff: ParcelClaimDesk['staff'] }) {
 const assignee = claim?.assigneeId ?? ''
 return <>
  <label>Responsible staff member
   <select name="assigneeId" required defaultValue={assignee}>
    <option value="">Choose staff</option>
    {assignee && !staff[assignee] && <option value={assignee} disabled>Previous assignee (inactive)</option>}
    {Object.entries(staff).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
   </select>
  </label>
  <label>Evidence<textarea name="evidence" required maxLength={4000} rows={3} defaultValue={claim?.evidence} /></label>
  <label>Carrier claim reference <input name="carrierReference" maxLength={160} defaultValue={claim?.carrierReference ?? ''} /></label>
  <label>Insurance reference <input name="insuranceReference" maxLength={160} defaultValue={claim?.insuranceReference ?? ''} /></label>
 </>
}

function claimFields(form: FormData): ClaimDetails {
 return {
  assigneeId: field(form, 'assigneeId'),
  evidence: field(form, 'evidence'),
  carrierReference: field(form, 'carrierReference'),
  insuranceReference: field(form, 'insuranceReference'),
 }
}

function OpenClaim({ order, desk, busy, run }: { order: Order; desk: ParcelClaimDesk; busy: boolean; run: Run }) {
 const dispatches = desk.dispatches.filter(dispatch => !desk.claims.some(claim => claim.dispatch.id === dispatch.id))
 if (!dispatches.length) return null
 async function submit(event: FormEvent<HTMLFormElement>) {
  event.preventDefault()
  const data = new FormData(event.currentTarget)
  await run('order.claim.open', { ...claimFields(data), orderId: order.id, revision: order.revision, dispatchId: field(data, 'dispatchId'), kind: field(data, 'kind') })
 }
 return <details>
  <summary>Open a parcel claim</summary>
  <form className="st-stack" aria-label="Open a parcel claim" onSubmit={event => void submit(event)}>
   <label>Dispatch<select name="dispatchId" defaultValue={dispatches.length === 1 ? dispatches[0].id : ''} required>
    <option value="">Choose a dispatch</option>
    {dispatches.map(dispatch => <option key={dispatch.id} value={dispatch.id}>{dispatch.reference}</option>)}
   </select></label>
   <label>Issue<select name="kind" defaultValue="" required><option value="">Choose an issue</option><option value="lost">Lost parcel</option><option value="damaged">Damaged parcel</option></select></label>
   <ClaimFields staff={desk.staff} />
   <div className="st-actions"><button className="st-secondary" disabled={busy}>Open claim</button></div>
  </form>
 </details>
}

function CloseClaim({ order, claim, replacements, busy, run }: { order: Order; claim: ParcelClaim; replacements: ParcelClaimDesk['replacements']; busy: boolean; run: Run }) {
 const refunds = order.refunds.filter(refund => refund.approval && refund.status === 'succeeded')
 if (!refunds.length && !replacements.length) return <p className="st-small">To close this claim, complete an approved refund on this order or ship a separately approved replacement order for this customer.</p>
 return <details>
  <summary>Close claim</summary>
  <form className="st-stack" aria-label="Close parcel claim" onSubmit={event => {
   event.preventDefault()
   const form = new FormData(event.currentTarget)
   const selected = field(form, 'resolution'), separator = selected.indexOf(':')
   void run('order.claim.close', { orderId: order.id, claimId: claim.id, revision: claim.revision, resolutionKind: selected.slice(0, separator), resolutionId: selected.slice(separator + 1), decision: field(form, 'decision') })
  }}>
   <label>Approved resolution
    <select name="resolution" defaultValue="" required>
     <option value="">Choose a refund or replacement</option>
     {!!refunds.length && <optgroup label="Completed refunds">{refunds.map(refund =>
      <option key={refund.id} value={`refund:${refund.id}`}>{money(refund.amountCents)} · {refund.reason}</option>
     )}</optgroup>}
     {!!replacements.length && <optgroup label="Shipped replacement orders">{replacements.map(replacement =>
      <option key={replacement.id} value={`replacement:${replacement.id}`}>Order {shortId(replacement.id)} · {replacement.reference}</option>
     )}</optgroup>}
    </select>
   </label>
   <label>Decision<textarea name="decision" required maxLength={2000} rows={3} /></label>
   <div className="st-actions"><button className="st-secondary" disabled={busy}>Record resolution</button></div>
  </form>
 </details>
}

function ClaimRecord({ claim, order, desk, busy, run }: { claim: ParcelClaim; order: Order; desk: ParcelClaimDesk; busy: boolean; run: Run }) {
 const person = usePerson()
 const name = (id: string) => desk.staff[id] ?? person(id)
 const { resolution } = claim
 const refund = resolution?.kind === 'refund' ? order.refunds.find(refund => refund.id === resolution.id) : undefined
 return <div className="st-claim">
  <h4>{claim.kind === 'lost' ? 'Lost parcel' : 'Damaged parcel'} · {resolution ? 'Closed' : 'Open'}</h4>
  <p className="st-reference">{claim.dispatch.reference}</p>
  <p className="st-small">Assigned to {name(claim.assigneeId)} · Opened by {name(claim.openedBy)} <When at={claim.openedAt} /></p>
  <p className="st-claim-evidence">{claim.evidence}</p>
  {claim.carrierReference && <p className="st-small">Carrier claim reference · {claim.carrierReference}</p>}
  {claim.insuranceReference && <p className="st-small">Insurance reference · {claim.insuranceReference}</p>}
  {resolution ? <>
   <p className="st-small">Closed by {name(resolution.by)} · <When at={resolution.at} /></p>
   <p className="st-claim-evidence">{resolution.decision}</p>
   {resolution.kind === 'replacement'
    ? <a href={`#orders/${encodeURIComponent(resolution.id)}`}>Replacement order {shortId(resolution.id)}</a>
    : <p className="st-small">{refund ? `${money(refund.amountCents)} refund` : 'Refund'} · {shortId(resolution.id)}</p>}
  </> : <>
   <details><summary>Edit claim</summary>
    <form className="st-stack" aria-label="Update parcel claim" onSubmit={event => {
     event.preventDefault()
     void run('order.claim.update', { ...claimFields(new FormData(event.currentTarget)), orderId: order.id, claimId: claim.id, revision: claim.revision })
    }}>
     <ClaimFields claim={claim} staff={desk.staff} />
     <div className="st-actions"><button className="st-secondary" disabled={busy}>Save claim</button></div>
    </form>
   </details>
   <CloseClaim order={order} claim={claim} replacements={desk.replacements} busy={busy} run={run} />
  </>}
 </div>
}

export function ParcelClaims({ order, busy, run }: { order: Order; busy: boolean; run: Run }) {
 const [desk, setDesk] = useState<ParcelClaimDesk | null>(null)
 const [error, setError] = useState('')
 const [loading, setLoading] = useState(true)
 useEffect(() => {
  if (busy) return
  let current = true
  setLoading(true)
  request<ParcelClaimDesk>(`/api/stall/orders/parcel-claims?orderId=${encodeURIComponent(order.id)}`).then(value => {
   if (current) { setDesk(value); setError('') }
  }).catch(failure => { if (current) setError(errorMessage(failure)) }).finally(() => { if (current) setLoading(false) })
  return () => { current = false }
 }, [order, busy])
 return <section className="st-panel-block st-parcel-claims" aria-label="Parcel claims">
  <h3>Parcel claims</h3>
  {error && <p className="st-small" role="alert">{error}</p>}
  {desk && <>
   {desk.claims.map(claim => <ClaimRecord key={claim.revision} claim={claim} order={order} desk={desk} busy={busy || loading || !!error} run={run} />)}
   <OpenClaim key={desk.claims.length} order={order} desk={desk} busy={busy || loading || !!error} run={run} />
  </>}
 </section>
}
