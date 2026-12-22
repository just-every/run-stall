import { useState } from 'react'
import { canOfferSubstitution } from '../model'
import { errorMessage,money,request } from './api'
import { useCan } from './authority'
import type { OwnOrder } from './customer-types'
import { shortId,usePerson,When } from './presentation'
import { Notice } from './primitives'
import type { Order,Run } from './types'

type Offer=NonNullable<OwnOrder['substitution']>
function ReplacementLines({ changes, currency }: { changes: Offer['changes']; currency: string }) {
 return <ul className="st-lines">{changes.map(({original,replacement})=><li key={original.sku}>
  <span>{original.name} ({original.sku}) → {replacement.name} ({replacement.sku}) × {replacement.quantity}</span>
  <strong>{money(replacement.unitCents,currency)} each</strong>
 </li>)}</ul>
}

export function DeskSubstitution({order,busy,run}:{order:Order;busy:boolean;run:Run}) {
 const can=useCan(),person=usePerson(),offer=order.substitution
 const eligible=canOfferSubstitution(order),canPropose=eligible&&can('substitution.propose')
 if(!offer&&!canPropose)return null
 const payload={orderId:order.id,revision:order.revision}
 return <section className="st-panel-block st-stack">
  <h3>Stock substitution</h3>
  {offer&&<>
   <ReplacementLines changes={offer.changes} currency={order.currency}/>
   <p className="st-small">Proposed by {person(offer.proposedBy)} · stock checked <When at={offer.observedAt}/></p>
   {offer.status!=='proposed'&&<p className="st-small">Approved by {person(offer.approval.by)} · <When at={offer.approval.at}/></p>}
   {offer.status==='offered'&&<p>{eligible?'Awaiting shopper acceptance on their private order page.':'The offer is no longer available for acceptance.'}</p>}
   {offer.status==='accepted'&&<>
    <p>Shopper accepted <When at={offer.acceptedAt}/>.</p>
    <h4>Replacement shipment draft {shortId(offer.shipmentDraft.id)}</h4>
    <ul className="st-lines">{offer.shipmentDraft.lines.map((line,index)=><li key={index}><span>{line.name} ({line.sku}) × {line.quantity}</span><strong>{money(line.unitCents,order.currency)} each</strong></li>)}</ul>
    <p className="st-small">Stock rechecked <When at={offer.shipmentDraft.stockCheckedAt}/>. The draft awaits staff fulfillment and stock reservation.</p>
   </>}
  </>}
  {canPropose&&offer?.status!=='accepted'&&<div className="st-actions">
   {offer?.status==='proposed'&&can('substitution.approve')&&<button disabled={busy} onClick={()=>void run('substitution.approve',{...payload,offerId:offer.id})}>Approve offer for shopper</button>}
   <button className="st-secondary" disabled={busy} onClick={()=>void run('substitution.propose',payload)}>{offer?'Find a new replacement offer':'Find same-price replacements'}</button>
  </div>}
 </section>
}

export function ShopperSubstitution({orderId,currency,offer,guest,updated}:{orderId:string;currency:string;offer:Offer;guest:boolean;updated:(order:OwnOrder)=>void}) {
 const [busy,setBusy]=useState(false),[error,setError]=useState('')
 async function accept() {
  setBusy(true);setError('')
  try {
   const result=await request<{order:OwnOrder}>(`/api/stall/account/orders/${encodeURIComponent(orderId)}/substitution`,{offerId:offer.id})
   updated(result.order)
  } catch(error) { setError(errorMessage(error)) }
  finally { setBusy(false) }
 }
 return <section className="st-stack" aria-label="Stock substitution">
  <h4>{offer.status==='accepted'?'Replacement accepted':'Replacement offer'}</h4>
  <ReplacementLines changes={offer.changes} currency={currency}/>
  <p>Your order total stays the same.</p>
  {offer.status==='accepted'?<p role="status">The shop has your acceptance and will review the shipment draft.</p>
   :guest?<a href="/signin?returnTo=%2Forder">Sign in with your order email to accept</a>
   :<div className="st-actions"><button disabled={busy} onClick={()=>void accept()}>{busy?'Checking stock…':'Accept replacement'}</button></div>}
  {error&&<Notice error>{error}</Notice>}
 </section>
}
