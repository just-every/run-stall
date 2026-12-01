import { useState, type FormEvent } from 'react'
import { reviewPolicy, type ModerationStatus, type ReviewLine } from '../reviews/model'
import { errorMessage, request } from './api'
import { Notice } from './primitives'

const progress:Record<ModerationStatus,string> = {
 pending:'Review submitted and awaiting moderation.',
 approved:'Your review is approved.',
 rejected:'Your review was withheld under the review policy.',
}

export function PurchaseReview({orderId,line}:{orderId:string;line:ReviewLine}) {
 const [submitted,setSubmitted] = useState(false), [busy,setBusy] = useState(false), [error,setError] = useState('')
 const status = line.status==='eligible'&&submitted?'pending':line.status

 async function submit(event:FormEvent<HTMLFormElement>) {
  event.preventDefault()
  if(busy) return
  const fields = new FormData(event.currentTarget)
  setBusy(true)
  setError('')
  try {
   await request('/api/stall/account/reviews',{
    orderId,sku:line.sku,rating:Number(fields.get('rating')),body:fields.get('body'),reviewerName:fields.get('reviewerName'),
   })
   setSubmitted(true)
  } catch(failure) { setError(errorMessage(failure)) }
  finally { setBusy(false) }
 }

 if(status!=='eligible') return <p role="status"><strong>{line.name}</strong> · {progress[status]}</p>
 return <details>
  <summary>Write a review for {line.name}</summary>
  <form className="st-stack" onSubmit={submit}>
   <p>{reviewPolicy} Staff review each submission before it appears on the shop.</p>
   <label>Star rating<select name="rating" aria-label="Star rating" required defaultValue="">
    <option value="" disabled>Choose a rating</option>
    {[5,4,3,2,1].map(rating=><option key={rating} value={rating}>{rating} of 5 stars</option>)}
   </select></label>
   <label>Public display name (optional)<input name="reviewerName" maxLength={200}/></label>
   <label>Written review<textarea name="body" required maxLength={10000} rows={4}/></label>
   {error&&<Notice error>{error}</Notice>}
   <div className="st-actions"><button type="submit" disabled={busy}>{busy?'Submitting…':'Submit review'}</button></div>
  </form>
 </details>
}
