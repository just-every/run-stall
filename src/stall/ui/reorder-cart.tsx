import { currencyCode } from '../market'
import { useEffect,useState } from 'react'
import { money,request,errorMessage,RequestError } from './api'
import { Notice,Section } from './primitives'
import { TaxCheckout,useTaxCheckout } from './tax-checkout'
import { CheckoutAnswers,useCheckoutAnswers } from './checkout-answers'
import { destination,ShippingChoice,useShippingQuote } from './shipping-options'
import { AddressFields,blankAddress } from './address-book'
import type { Address,Cart } from './customer-types'
type Review={reviewToken:string;review:{lines:{sku:string;name:string;quantity:number;unitCents:number}[];discountCents:number;shippingCents:number;taxCents:number;taxStatus:string;includedTax?:string;totalCents:number;storeCredit?:{appliedCents:number;remainingCents:number}}}
export function ReorderCart({initial,close,checkoutLink=false,recovered=false}:{initial:Cart;close:()=>void;checkoutLink?:boolean;recovered?:boolean}) {
 const [email,setEmail]=useState(initial.value.customerEmail),[addressOpen,setAddressOpen]=useState(!initial.value.shopper?.address?.line1)
 const [cart,setCart]=useState(initial),[address,setAddress]=useState<Address>(initial.value.shopper?.address??blankAddress),[review,setReview]=useState<Review>(),[error,setError]=useState(''),[busy,setBusy]=useState(false)
 const storeCredit=initial.value.paymentMethod==='store_credit'
 const questions=useCheckoutAnswers(storeCredit?initial.value.shopper:undefined),delivery=useShippingQuote(cart.value.lines,address.postal_code,undefined,address.country)
 const digital=delivery.chosen?.kind==='digital',collected=delivery.chosen?.kind==='pickup'
 const shipping=delivery.chosen?{service:delivery.chosen.code,quote:delivery.chosen.quote,...(digital?{}:{...destination(address.country),...(collected&&!address.postal_code?{}:{postalCode:address.postal_code})})}:undefined
 const tax=useTaxCheckout({lines:cart.value.lines,customerEmail:email,shipping,...(cart.value.promotionCode?{promotionCode:cart.value.promotionCode}:{})},address.postal_code,postal_code=>{setAddress({...address,postal_code});setReview(undefined)},address)
 useEffect(()=>setReview(undefined),[delivery.chosen?.quote,tax.quote?.quoteId])
 const notice=initial.value.recovery??initial.value.reorder
 async function quote(){
  const {definition}=questions
  if(!definition||!shipping)return
  setBusy(true);setError('')
  try {
   const answers=Object.fromEntries(Object.entries(questions.answers).filter(([key])=>definition.fields.some(field=>field.key===key)))
   const shopper={...(digital||collected?{}:{address}),answers,fieldsRevision:definition.revision,note:questions.note,giftMessage:questions.giftMessage,giftReceipt:questions.giftReceipt}
   const saved=await request<{cart:Cart}>('/api/stall/cart',{cartId:cart.id,revision:cart.revision,lines:cart.value.lines,customerEmail:email,shopper,...(storeCredit?{paymentMethod:initial.value.paymentMethod}:{}),...(cart.value.promotionCode?{promotionCode:cart.value.promotionCode}:{}),...(tax.quote?{taxQuoteId:tax.quote.quoteId,taxTotalCents:tax.quote.totalCents}:{}),shipping})
   setCart(saved.cart)
   setReview(await request<Review>('/api/stall/cart/review',{cartId:saved.cart.id,revision:saved.cart.revision}))
  }catch(error){if(error instanceof RequestError&&error.code==='QUOTE_CHANGED')delivery.reload();void tax.refused(error);setReview(undefined);setError(errorMessage(error))}finally{setBusy(false)}
 }
 async function pay(){
  if(!review||busy)return
  setBusy(true);setError('')
  try {
   const result=await request<{url:string}>('/api/stall/cart/checkout',{cartId:cart.id,revision:cart.revision,reviewToken:review.reviewToken})
   const url=new URL(result.url,location.origin)
   if(!(url.protocol==='https:'&&url.hostname==='checkout.stripe.com')&&!(url.origin===location.origin&&url.pathname==='/order'))throw Error('Payment could not open. Contact the shop.')
   location.assign(url.href)
  }catch(error){
   if(error instanceof RequestError&&error.code==='QUOTE_CHANGED')delivery.reload()
   setError(errorMessage(error))
   const current=await request<{cart:Cart}>('/api/stall/cart?cartId='+encodeURIComponent(cart.id)).catch(()=>null)
   // Once payment starts, retry the same reviewed intent if Stripe's response is lost.
   if(current){
    setCart(current.cart)
    if(!current.cart.locked||current.cart.revision!==cart.revision){setReview(undefined);void tax.refused(error)}
   }
   setBusy(false)
  }
 }
 return <Section title={recovered?"Review your restored basket":storeCredit?"Pay with store credit":checkoutLink?"Review checkout link":"Review your reorder"}><p>Current prices and availability apply. Review delivery and the full total before payment.</p>{error&&<Notice error>{error}</Notice>}{!!notice?.priceChanges.length&&<Notice><strong>Prices changed</strong><ul>{notice.priceChanges.map(line=><li key={line.sku}>{line.sku}: {money(line.previousUnitCents)} → {money(line.currentUnitCents)} each</li>)}</ul></Notice>}{!!notice?.quantityChanges?.length&&<Notice><strong>Quantities changed</strong><ul>{notice.quantityChanges.map(line=><li key={line.sku}>{line.sku} had {line.previousQuantity} in your basket. We restored the {line.currentQuantity} available.</li>)}</ul></Notice>}{!!notice?.omissions.length&&<Notice><strong>Items left out</strong><ul>{notice.omissions.map(line=><li key={line.sku}>{line.sku}: {line.reason}</li>)}</ul></Notice>}<ul className="st-lines">{cart.value.lines.map(line=><li key={line.sku}><span>{line.sku} × {line.quantity}{Object.entries(line.personalization??{}).map(([key,value])=><span className="st-line-detail" key={key}>{key}: {value}</span>)}</span></li>)}</ul>{!cart.value.lines.length?<Notice>No items can be reordered. <a href="/shop">Choose products in the shop</a>.</Notice>:<><label>Email for your order<input type="email" required value={email} disabled={busy} readOnly={storeCredit} onChange={event=>{setEmail(event.target.value);setReview(undefined)}}/></label>{cart.value.promotionCode&&<p>Promotion code: {cart.value.promotionCode}. Eligibility and the discount are checked in the reviewed total.</p>}{collected&&<p>You collect this order, so no address is needed.</p>}{!digital&&!collected&&<details open={addressOpen} onToggle={event=>setAddressOpen(event.currentTarget.open)}><summary>Delivery address</summary><div className="st-stack"><AddressFields value={address} disabled={busy} change={value=>{setAddress(value);setReview(undefined)}}/></div></details>}<ShippingChoice state={delivery} zip={address.postal_code} country={address.country} setZip={postal_code=>{setAddress({...address,postal_code});setReview(undefined)}} busy={busy}/><CheckoutAnswers state={questions} disabled={busy} changed={()=>setReview(undefined)}/><TaxCheckout state={tax} disabled={busy||!delivery.chosen}/>{review&&<div className="st-stack" aria-label="Current order totals"><ul className="st-lines">{review.review.lines.map(line=><li key={line.sku}><span>{line.name} × {line.quantity}</span><strong>{money(line.unitCents*line.quantity)}</strong></li>)}</ul><div className="st-row"><span>Promotion discount</span><strong>−{money(review.review.discountCents)}</strong></div><div className="st-row"><span>Shipping</span><strong>{money(review.review.shippingCents)}</strong></div>{!review.review.includedTax&&<div className="st-row"><span>Tax · {review.review.taxStatus==='no_tax_recorded'?'no tax recorded':'calculated'}</span><strong>{money(review.review.taxCents)}</strong></div>}<div className="st-total"><span>Total · {currencyCode}</span><strong>{money(review.review.totalCents)}</strong></div>{review.review.includedTax&&<p className="st-small">{review.review.includedTax}</p>}{review.review.storeCredit&&<>
  <div className="st-row"><span>Store credit applied</span><strong>{money(review.review.storeCredit.appliedCents)}</strong></div>
  <div className="st-row"><span>Store credit remaining after payment</span><strong>{money(review.review.storeCredit.remainingCents)}</strong></div>
 </>}</div>}<div className="st-actions">{storeCredit&&review&&<button type="button" className="st-secondary" disabled={busy} onClick={()=>setReview(undefined)}>Edit order</button>}{review?<button disabled={busy} onClick={()=>void pay()}>{busy?'Confirming payment…':`Pay ${money(review.review.totalCents)} with ${storeCredit?'store credit':'Stripe'}`}</button>:<button disabled={busy||cart.locked||!questions.definition||delivery.loading||!delivery.chosen||tax.blocked} onClick={()=>void quote()}>{busy?'Checking…':'Review current total'}</button>}</div></>}<button className="st-secondary" disabled={busy} onClick={close}>{checkoutLink||storeCredit?"Back to shop":"Back to order history"}</button></Section>
}
