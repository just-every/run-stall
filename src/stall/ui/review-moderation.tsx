import { useEffect, useState } from 'react'
import { reviewPolicy, type ModerationReview, type ModerationStatus } from '../reviews/model'
import { errorMessage, request } from './api'
import { Notice, Section } from './primitives'

type Queue = { reviews:ModerationReview[]; total:number; limit:number }
const endpoint = '/api/stall/reviews/moderation'
const labels:Record<ModerationStatus,string> = {pending:'Awaiting moderation',approved:'Approved',rejected:'Withheld'}

export function ReviewModeration() {
 const [status,setStatus] = useState<ModerationStatus>('pending'), [offset,setOffset] = useState(0)
 const [queue,setQueue] = useState<Queue>(), [busy,setBusy] = useState(false), [refresh,setRefresh] = useState(0)
 const [error,setError] = useState(''), [notice,setNotice] = useState('')
 useEffect(()=>{
  let current = true
  setQueue(undefined)
  void request<Queue>(`${endpoint}?status=${status}&offset=${offset}`).then(result=>{
   if(current) setQueue(result)
  },failure=>{if(current) setError(errorMessage(failure))})
  return ()=>{current=false}
 },[status,offset,refresh])

 async function decide(review:ModerationReview,next:'approved'|'rejected') {
  if(busy) return
  setBusy(true)
  setError('')
  setNotice('')
  try {
   await request(endpoint,{id:review.id,revision:review.revision,status:next})
   setNotice(next==='approved'?'Review approved.':'Review withheld.')
   setOffset(0)
  } catch(failure) { setError(errorMessage(failure)) }
  finally { setBusy(false); setRefresh(value=>value+1) }
 }

 return <Section title="Review moderation">
  <p>{reviewPolicy}</p>
  <label>Review status<select aria-label="Review status" value={status} disabled={busy} onChange={event=>{
   setStatus(event.target.value as ModerationStatus); setOffset(0); setError(''); setNotice('')
  }}>{Object.entries(labels).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
  {error&&<Notice error>{error}</Notice>}
  {notice&&<Notice>{notice}</Notice>}
  {!queue&&!error&&<p role="status">Loading reviews…</p>}
  {queue?.reviews.length===0&&<p>No reviews in this view.</p>}
  {queue?.reviews.map(review=><article className="st-panel st-stack" key={review.id}>
   <h3>{review.productName}</h3>
   <p>{review.rating} of 5 stars · {review.reviewerName} · <time dateTime={review.date}>{new Date(review.date).toLocaleDateString()}</time></p>
   <p style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{review.body}</p>
   <div className="st-actions">
    {status!=='approved'&&<button type="button" disabled={busy} onClick={()=>void decide(review,'approved')}>Publish review</button>}
    {status!=='rejected'&&<button type="button" className="st-secondary" disabled={busy} onClick={()=>void decide(review,'rejected')}>Withhold review</button>}
   </div>
  </article>)}
  {queue&&(offset>0||queue.total>queue.limit)&&<div className="st-actions">
   <button type="button" className="st-secondary" disabled={busy||!offset} onClick={()=>setOffset(Math.max(0,offset-queue.limit))}>Previous reviews</button>
   <button type="button" className="st-secondary" disabled={busy||offset+queue.limit>=queue.total} onClick={()=>setOffset(offset+queue.limit)}>Next reviews</button>
  </div>}
 </Section>
}
