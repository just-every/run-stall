import { adjectives, countryName, currencyCode, homeCountry, placeRules, postalKey, postalLabel, shipsTo, type Country } from '../market'
import { useEffect, useState } from 'react'
import type { Run, State } from './types'
import { errorMessage, money, request } from './api'
import { ShippingChoice, useShippingQuote } from './shipping-options'
import { useBusinessTime, When } from './presentation'
import { staffPaymentLabel } from '../payment-labels'
import type { InvoiceLink, OrderDraft } from '../order-draft-model'
import type { Catalogue } from './shop'
import { Notice } from './primitives'

function usePayment(timeZone:string) {
 const [method,setMethod]=useState('check'),[reference,setReference]=useState('')
 const [receivedOn,setReceivedOn]=useState(()=>new Intl.DateTimeFormat('en-CA',{timeZone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()))
 return {method,setMethod,receivedOn,setReceivedOn,reference,setReference}
}

function PaymentFields({payment,disabled,timeZone}:{payment:ReturnType<typeof usePayment>;disabled:boolean;timeZone:string}) {
 return <fieldset className="st-stack" disabled={disabled}>
  <legend>Payment received</legend>
  <label>Payment method<select value={payment.method} onChange={event=>payment.setMethod(event.target.value)}><option value="cash">Cash</option><option value="check">Check</option><option value="bank_transfer">Bank transfer</option><option value="other">Other</option></select></label>
  <label>Payment received on<input type="date" required value={payment.receivedOn} onChange={event=>payment.setReceivedOn(event.target.value)} /></label>
  <p className="st-small">Received date uses {timeZone}.</p>
  <label>Payment reference (optional)<input maxLength={500} value={payment.reference} onChange={event=>payment.setReference(event.target.value)} /></label>
 </fieldset>
}

export function ManualOrder({busy,run,close,draft,onDraftSaved}:{busy:boolean;run:Run;close:()=>void;draft?:OrderDraft|null;onDraftSaved?:(draft:OrderDraft)=>void}) {
 const {timeZone}=useBusinessTime(),drafting=draft!==undefined
 const [items,setItems]=useState<Catalogue['items']>([]),[catalogueProblem,setCatalogueProblem]=useState('')
 const [quantities,setQuantities]=useState<Record<string,string>>(()=>Object.fromEntries((draft?.lines??[]).map(line=>[line.sku,String(line.quantity)])))
 const [customer,setCustomer]=useState(()=>({
  customerEmail:draft?.customerEmail??'',name:draft?.shippingDetails.name??'',line1:draft?.shippingDetails.address.line1??'',
  line2:draft?.shippingDetails.address.line2??'',city:draft?.shippingDetails.address.city??'',state:draft?.shippingDetails.address.state??'',postal_code:draft?.shippingDetails.address.postal_code??'',country:draft?.shippingDetails.address.country??homeCountry,
 }))
 const [instructions,setInstructions]=useState(draft?.paymentInstructions??''),payment=usePayment(timeZone)
 const [reviewed,setReviewed]=useState<number|null>(null),[key]=useState(()=>crypto.randomUUID())
 useEffect(()=>{
  let active=true
  request<Catalogue>('/api/stall/catalogue').then(value=>{if(active)setItems(value.items)})
   .catch(error=>{if(active)setCatalogueProblem(errorMessage(error))})
  return ()=>{active=false}
 },[])
 const lines=items.filter(item=>Number(quantities[item.sku])>0).map(item=>({sku:item.sku,quantity:Number(quantities[item.sku])}))
 const missing=(draft?.lines??[]).filter(line=>!items.some(item=>item.sku===line.sku)&&Number(quantities[line.sku])>0)
 const options=useShippingQuote(lines,customer.postal_code,draft?.shipping.service.code,customer.country),service=options.chosen
 const currentTotal=lines.reduce((sum,line)=>sum+line.quantity*items.find(item=>item.sku===line.sku)!.unitCents,0)+(service?.cents??0)
 const total=reviewed??currentTotal,disabled=busy||reviewed!==null
 const heading=drafting?draft?'Edit draft order':'New draft order':'Record a paid sale'
 const field=(name:keyof typeof customer,label:string,required=true)=><label>{label}<input required={required} value={customer[name]} maxLength={name==='state'?placeRules(customer.country as Country).stateLimit:name==='postal_code'?10:200} type={name==='customerEmail'?'email':'text'} onChange={event=>setCustomer({...customer,[name]:event.target.value})} disabled={disabled} /></label>
 function save() {
  if(!service)return
  const {customerEmail,name,...address}=customer
  const selection={customerEmail,name,address,lines,expectedTotalCents:total,shipping:{service:service.code,quote:service.quote}}
  if(drafting) {
   void run('order.draft.save',{...selection,paymentInstructions:instructions,...(draft?{draftId:draft.id,revision:draft.revision}:{})},result=>onDraftSaved?.(result as OrderDraft))
   return
  }
  if(reviewed===null) {setReviewed(total);return}
  const {method,receivedOn,reference}=payment
  void run('order.manual',{...selection,idempotencyKey:key,amountCents:total,method,receivedOn,reference}).then(saved=>{if(saved)close()})
 }
 return <section className="st-panel-block" aria-label={drafting?heading:'Manual retail order'}>
  <h2>{heading}</h2>
  {drafting?<p>Save the reviewed total and share an invoice when ready. Stock is reserved when you record payment.</p>:<p>{staffPaymentLabel}. Enter a sale already paid outside Stall. No confirmation or receipt is sent.</p>}
  {catalogueProblem&&<Notice error>{catalogueProblem}</Notice>}
  <form className="st-stack" onSubmit={event=>{event.preventDefault();save()}}>
   <fieldset className="st-stack" disabled={disabled}><legend>Published items · current {currencyCode} prices</legend>
    {items.map(item=><label key={item.sku}>{item.name} · {money(item.unitCents)}<input aria-label={`Manual quantity for ${item.name}`} type="number" min="0" max="1000" step="1" value={quantities[item.sku]??'0'} onChange={event=>setQuantities({...quantities,[item.sku]:event.target.value})} /></label>)}
    {missing.map(line=><div key={line.sku} className="st-row"><span>{line.name} is no longer available in the catalog.</span><button type="button" className="st-secondary" onClick={()=>setQuantities({...quantities,[line.sku]:'0'})}>Remove {line.sku}</button></div>)}
   </fieldset>
   {field('customerEmail','Customer email')}{field('name','Customer name')}{field('line1','Address line 1')}{field('line2','Address line 2',false)}{field('city','City')}{customer.country==='NZ'?field('state','Region',false):field('state',`${adjectives([customer.country as Country],'and')} state`)}{field('postal_code',postalLabel(customer.country))}
   {shipsTo.length>1&&<label>Country<select value={customer.country} disabled={disabled} onChange={event=>setCustomer({...customer,country:event.target.value})}>{shipsTo.map(code=><option key={code} value={code}>{countryName(code)}</option>)}</select></label>}
   {drafting?<label>Payment instructions<textarea value={instructions} maxLength={2000} disabled={busy} placeholder="Tell the customer how to pay the shop" onChange={event=>setInstructions(event.target.value)} /></label>:<PaymentFields payment={payment} disabled={disabled} timeZone={timeZone} />}
   <ShippingChoice state={options} zip={customer.postal_code} country={customer.country} setZip={value=>setCustomer({...customer,postal_code:value})} busy={disabled} />
   <p>Shipping: {service?`${service.name} · ${money(service.cents)}`:'choose an option above'} · No tax recorded</p>
   <p><strong>{drafting?'Invoice total':'Total paid'}: {money(total)}</strong></p>
   {drafting&&draft?.invoiceExpiresAt&&<p>Saving changes invalidates the previous invoice link.</p>}
   {!drafting&&reviewed!==null&&<p>Confirm these items, customer, delivery address, received date and payment record. Stock will be reserved in Pier. Shipment still requires approval.</p>}
   <div className="st-actions">
    <button disabled={busy||!lines.length||lines.length>50||!!missing.length||total<50||!service||!postalKey(customer.country,customer.postal_code)||options.loading}>{drafting?'Save draft order':reviewed!==null?'Record paid sale':'Review paid sale'}</button>
    {!drafting&&reviewed!==null&&<button type="button" className="st-secondary" disabled={busy} onClick={()=>setReviewed(null)}>Edit sale</button>}
    <button type="button" className="st-secondary" disabled={busy} onClick={close}>{drafting?'Cancel draft edit':'Close manual order'}</button>
   </div>
  </form>
 </section>
}

function DraftPayment({draft,busy,run,close}:{draft:OrderDraft;busy:boolean;run:Run;close:()=>void}) {
 const {timeZone}=useBusinessTime(),payment=usePayment(timeZone)
 const [reviewed,setReviewed]=useState(false)
 return <form className="st-stack" onSubmit={event=>{
  event.preventDefault()
  if(!reviewed) {setReviewed(true);return}
  const {method,receivedOn,reference}=payment
  void run('order.draft.record',{draftId:draft.id,revision:draft.revision,amountCents:draft.totalCents,method,receivedOn,reference}).then(saved=>{if(saved)close()})
 }}>
  <p>{staffPaymentLabel}. Record the {money(draft.totalCents,draft.currency)} received outside Stall.</p>
  <PaymentFields payment={payment} disabled={busy||reviewed} timeZone={timeZone} />
  {reviewed&&<p>Confirm that you received the full amount. Stall will close the invoice and reserve the items in Pier.</p>}
  <div className="st-actions">
   <button disabled={busy}>{reviewed?'Confirm payment received':'Review payment'}</button>
   <button type="button" className="st-secondary" disabled={busy} onClick={()=>reviewed?setReviewed(false):close()}>{reviewed?'Edit payment':'Cancel payment'}</button>
  </div>
 </form>
}

const stateLabels:Record<OrderDraft['invoiceState'],string>={unshared:'Not shared',shared:'Link ready to share',opened:'Opened',expired:'Expired',paid:'Paid'}

export function DraftOrders({state,busy,run}:{state:State;busy:boolean;run:Run}) {
 const drafts=state.orderDrafts??[]
 const [editing,setEditing]=useState<OrderDraft|null|undefined>(),[selectedId,setSelectedId]=useState('')
 const [recording,setRecording]=useState<OrderDraft>(),[link,setLink]=useState<InvoiceLink>(),[copyStatus,setCopyStatus]=useState('')
 const selected=drafts.find(draft=>draft.id===selectedId)??drafts[0]
 const paidOrder=selected?.orderId?state.orders.find(order=>order.id===selected.orderId):undefined
 const needsReservation=paidOrder?.status==='paid'&&!paidOrder.reservation
 function show(id:string) {setSelectedId(id);setEditing(undefined);setRecording(undefined);setLink(undefined);setCopyStatus('')}
 async function copyLink(url:string) {
  try {await navigator.clipboard.writeText(url);setCopyStatus('Invoice link copied.')}
  catch {setCopyStatus('Select and copy the invoice link above.')}
 }
 const linkIsCurrent=!!link&&selected?.invoiceExpiresAt===link.expiresAt&&['shared','opened'].includes(selected.invoiceState)
 return <section className="st-panel-block st-stack" aria-label="Draft orders">
  <div className="st-view-head"><h2>Draft orders</h2><button className="st-secondary" disabled={busy} onClick={()=>{show('');setEditing(null)}}>New draft order</button></div>
  {editing!==undefined?<ManualOrder draft={editing} busy={busy} run={run} close={()=>setEditing(undefined)} onDraftSaved={draft=>show(draft.id)} />
   :!selected?<p>No draft orders yet.</p>:<>
    <label>Choose a draft<select value={selected.id} disabled={busy} onChange={event=>show(event.target.value)}>
     {drafts.map(draft=><option key={draft.id} value={draft.id}>{draft.shippingDetails.name} · {money(draft.totalCents,draft.currency)} · {stateLabels[draft.invoiceState]}</option>)}
    </select></label>
    <p>Invoice status: <strong>{stateLabels[selected.invoiceState]}</strong>{selected.invoiceExpiresAt&&selected.invoiceState!=='paid'&&<> · <When at={selected.invoiceExpiresAt} /></>}</p>
    <ul className="st-lines">{selected.lines.map(line=><li key={line.sku}><span>{line.name} × {line.quantity}</span><strong>{money(line.unitCents*line.quantity,selected.currency)}</strong></li>)}</ul>
    <p>Shipping {money(selected.shippingCents,selected.currency)} · <strong>Total {money(selected.totalCents,selected.currency)}</strong></p>
    {selected.orderId?<div className="st-stack">
      {needsReservation&&<><p>Payment is recorded. The stock reservation is still pending.</p>
       <button className="st-secondary" disabled={busy} onClick={()=>void run('order.draft.reserve',{draftId:selected.id,revision:selected.revision})}>Retry stock reservation</button></>}
      <a href={`#orders/${selected.orderId}`}>Open paid order</a>
     </div>:recording?.id===selected.id&&recording.revision===selected.revision?
      <DraftPayment key={recording.id} draft={recording} busy={busy} run={run} close={()=>setRecording(undefined)} />:<>
      {!selected.paymentInstructions&&<p>Add payment instructions before sharing an invoice link.</p>}
      <div className="st-actions">
       <button className="st-secondary" disabled={busy} onClick={()=>{setLink(undefined);setEditing(selected)}}>Edit draft</button>
       <button className="st-secondary" disabled={busy||!selected.paymentInstructions} onClick={()=>void run('order.draft.invoice',{draftId:selected.id,revision:selected.revision},result=>{setCopyStatus('');setLink(result as InvoiceLink)})}>Get invoice link</button>
       <button disabled={busy} onClick={()=>{setLink(undefined);setRecording(selected)}}>Record payment</button>
      </div>
      {link&&linkIsCurrent&&<div className="st-stack"><label>Shareable invoice link<input readOnly value={link.url} onFocus={event=>event.currentTarget.select()} /></label>
       <button type="button" className="st-secondary" onClick={()=>void copyLink(link.url)}>Copy invoice link</button>
       {copyStatus&&<p role="status">{copyStatus}</p>}
      </div>}
     </>}
   </>}
 </section>
}
