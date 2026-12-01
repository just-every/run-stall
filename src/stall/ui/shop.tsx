import { BuyLink } from './buy-link'
import { RecoveryLink } from './recovery-link'
import type { Cart } from './customer-types'
import { TaxCheckout,useTaxCheckout } from './tax-checkout'
import type { CustomField } from '../product-details'
import { CustomFields } from './product-details'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { HydrationUnit } from '../../base/hydration/unit'
import { request, errorMessage, money } from './api'
import { Chrome, Empty, Notice, ProviderLinks, Section } from './primitives'
import { useDiscovery } from './discovery'
import { Facets, NoResults, Pager, ResultsBar, SearchBox } from './discovery-views'
import { FooterMenu } from './menus'
import { readBasket, writeBasket, type BasketLine } from './basket'
import { ShippingChoice, useShippingQuote, zipOf } from './shipping-options'
import { PromotionCode, usePromotionCode } from './promotion-code'
export interface Media { id: string; kind: 'image' | 'video'; alt: string; url: string }
export interface PersonalizationField { key: string; label: string; required?: boolean; addOnCents?: number; type: 'text' | 'choice' | 'file'; maxLength?: number; choices?: string[]; fileTypes?: string[]; maxBytes?: number }
export interface Item { sku: string; productSku?: string; name: string; description?: string; unitCents: number; compareAtCents?: number; available: string; active?: boolean; customFields?: CustomField[]; variant?: { label: string; options: Record<string, string>; mediaId?: string }; personalization?: PersonalizationField[] }
export interface ShopProduct { sku: string; handle: string; name: string; description?: string; customFields?: CustomField[]; categories?: string[]; tags?: string[]; attributes?: { name: string; value: string }[]; media?: Media[]; options?: { name: string; values: string[] }[]; personalization?: PersonalizationField[]; skus: string[] }
export interface Catalogue { items: Item[]; products: ShopProduct[]; observedAt?: string; checkoutReady: boolean }
const plain = (product: ShopProduct) => !product.options?.length && !product.personalization?.length
type Extras = Record<string, Pick<BasketLine, 'personalization' | 'addOnCents' | 'detail'>>
export function Shop() {
 const [buy,setBuy]=useState(''),[recovery,setRecovery]=useState<{token:string;unsubscribe:boolean}|{cartId:string}>()
 useEffect(()=>{
  const url=new URL(location.href),fragment=new URLSearchParams(url.hash.slice(1))
  const unsubscribe=fragment.get('unsubscribe-reminders'),token=unsubscribe??fragment.get('restore-basket'),cartId=url.searchParams.get('basket')
  if(token!==null){
   history.replaceState(history.state,'',url.pathname+url.search)
   setRecovery({token,unsubscribe:unsubscribe!==null})
  }else if(cartId)setRecovery({cartId})
  else setBuy(url.searchParams.get('buy')??'')
 },[])
 if(recovery)return <RecoveryLink {...recovery} close={()=>{history.replaceState(history.state,'','/shop');setRecovery(undefined)}}/>
 return buy?<BuyLink id={buy} close={()=>{history.replaceState(null,'','/shop');setBuy('')}}/>:<ShopBrowse/>
}

