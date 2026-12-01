import { useEffect, useState } from 'react'
import { HydrationUnit } from '../../base/hydration/unit'
import type { Invoice } from '../order-draft-model'
import { errorMessage, money, request } from './api'
import { Chrome, Notice, Section } from './primitives'

export function InvoicePage() {
 const [invoice,setInvoice]=useState<Invoice>(),[problem,setProblem]=useState('')
 useEffect(()=>{
  let active=true
  const token=location.hash.slice(1)
  if(!token) {setProblem('Open the full invoice link shared by the shop.');return}
  request<Invoice>('/api/stall/invoice',undefined,'GET',{'X-Stall-Invoice-Token':token})
   .then(value=>{if(active)setInvoice(value)})
   .catch(error=>{if(active)setProblem(errorMessage(error))})
  return ()=>{active=false}
 },[])
 return <div className="st-app st-store"><Chrome /><main id="main" className="st-store-main st-store-narrow"><HydrationUnit><Section title="Invoice">
  {problem&&<Notice error>{problem}</Notice>}
  {!invoice&&!problem&&<p role="status">Opening invoice…</p>}
  {invoice&&<div className="st-stack">
   <ul className="st-lines">{invoice.lines.map(line=><li key={line.sku}><span>{line.name} × {line.quantity}{line.variant&&<small className="st-line-detail">{Object.values(line.variant).join(' · ')}</small>}</span><strong>{money(line.unitCents*line.quantity)}</strong></li>)}</ul>
   <div className="st-row"><span>Shipping</span><strong>{money(invoice.shippingCents)}</strong></div>
   <div className="st-total"><span>Amount due · USD</span><strong>{money(invoice.totalCents)}</strong></div>
   <h3>Payment instructions</h3>
   <p style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{invoice.paymentInstructions}</p>
   <p className="st-small">Pay the shop using these instructions. This page does not collect payment.</p>
   <p className="st-small">Link expires <time dateTime={invoice.expiresAt}>{new Date(invoice.expiresAt).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short',timeZone:'UTC'})} UTC</time>.</p>
  </div>}
 </Section></HydrationUnit></main></div>
}
