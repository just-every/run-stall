import { useRef,useState } from 'react'
import { errorMessage,money,request } from './api'
import { Notice } from './primitives'

type Quote = {giftCardCents:number;payableCents:number;lastFour:string}

export function useGiftCard(purchase:object,ready:boolean) {
 const [code,setCode]=useState('')
 const [result,setResult]=useState<{purchaseKey:string;quote?:Quote;error?:string}>()
 const [loading,setLoading]=useState(false)
 const generation=useRef(0)
 const purchaseKey=JSON.stringify(purchase)
 const current=ready&&result?.purchaseKey===purchaseKey?result:undefined

 function clear() {
  generation.current++
  setResult(undefined)
  setLoading(false)
 }

 async function apply() {
  if(!ready||!code.trim()||loading)return
  const attempt=++generation.current
  setResult(undefined)
  setLoading(true)
  try {
   const quote=await request<Quote>('/api/stall/gift-cards/quote',{...purchase,giftCardCode:code.trim()})
   if(attempt===generation.current)setResult({purchaseKey,quote})
  } catch(error) {
   if(attempt===generation.current)setResult({purchaseKey,error:errorMessage(error)})
  } finally {
   if(attempt===generation.current)setLoading(false)
  }
 }

 return {
  code,ready,loading,current,clear,apply,
  blocked:!!code.trim()&&!current?.quote,
  setCode:(value:string)=>{clear();setCode(value)},
 }
}

export function GiftCardCode({state,busy,changed}:{state:ReturnType<typeof useGiftCard>;busy:boolean;changed:()=>void}) {
 const {code,current,loading,ready}=state
 return <div className="st-stack">
  <label>Gift card code<input type="password" maxLength={48} autoComplete="off" spellCheck={false} value={code} disabled={busy} onChange={event=>{changed();state.setCode(event.target.value)}}/></label>
  {!!code.trim()&&<div className="st-actions">
   <button type="button" className="st-secondary" disabled={busy||loading||!ready} onClick={()=>{changed();void state.apply()}}>{loading?'Checking gift card…':'Apply gift card'}</button>
   <button type="button" className="st-link" disabled={busy} onClick={()=>{changed();state.setCode('')}}>Remove gift card</button>
  </div>}
  {current?.error&&<Notice error>{current.error}</Notice>}
  {current?.quote&&<div className="st-row"><span>Gift card ending {current.quote.lastFour}</span><strong>−{money(current.quote.giftCardCents)}</strong></div>}
 </div>
}
