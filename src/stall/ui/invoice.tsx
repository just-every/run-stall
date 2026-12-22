import { currencyCode } from '../market'
import { useEffect, useState } from 'react'
import { HydrationUnit } from '../../base/hydration/unit'
import type { Invoice } from '../order-draft-model'
import { errorMessage, money, request } from './api'
import { Brand, Notice, Section } from './primitives'

export function InvoicePage() {
 const [invoice,setInvoice]=useState<Invoice>(),[problem,setProblem]=useState('')
 useEffect(()=>{
  let generation=0,expiry:ReturnType<typeof setTimeout>|undefined
  function load() {
   clearTimeout(expiry)
   const current=++generation,token=location.hash.slice(1)
   setInvoice(undefined);setProblem('')
   if(!token) {setProblem('Open the full invoice link shared by the shop.');return}
   request<Invoice>('/api/stall/invoice',undefined,'GET',{'X-Stall-Invoice-Token':token})
    .then(value=>{
     if(generation!==current)return
     setInvoice(value)
     const remaining=Date.parse(value.expiresAt)-Date.now()
     if(remaining>=0)expiry=setTimeout(load,remaining+1)
    })
    .catch(error=>{if(generation===current)setProblem(errorMessage(error))})
  }
  const restore=(event:PageTransitionEvent)=>{if(event.persisted)load()}
  const resume=()=>{if(document.visibilityState==='visible')load()}
  load()
  addEventListener('hashchange',load)
  addEventListener('pageshow',restore)
  document.addEventListener('visibilitychange',resume)
  return ()=>{
   generation++
   clearTimeout(expiry)
   removeEventListener('hashchange',load)
   removeEventListener('pageshow',restore)
   document.removeEventListener('visibilitychange',resume)
  }
 },[])
 return <div className="st-app st-store"><div className="st-store-chrome"><HydrationUnit><header className="st-store-header"><Brand href="/shop" /></header></HydrationUnit></div><main id="main" className="st-store-main st-store-narrow"><Section title="Invoice">
  {problem&&<Notice error>{problem}</Notice>}
  {!invoice&&!problem&&<p role="status">Opening invoice…</p>}
  {invoice&&<div className="st-stack">
   <ul className="st-lines">{invoice.lines.map(line=><li key={line.sku}><span>{line.name} × {line.quantity}</span><strong>{money(line.unitCents*line.quantity)}</strong></li>)}</ul>
   <div className="st-row"><span>Shipping</span><strong>{money(invoice.shippingCents)}</strong></div>
   <div className="st-total"><span>Amount due · {currencyCode}</span><strong>{money(invoice.totalCents)}</strong></div>
   <h3>Payment instructions</h3>
   <p style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{invoice.paymentInstructions}</p>
   <p className="st-small">Pay the shop using these instructions. This page does not collect payment.</p>
   <p className="st-small">Link expires <time dateTime={invoice.expiresAt}>{new Date(invoice.expiresAt).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short',timeZone:'UTC'}) + ' UTC'}</time>.</p>
  </div>}
 </Section></main></div>
}
