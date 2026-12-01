import { useEffect,useRef,useState,type FormEvent } from 'react'
import { errorMessage,money,request } from './api'
import { Notice,Section } from './primitives'
import { When } from './presentation'

type Card = {id:string;lastFour:string;issuedCents:number;balanceCents:number;issuedAt:string;reason:string}
type Data = {cards:Card[];ledger:{eventId:string;kind:string;cardId:string;orderId:string;amountCents:number;createdAt:string;status:string}[]}

export function GiftCards() {
 const [data,setData]=useState<Data>()
 const [amount,setAmount]=useState(''),[reason,setReason]=useState('')
 const [review,setReview]=useState<{commandId:string;amountCents:number;reason:string}>()
 const [issued,setIssued]=useState<Card&{code:string}>()
 const [busy,setBusy]=useState(false),[error,setError]=useState('')
 const lock=useRef(false)
 const load=async()=>setData(await request<Data>('/api/stall/gift-cards'))
 useEffect(()=>{void load().catch(error=>setError(errorMessage(error)))},[])

 function inspect(event:FormEvent) {
  event.preventDefault()
  setError('')
  setReview({commandId:crypto.randomUUID(),amountCents:Math.round(Number(amount)*100),reason:reason.trim()})
 }

 async function issue() {
  if(lock.current||!review)return
  lock.current=true;setBusy(true);setError('')
  try {
   setIssued(await request<Card&{code:string}>('/api/stall/gift-cards',{...review,currency:'usd',confirmed:true}))
   setReview(undefined);setAmount('');setReason('')
   await load()
  } catch(error) {setError(errorMessage(error))}
  finally {lock.current=false;setBusy(false)}
 }

 return <Section title="Gift cards">
  <p>Issue a USD card to share directly with a shopper. They can spend it across orders in this shop. Issued cards have no expiry or inactivity fees.</p>
  {error&&<Notice error>{error}</Notice>}
  <form className="st-stack" onSubmit={inspect} onChange={()=>setReview(undefined)}>
   <div className="st-form-grid">
    <label>Gift card amount · USD<input required type="number" min="0.01" max="1000000" step="0.01" value={amount} disabled={busy||!!review} onChange={event=>setAmount(event.target.value)}/></label>
    <label>Issuance reason<input required maxLength={500} value={reason} disabled={busy||!!review} onChange={event=>setReason(event.target.value)}/></label>
   </div>
   {!review&&<div className="st-actions"><button disabled={busy||!reason.trim()}>Review gift card</button></div>}
  </form>
  {review&&<div className="st-stack" aria-label="Gift card review">
   <p>Issue {money(review.amountCents)} in gift card value for {review.reason}?</p>
   <div className="st-actions"><button disabled={busy} onClick={()=>void issue()}>Issue gift card</button><button className="st-secondary" disabled={busy} onClick={()=>setReview(undefined)}>Cancel review</button></div>
  </div>}
  {issued&&<div className="st-stack">
   <label>Shareable gift card code<input readOnly value={issued.code} onFocus={event=>event.target.select()}/></label>
   <p>Copy this code now and share it with the recipient. Anyone with the code can spend its balance.</p>
   <div className="st-actions"><button className="st-secondary" onClick={()=>setIssued(undefined)}>Hide gift card code</button></div>
  </div>}
  <div className="st-actions"><button className="st-secondary" disabled={busy} onClick={()=>{setError('');void load().catch(error=>setError(errorMessage(error)))}}>Refresh gift cards</button></div>
  {data?.cards.map(card=><details key={card.id}>
   <summary>Card ending {card.lastFour} · {money(card.balanceCents)} available</summary>
   <p>Issued {money(card.issuedCents)} on <When at={card.issuedAt}/> · {card.reason}</p>
   <ul className="st-lines">{data.ledger.filter(entry=>entry.cardId===card.id).map(entry=><li key={entry.kind+entry.eventId}><span>{entry.status} · <When at={entry.createdAt}/></span><strong>{money(entry.amountCents)}</strong></li>)}</ul>
  </details>)}
 </Section>
}
