import { useEffect, useState } from 'react'
import { errorMessage, request } from './api'
import type { Cart } from './customer-types'
import { Chrome, Notice, Section } from './primitives'
import { ReorderCart } from './reorder-cart'

type Link = { token: string; unsubscribe: boolean; cartId?: never } | { cartId: string; token?: never; unsubscribe?: never }

export function RecoveryLink({ token, unsubscribe, cartId, close }: Link & { close: () => void }) {
 const [cart,setCart]=useState<Cart>(),[busy,setBusy]=useState(false),[error,setError]=useState(''),[unsubscribed,setUnsubscribed]=useState(false)
 useEffect(()=>{
  if(!cartId)return
  setBusy(true)
  void request<{cart:Cart}>('/api/stall/cart?cartId='+encodeURIComponent(cartId)).then(result=>{
   if(!result.cart.value.recovery)throw new Error('This restored basket is unavailable.')
   setCart(result.cart)
  }).catch(error=>setError(errorMessage(error))).finally(()=>setBusy(false))
 },[cartId])
 async function confirm() {
  setBusy(true);setError('')
  try {
   if(unsubscribe) {
    await request('/api/stall/cart/recovery/unsubscribe',{token})
    setUnsubscribed(true)
   } else {
    const result=await request<{cart:Cart}>('/api/stall/cart/recovery',{token})
    history.replaceState(history.state,'','/shop?basket='+encodeURIComponent(result.cart.id))
    setCart(result.cart)
   }
  } catch(error) {setError(errorMessage(error))}
  finally {setBusy(false)}
 }
 return <div className="st-app st-store"><Chrome/><main id="main" className="st-store-main">
  {cart?<ReorderCart initial={cart} close={close} recovered/>:<Section title={unsubscribe?'Unsubscribe from email reminders':'Restore your basket'}>
   {error&&<Notice error>{error}</Notice>}
   {cartId?(busy&&<p role="status">Loading your restored basket…</p>):unsubscribed?<Notice>You’re unsubscribed from checkout reminders and other marketing emails.</Notice>:<>
    <p>{unsubscribe?'Stop checkout reminders and other marketing emails from this shop.':'Open your saved items and review current prices, stock and delivery before payment.'}</p>
    <button disabled={busy} onClick={()=>void confirm()}>{unsubscribe?'Unsubscribe':'Restore basket'}</button>
   </>}
   <button className="st-secondary" disabled={busy} onClick={close}>Back to shop</button>
  </Section>}
 </main></div>
}