function ShopBrowse() {
  const [catalogue, setCatalogue] = useState<Catalogue | null>(null)
  const [quantities, setQuantities] = useState<Record<string, string>>({}), [extras, setExtras] = useState<Extras>({}), [stored, setStored] = useState(false)
  const [email, setEmail] = useState(''), [review, setReview] = useState<{reviewToken:string;review:{totalCents:number}}>(), [zip, setZip] = useState('')
  const [cart,setCart]=useState<Cart>(),[reminder,setReminder]=useState<{email:string;policyVersion:string;pending:boolean}|null>(null),[reminderSaved,setReminderSaved]=useState(''),[reminderSignIn,setReminderSignIn]=useState(false)
  const [error, setError] = useState(''), [busy, setBusy] = useState(false), [loading, setLoading] = useState(true)
  const lock = useRef(false)
  const browse = useDiscovery()
  async function load() { setLoading(true); setError(''); try { setCatalogue(await request<Catalogue>('/api/stall/catalogue')); setReview(undefined); void browse.reload() } catch (error) { setError(errorMessage(error)) } finally { setLoading(false) } }
  useEffect(() => {
    void load()
    void request<{reminder:typeof reminder;canSignIn:boolean}>('/api/stall/cart/recovery').then(result=>{setReminder(result.reminder);setReminderSignIn(result.canSignIn)}).catch(()=>{})
  }, [])
  useEffect(() => {
    const lines = readBasket()
    setQuantities(Object.fromEntries(lines.map(line => [line.sku, String(line.quantity)])))
    setExtras(Object.fromEntries(lines.filter(line => line.personalization).map(line => [line.sku, { personalization: line.personalization, addOnCents: line.addOnCents, detail: line.detail }])))
    setStored(true)
  }, [])
  useEffect(() => { if (stored) writeBasket(Object.entries(quantities).filter(([, quantity]) => Number(quantity) > 0).map(([sku, quantity]) => ({ sku, quantity: Number(quantity), ...extras[sku] }))) }, [stored, quantities, extras])
  const items = (catalogue?.items ?? []).filter(item => item.active !== false)
  // The server's browse result decides which products show, in what order; the catalogue holds their stock and options.
  const shown = browse.result ? browse.result.order.flatMap(sku => catalogue?.products.filter(product => product.sku === sku) ?? []) : catalogue?.products ?? []
  const chosen = items.filter(item => Number(quantities[item.sku]) > 0)
  const subtotal = chosen.reduce((sum, item) => sum + (item.unitCents + (extras[item.sku]?.addOnCents ?? 0)) * Number(quantities[item.sku]), 0)
  const options = useShippingQuote(chosen.map(item => ({ sku: item.sku, quantity: Number(quantities[item.sku]), ...(extras[item.sku]?.personalization ? { personalization: extras[item.sku].personalization } : {}) })), zip)
  const service = options.chosen, shipping = chosen.length ? service?.cents ?? 0 : 0
  const lines = chosen.map(item => ({ sku: item.sku, quantity: Number(quantities[item.sku]), ...(extras[item.sku]?.personalization ? { personalization: extras[item.sku].personalization } : {}) }))
  const shippingInput = service ? { service: service.code, ...(zipOf(zip) ? { postalCode: zipOf(zip) } : {}), quote: service.quote } : undefined
  const promotion = usePromotionCode({ lines, customerEmail: email.trim(), shipping: shippingInput, subtotal, shippingCents: shipping })
  useEffect(() => { setReview(undefined) }, [service?.code, service?.quote])
  const tax=useTaxCheckout({lines,customerEmail:email.trim(),shipping:shippingInput,...(promotion.applied&&promotion.code.trim()?{promotionCode:promotion.code.trim()}:{})},zip,value=>{setReview(undefined);setZip(value)})
  const total = tax.quote?.totalCents??(subtotal + shipping - (promotion.applied?.discountCents ?? 0))
  useEffect(()=>{setReview(undefined)},[tax.quote?.quoteId])
  const invalid = items.some(item => quantities[item.sku] && (!Number.isSafeInteger(Number(quantities[item.sku])) || Number(quantities[item.sku]) < 0 || Number(quantities[item.sku]) > Number(item.available)))
  const reminderBasket=JSON.stringify({lines,email:email.trim().toLowerCase()})
  const canRemind=reminder&&(!email.trim()||email.trim().toLowerCase()===reminder.email)
  function changed() { setReview(undefined); setError('') }
  function cartInput(customerEmail:string) {
    return {storefront:true,lines,customerEmail,shipping:shippingInput,
      ...(promotion.applied&&promotion.code.trim()?{promotionCode:promotion.code.trim()}:{}),
      ...(tax.quote?{taxQuoteId:tax.quote.quoteId,taxTotalCents:total}:{})}
  }
  async function saveReminder() {
    if (!canRemind || lock.current) return
    lock.current=true;setBusy(true);setError('')
    try {
      const result=await request<{cart:Cart}>('/api/stall/cart',{
        ...cartInput(reminder.email),...(cart&&!cart.locked?{cartId:cart.id,revision:cart.revision}:{}),reminderPolicyVersion:reminder.policyVersion,
      })
      setCart(result.cart);setReview(undefined);setEmail(reminder.email);setReminder({...reminder,pending:true})
      setReminderSaved(JSON.stringify({lines,email:reminder.email}))
    } catch (error) {setError(errorMessage(error))}
    finally {lock.current=false;setBusy(false)}
  }
  async function cancelReminder() {
    if (!reminder || lock.current) return
    lock.current=true;setBusy(true);setError('')
    try {
      await request('/api/stall/cart/recovery/cancel',{})
      setReminder({...reminder,pending:false});setReminderSaved('')
    } catch (error) {setError(errorMessage(error))}
    finally {lock.current=false;setBusy(false)}
  }
  async function checkout(event: FormEvent) {
    event.preventDefault()
    if (lock.current || !chosen.length || invalid || !service || promotion.blocked || tax.blocked) return
    lock.current = true; setBusy(true); setError('')
    try {
      if (!review) {
        const saved=await request<{cart:Cart}>('/api/stall/cart',{
          ...cartInput(email.trim()),...(cart&&!cart.locked?{cartId:cart.id,revision:cart.revision}:{}),
        })
        setCart(saved.cart)
        setReview(await request<NonNullable<typeof review>>('/api/stall/cart/review',{cartId:saved.cart.id,revision:saved.cart.revision,expectedTotalCents:total}))
        return
      }
      const result = await request<{ url: string }>('/api/stall/cart/checkout', {cartId:cart!.id,revision:cart!.revision,reviewToken:review.reviewToken})
      const url = new URL(result.url, window.location.origin)
      if (!(url.protocol === 'https:' && url.hostname === 'checkout.stripe.com') && !(url.origin === window.location.origin && url.pathname === '/order')) throw new Error('The payment provider did not return a valid hosted Stripe checkout. Contact the shop.')
      window.location.assign(url.href)
    } catch (error) {
      setError(errorMessage(error))
      if(review&&cart) {
        // Retain the review for an idempotent retry after the provider effect
        // started. A pre-payment refusal requires a fresh review.
        const current=await request<{cart:Cart}>('/api/stall/cart?cartId='+encodeURIComponent(cart.id)).catch(()=>null)
        if(current){setCart(current.cart);if(!current.cart.locked)setReview(undefined)}
      }
    } finally { lock.current=false;setBusy(false) }
  }
  return <div className="st-app st-store"><Chrome /><main id="main" className="st-store-main">
    <HydrationUnit><header className="st-store-heading"><p className="st-eyebrow">{browse.result?.collection ? 'Collection' : 'The shop'}</p><h1>{browse.result?.collection?.title ?? 'Choose something good.'}</h1><p>{browse.result?.collection ? browse.result.collection.description : 'Available products, current stock, and a clear total in US dollars.'}</p></header></HydrationUnit>
    <Section title="Products" className="st-store-panel"><div className="st-row"><p>Stock is checked again when you continue to payment.</p><button className="st-secondary" onClick={() => void load()} disabled={loading || busy}>Refresh availability</button></div>
      {catalogue && <div className="st-browse st-stack"><SearchBox value={browse.params.get('q') ?? ''} onSubmit={value => browse.go(next => value ? next.set('q', value) : next.delete('q'))} />
        {browse.problem && <Notice error>{browse.problem}</Notice>}
        {browse.result && <><ResultsBar result={browse.result} params={browse.params} go={browse.go} /><details className="st-filters" open={typeof matchMedia === 'undefined' ? true : !matchMedia('(max-width: 900px)').matches}><summary>Filters</summary><Facets result={browse.result} params={browse.params} go={browse.go} /></details></>}</div>}
      <p role="status" hidden={!loading}>Checking available products with Pier…</p>
      {error && <Notice error>{error}</Notice>}
      {!loading && !catalogue && <Empty><h3>The shop is not ready for orders</h3><p>Live stock and payment connections need to be available before checkout can open. Please try again later.</p></Empty>}
      {catalogue && !catalogue.checkoutReady && <Notice>Payments are not available yet. The shop owner needs to connect Stripe checkout before orders can be accepted.</Notice>}
      {catalogue && browse.result && browse.result.total === 0 && items.length > 0 && <NoResults result={browse.result} go={browse.go} />}
      {catalogue && !items.length && <Empty><h3>No products available yet</h3><p>The owner is preparing the catalog. Check back soon.</p></Empty>}
      {!loading && (!catalogue || !catalogue.checkoutReady || !items.length) && <ProviderLinks />}
      {!!items.length && !(browse.result?.total === 0) && <form className="st-shop-layout" onSubmit={event => void checkout(event)}>
        <div className="st-product-grid">{shown.map(product => {
          const stocked = items.filter(item => product.skus.includes(item.sku)), first = stocked[0]
          if (!first) return null
          const image = product.media?.find(media => media.kind === 'image'), from = Math.min(...stocked.map(item => item.unitCents)), sold = stocked.every(item => Number(item.available) <= 0)
          const simple = plain(product) && stocked.length === 1
          return <div className={`st-product st-stack${image ? ' has-image' : ''}`} key={product.sku}>
            {image && <a className="st-product-image" href={`/shop/${product.handle}`}><img src={image.url} alt={image.alt} loading="lazy" /></a>}
            <div><small>{product.sku}</small><h3><a href={`/shop/${product.handle}`}>{product.name}</a></h3></div><p>{product.description}</p><CustomFields fields={product.customFields} />
            {simple ? <><div className="st-row"><strong>{money(first.unitCents)}</strong>{first.compareAtCents && <s><span className="st-sr-only">Was </span>{money(first.compareAtCents)}</s>}<span>{Number(first.available) > 0 ? `${first.available} available` : 'Sold out'}</span></div><label><span className="st-sr-only">Quantity for {first.name}</span><input type="number" min="0" max={Math.floor(Number(first.available))} step="1" inputMode="numeric" value={quantities[first.sku] ?? ''} placeholder="0" disabled={busy || Number(first.available) <= 0} onChange={event => { changed(); setQuantities(current => ({ ...current, [first.sku]: event.target.value })) }} /></label></>
              : <><div className="st-row"><strong>{stocked.length > 1 && Math.max(...stocked.map(item => item.unitCents)) !== from ? `From ${money(from)}` : money(from)}</strong><span>{sold ? 'Sold out' : `${stocked.length} option${stocked.length === 1 ? '' : 's'} available`}</span></div><a className="st-button st-choose" href={`/shop/${product.handle}`}>Choose options<span className="st-sr-only"> for {product.name}</span></a></>}
          </div>
        })}</div>
        {browse.result && <Pager result={browse.result} goPage={browse.goPage} />}
        {invalid && <Notice error>Choose whole quantities within the available stock.</Notice>}
        <div className="st-checkout st-stack"><h3>{review ? 'Review your order' : 'Your order'}</h3><label>Email for your order<input required type="email" autoComplete="email" maxLength={254} value={email} disabled={busy} onChange={event => { changed(); setEmail(event.target.value) }} /></label>
          {chosen.length ? <ul className="st-lines">{chosen.map(item => <li key={item.sku}><span>{item.name} × {quantities[item.sku]}{extras[item.sku]?.detail?.map(line => <small key={line} className="st-line-detail">{line}</small>)}{extras[item.sku] && <button type="button" className="st-link" disabled={busy} onClick={() => { changed(); setQuantities(current => ({ ...current, [item.sku]: '0' })); setExtras(current => { const { [item.sku]: _gone, ...rest } = current; return rest }) }}>Remove<span className="st-sr-only"> {item.name}</span></button>}</span><strong>{money((item.unitCents + (extras[item.sku]?.addOnCents ?? 0)) * Number(quantities[item.sku]))}</strong></li>)}</ul> : <p>Choose a quantity above to start your order.</p>}
          <div className="st-row"><span>Product subtotal</span><strong>{money(subtotal)}</strong></div><ShippingChoice state={options} zip={zip} setZip={value => { changed(); setZip(value) }} busy={busy} /><div className="st-row"><span>{service?.name ?? 'Shipping'}</span><strong>{service ? money(shipping) : 'Choose an option'}</strong></div>
          <PromotionCode state={promotion} busy={busy} changed={changed} />
          <TaxCheckout state={tax} disabled={busy||!service||!chosen.length||promotion.blocked} />
          <div className="st-total"><span>Total · USD</span><strong>{money(total)}</strong></div><p className="st-small">This total includes the products and the shipping option you chose. Payment opens on Stripe’s secure hosted checkout. Your order is confirmed after payment is verified.</p>
          {reminderSignIn&&!!chosen.length&&!review&&<p className="st-small"><a href="/signin?returnTo=%2Fshop">Sign in to request a basket reminder</a></p>}
          {canRemind && !!chosen.length && !review && <div className="st-stack">
            <p className="st-small">You can ask for one email if you leave this basket. It will link back to your items for a fresh checkout review.</p>
            <button type="button" className="st-secondary" disabled={busy||invalid||reminderBasket===reminderSaved} onClick={()=>void saveReminder()}>Email me if I leave this basket</button>
            {reminderBasket===reminderSaved&&<p role="status">Reminder requested for this basket.</p>}
          </div>}
          {reminder?.pending&&!review&&<button type="button" className="st-secondary" disabled={busy} onClick={()=>void cancelReminder()}>Cancel pending basket reminder</button>}
          {review && <Notice>Check these quantities, your email and the exact total before continuing.</Notice>}
          <div className="st-actions"><button disabled={busy || loading || options.loading || promotion.blocked || tax.blocked || !service || !catalogue?.checkoutReady || !chosen.length || invalid}>{busy ? 'Opening Stripe…' : review ? `Pay ${money(review.review.totalCents)} with Stripe` : 'Review order'}</button>{review && <button type="button" className="st-secondary" disabled={busy} onClick={() => setReview(undefined)}>Edit order</button>}</div>
        </div>
      </form>}
    </Section>
  <FooterMenu /></main></div>
}
