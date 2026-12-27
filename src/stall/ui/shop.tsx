import { productPath } from '../shop-paths'
import { heldMessage, stockLabel, type Held } from '../held-stock'
import { ReorderCart } from './reorder-cart'
import type { Cart } from './customer-types'
import { RecoveryLink } from './recovery-link'
import { useLoaderData } from '@tanstack/react-router'
import { previewHref, type StorefrontTheme } from '../theme'
import { ThemedStorefront } from './storefront-theme'
import { BuyLink } from './buy-link'
import type { CustomField } from '../product-details'
import { CustomFields, Description } from './product-details'
import { useEffect, useState } from 'react'
import { HydrationUnit } from '../../base/hydration/unit'
import { request, errorMessage, money } from './api'
import { Empty, Notice, Section } from './primitives'
import { useDiscovery } from './discovery'
import { Facets, NoResults, Pager, ResultsBar, SearchBox } from './discovery-views'
import { FooterMenu } from './menus'
import { useBasket } from './basket'
import { StorefrontBasket } from './storefront-checkout'
export interface Media { id: string; kind: 'image' | 'video'; alt: string; url: string }
export interface PersonalizationField { key: string; label: string; required?: boolean; addOnCents?: number; type: 'text' | 'choice' | 'file'; maxLength?: number; choices?: string[]; fileTypes?: string[]; maxBytes?: number }
export interface Item { sku: string; productSku?: string; name: string; description?: string; unitCents: number; compareAtCents?: number; available?: string; held?: Held; quantityLimit?: number; active?: boolean; digital?: boolean; customFields?: CustomField[]; variant?: { label: string; options: Record<string, string>; mediaId?: string }; personalization?: PersonalizationField[] }
export interface ShopProduct { sku: string; handle: string; name: string; description?: string; customFields?: CustomField[]; categories?: string[]; tags?: string[]; attributes?: { name: string; value: string }[]; media?: Media[]; options?: { name: string; values: string[] }[]; personalization?: PersonalizationField[]; skus: string[] }
export interface Catalogue { items: Item[]; products: ShopProduct[]; observedAt?: string; checkoutReady: boolean; bankTransferAvailable?: boolean }
const plain = (product: ShopProduct) => !product.options?.length && !product.personalization?.length
export function Shop() {
 const published = useLoaderData({ from: '/shop' })
 const [buy, setBuy] = useState('')
 const [creditId, setCreditId] = useState('')
 const [recovery, setRecovery] = useState<{ token: string; unsubscribe: boolean } | { cartId: string }>()
 useEffect(() => {
   const url = new URL(location.href)
   if (url.searchParams.has('themePreview')) return
   const fragment = new URLSearchParams(url.hash.slice(1))
   const unsubscribe = fragment.get('unsubscribe-reminders'), token = unsubscribe ?? fragment.get('restore-basket')
   const cartId = url.searchParams.get('basket')
   if (token !== null) {
     history.replaceState(history.state, '', url.pathname + url.search)
     setRecovery({ token, unsubscribe: unsubscribe !== null })
   } else if (cartId) {
     setRecovery({ cartId })
   } else {
     setCreditId(url.searchParams.get('creditCart') ?? '')
     setBuy(url.searchParams.get('buy') ?? '')
   }
 }, [])
 if (recovery) return <RecoveryLink {...recovery} close={() => { history.replaceState(history.state, '', '/shop'); setRecovery(undefined) }} />
 if (creditId) return <ThemedStorefront published={published}>{() => <CreditCheckout id={creditId} close={() => {
   history.replaceState(history.state, '', '/shop')
   setCreditId('')
 }} />}</ThemedStorefront>
 return buy?<BuyLink id={buy} close={()=>{history.replaceState(null,'','/shop');setBuy('')}}/>:<ThemedStorefront published={published}>{(theme, preview) => <ShopBrowse theme={theme} preview={preview} />}</ThemedStorefront>
}
function CreditCheckout({ id, close }: { id: string; close: () => void }) {
  const [cart, setCart] = useState<Cart>()
  const [problem, setProblem] = useState('')
  async function recover() {
    setProblem('')
    try {
      const { cart } = await request<{ cart: Cart }>('/api/stall/cart?cartId=' + encodeURIComponent(id))
      if (cart.value.paymentMethod !== 'store_credit') throw Error('Store credit checkout could not be found.')
      if (cart.locked && cart.orderId) {
        location.replace('/order?checkout=success&orderId=' + encodeURIComponent(cart.orderId))
        return
      }
      if (cart.locked) throw Error('This cart can no longer be paid. Return to the shop to start a new order.')
      setCart(cart)
    } catch (error) { setProblem(errorMessage(error)) }
  }
  useEffect(() => { void recover() }, [id])
  return cart ? <ReorderCart initial={cart} close={close} /> : <Section title="Store credit checkout">
    {problem ? <>
      <Notice error>{problem}</Notice>
      <button type="button" onClick={() => void recover()}>Retry</button>
      <button type="button" className="st-secondary" onClick={close}>Back to the shop</button>
    </> : <p role="status">Loading your store credit checkout…</p>}
  </Section>
}

