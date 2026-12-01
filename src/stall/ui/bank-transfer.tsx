import { useEffect,useState } from 'react'
import { money } from './api'
import { Section } from './primitives'
import { useBusinessTime } from './presentation'
import type { Order,Run,State } from './types'

export function BankTransferSettings({ settings,busy,run }:{settings:NonNullable<State['bankTransferSettings']>;busy:boolean;run:Run}) {
 const [enabled,setEnabled]=useState(settings.enabled),[instructions,setInstructions]=useState(settings.instructions)
 useEffect(()=>{setEnabled(settings.enabled);setInstructions(settings.instructions)},[settings.revision])
 return <Section title="Bank transfer"><form className="st-stack" onSubmit={event=>{
  event.preventDefault()
  void run('payment.bank-transfer.configure',{revision:settings.revision,enabled,instructions})
 }}>
  <label className="st-checkbox"><input type="checkbox" checked={enabled} disabled={busy} onChange={event=>setEnabled(event.target.checked)} />Offer bank transfer at checkout</label>
  <label>Payment instructions<textarea required={enabled} disabled={busy||!enabled} maxLength={2000} value={instructions} onChange={event=>setInstructions(event.target.value)} /></label>
  <p className="st-small">Shoppers see these instructions, the exact USD total and an order reference after placing an order. Orders wait for staff to record receipt before stock is reserved. This option is unavailable while Stripe Tax is enabled.</p>
  <div className="st-actions"><button disabled={busy}>Save bank transfer settings</button></div>
 </form></Section>
}

export function BankTransferReceipt({ order,busy,run }:{order:Order;busy:boolean;run:Run}) {
 const {timeZone}=useBusinessTime()
 const [amount,setAmount]=useState(()=>order.manualPayment?(order.manualPayment.amountCents/100).toFixed(2):'')
 const [reference,setReference]=useState(order.manualPayment?.reference??'')
 const [receivedOn,setReceivedOn]=useState(()=>order.manualPayment?.receivedOn??new Intl.DateTimeFormat('en-CA',{timeZone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()))
 return <form className="st-stack" onSubmit={event=>{
  event.preventDefault()
  void run('order.bank-transfer.receive',{orderId:order.id,revision:order.revision,amountCents:Math.round(Number(amount)*100),receivedOn,reference})
 }}>
  <p>Match the transfer to order reference <strong>{order.id}</strong> and the exact total of <strong>{money(order.totalCents)} USD</strong>.</p>
  <label>Amount received (USD)<input required inputMode="decimal" pattern="[0-9]+([.][0-9]{1,2})?" maxLength={10} value={amount} disabled={busy} onChange={event=>setAmount(event.target.value)} /></label>
  <label>Payment received on<input type="date" required value={receivedOn} disabled={busy} onChange={event=>setReceivedOn(event.target.value)} /></label>
  <label>Payment reference (optional)<input maxLength={500} value={reference} disabled={busy} onChange={event=>setReference(event.target.value)} /></label>
  <div className="st-actions"><button disabled={busy}>{order.payment?'Retry bank transfer reservation':'Record bank transfer receipt'}</button></div>
 </form>
}

export const emptyBankTransferAddress={name:'',line1:'',line2:'',city:'',state:'',country:'US' as const}
export function BankTransferAddress({ address,change,busy }:{address:typeof emptyBankTransferAddress;change:(address:typeof emptyBankTransferAddress)=>void;busy:boolean}) {
 return <fieldset className="st-stack" disabled={busy}><legend>US delivery address</legend>
  {([['name','Recipient','shipping name'],['line1','Street address','shipping address-line1'],['line2','Address line 2','shipping address-line2'],['city','City','shipping address-level2'],['state','US state','shipping address-level1']] as const).map(([key,label,complete])=><label key={key}>{label}<input autoComplete={complete} required={key!=='line2'} maxLength={key==='state'?2:key==='city'?100:200} value={address[key]} onChange={event=>change({...address,[key]:event.target.value})} /></label>)}
 </fieldset>
}
