import { useState } from 'react'
import { errorMessage, request } from './api'
import type { Cart } from './customer-types'
import { Chrome, Notice, Section } from './primitives'
import { ReorderCart } from './reorder-cart'

export function RecoveryLink({ token, unsubscribe, close }: { token: string; unsubscribe: boolean; close: () => void }) {
 const [cart,setCart]=useState<Cart>(),[busy,setBusy]=useState(false),[error,setError]=useState(''),[unsubscribed,setUnsubscribed]=useState(false)
 async function confirm() {
  setBusy(true);setError('')
  try {
   if(unsubscribe) {
    await request('/api/stall/cart/recovery/unsubscribe',{token})
    setUnsubscribed(true)
   } else setCart((await request<{cart:Cart}>('/api/stall/cart/recovery',{token})).cart)
  } catch(error) {setError(errorMessage(error))}
  finally {setBusy(false)}
 }
 return <div className="st-app st-store"><Chrome/><main id="main" className="st-store-main">
  {cart?<ReorderCart initial={cart} close={close} recovered/>:<Section title={unsubscribe?'Unsubscribe from email reminders':'Restore your basket'}>
   {error&&<Notice error>{error}</Notice>}
   {unsubscribed?<Notice>You’re unsubscribed from checkout reminders and other marketing emails.</Notice>:<>
    <p>{unsubscribe?'Stop checkout reminders and other marketing emails from this shop.':'Open your saved items and review current prices, stock and delivery before payment.'}</p>
    <button disabled={busy} onClick={()=>void confirm()}>{unsubscribe?'Unsubscribe':'Restore basket'}</button>
   </>}
   <button className="st-secondary" disabled={busy} onClick={close}>Back to shop</button>
  </Section>}
 </main></div>
}