function ShopBrowse({ theme, preview }: { theme: StorefrontTheme; preview?: string }) {
  const [catalogue, setCatalogue] = useState<Catalogue | null>(null)
  const [failed, setFailed] = useState(false), [loading, setLoading] = useState(true)
  const [quantities, setQuantities] = useState<Record<string, string>>({})
  const [added, setAdded] = useState('')
  const basket = useBasket(!preview)
  const browse = useDiscovery(preview)
  async function load() {
    setLoading(true); setFailed(false)
    try { setCatalogue(await request<Catalogue>('/api/stall/catalogue')); void browse.reload() }
    catch { setFailed(true) }
    finally { setLoading(false) }
  }
  useEffect(() => { void load() }, [])
  const items = (catalogue?.items ?? []).filter(item => item.active !== false)
  // The server's browse result decides which products show, in what order.
  const shown = browse.result ? browse.result.order.flatMap(sku => catalogue?.products.filter(product => product.sku === sku) ?? []) : catalogue?.products ?? []

  async function add(item: Item, count: number) {
    const quantity = (basket.state?.cart?.value.lines.find(line => line.sku === item.sku)?.quantity ?? 0) + count
    setAdded('')
    if (await basket.setLine({ sku: item.sku, quantity })) setAdded(`${item.name} added to your basket.`)
  }
  const collection = browse.result?.collection
  const hero = !collection && (theme.starter === 'studio' || theme.heroColor !== '#ffffff' || !!theme.heroImageUrl)
  const heroImage = !collection && theme.heroImageUrl
  return <>
    <HydrationUnit><header className={`st-store-heading${hero ? ' st-theme-hero' : ''}${heroImage ? ' st-theme-hero-image' : ''}`}>
      <div className="st-store-heading-copy">
        <p className="st-eyebrow">{collection ? 'Collection' : 'The shop'}</p>
        <h1>{collection?.title ?? theme.heroTitle}</h1>
        {(collection ? collection.description : theme.heroText) && <p>{collection ? collection.description : theme.heroText}</p>}
      </div>
      {heroImage && <img src={heroImage} alt="" referrerPolicy="no-referrer" />}
    </header></HydrationUnit>
    <Section title="Products" className="st-store-panel"><div className="st-row"><p>Stock is checked again when you continue to payment.</p><button className="st-secondary" onClick={() => void load()} disabled={loading || basket.busy}>Refresh availability</button></div>
      {catalogue && <div className="st-browse st-stack"><SearchBox preview={preview} value={browse.params.get('q') ?? ''} onSubmit={value => browse.go(next => value ? next.set('q', value) : next.delete('q'))} />
        {browse.problem && <Notice error>{browse.problem}</Notice>}
        {browse.result && <><ResultsBar result={browse.result} params={browse.params} go={browse.go} /><details className="st-filters" open={typeof matchMedia === 'undefined' ? true : !matchMedia('(max-width: 900px)').matches}><summary>Filters</summary><Facets result={browse.result} params={browse.params} go={browse.go} /></details></>}</div>}
      <p role="status" hidden={!loading}>Checking product availability…</p>
      {/* The API's reason names the owner's providers, so a visitor never sees it here. */}
      {failed && catalogue && <Notice error>Availability could not be refreshed. Please try again.</Notice>}
      {!loading && !catalogue && <Empty><h3>The shop does not take orders yet</h3><p>Please try again later.</p></Empty>}
      {!!items.length && !catalogue?.checkoutReady && !catalogue?.bankTransferAvailable && <Notice>The shop does not take orders yet.</Notice>}
      {catalogue && browse.result && browse.result.total === 0 && items.length > 0 && <NoResults preview={preview} result={browse.result} go={browse.go} />}
      {catalogue && !items.length && <Empty><h3>No products available yet</h3><p>The owner is preparing the catalog. Check back soon.</p></Empty>}
      <div className="st-shop-layout">
        <div className="st-stack">
        {added && <p role="status">{added} <a href="#basket">View basket</a></p>}
        {!!items.length && browse.result?.total !== 0 && <div className="st-product-grid">{shown.map(product => {
          const stocked = items.filter(item => product.skus.includes(item.sku)), first = stocked[0]
          if (!first) return null
          const image = product.media?.find(media => media.kind === 'image'), from = Math.min(...stocked.map(item => item.unitCents)), sold = stocked.every(item => !item.digital && Number(item.available) <= 0)
          const simple = plain(product) && stocked.length === 1
          const inBasket = basket.state?.cart?.value.lines.find(line => line.sku === first.sku)?.quantity ?? 0
          const remaining = Math.min(1000, first.quantityLimit ?? Math.floor(Number(first.available))) - inBasket
          const count = Number(quantities[first.sku] ?? '1')
          const canAdd = !preview && !!basket.state && !basket.busy && !basket.state.cart?.locked && Number.isSafeInteger(count) && count >= 1 && count <= remaining
          return <div className={`st-product st-stack${image ? ' has-image' : ''}`} key={product.sku}>
            {image && <a className="st-product-image" href={previewHref(productPath(product.handle), preview)}><img src={image.url} alt={image.alt} loading="lazy" /></a>}
            <div><small>{product.sku}</small><h3><a href={previewHref(productPath(product.handle), preview)}>{product.name}</a></h3></div><Description text={product.description} /><CustomFields fields={product.customFields} />
            {simple ? <><div className="st-row"><strong>{money(first.unitCents)}</strong>{first.compareAtCents && <s><span className="st-sr-only">Was </span>{money(first.compareAtCents)}</s>}<span>{first.digital ? 'Digital download' : stockLabel(first)}</span></div>
              {first.held && Number(first.available) <= 0 && <p className="st-small">{heldMessage(first.held)}</p>}
              <form className="st-stack" onSubmit={event => { event.preventDefault(); if (canAdd) void add(first, count) }}>
                <label>Quantity<span className="st-sr-only"> for {first.name}</span><input type="number" min="1" max={remaining} step="1" inputMode="numeric" value={quantities[first.sku] ?? '1'} disabled={!!preview || remaining < 1} onChange={event => setQuantities(current => ({ ...current, [first.sku]: event.target.value }))} /></label>
                <button aria-label={`Add to basket: ${first.name}`} disabled={!canAdd}>Add to basket</button>
              </form></>
              : <><div className="st-row"><strong>{stocked.length > 1 && Math.max(...stocked.map(item => item.unitCents)) !== from ? `From ${money(from)}` : money(from)}</strong><span>{sold ? stocked.some(item => item.held) ? 'On hold' : 'Sold out' : `${stocked.length} option${stocked.length === 1 ? '' : 's'} available`}</span></div><a className="st-button st-choose" href={previewHref(productPath(product.handle), preview)}>Choose options<span className="st-sr-only"> for {product.name}</span></a></>}
          </div>
        })}</div>}
        {browse.result && <Pager result={browse.result} goPage={browse.goPage} />}
        </div>
        {!preview && <StorefrontBasket basket={basket} items={items} checkoutReady={!!catalogue?.checkoutReady} bankTransferAvailable={catalogue?.bankTransferAvailable} />}
      </div>
    </Section>
  <FooterMenu preview={preview} /></>
}
