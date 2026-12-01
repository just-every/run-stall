import { BuyLink } from './buy-link'
import type { CustomField } from '../product-details'
import { CustomFields } from './product-details'
import { useEffect, useState } from 'react'
import { HydrationUnit } from '../../base/hydration/unit'
import { request, errorMessage, money } from './api'
import { Chrome, Empty, Notice, ProviderLinks, Section } from './primitives'
import { useDiscovery } from './discovery'
import { Facets, NoResults, Pager, ResultsBar, SearchBox } from './discovery-views'
import { FooterMenu } from './menus'
import { useBasket } from './basket'
import { StorefrontBasket } from './storefront-checkout'
export interface Media { id: string; kind: 'image' | 'video'; alt: string; url: string }
export interface PersonalizationField { key: string; label: string; required?: boolean; addOnCents?: number; type: 'text' | 'choice' | 'file'; maxLength?: number; choices?: string[]; fileTypes?: string[]; maxBytes?: number }
export interface Item { sku: string; productSku?: string; name: string; description?: string; unitCents: number; compareAtCents?: number; available: string; active?: boolean; customFields?: CustomField[]; variant?: { label: string; options: Record<string, string>; mediaId?: string }; personalization?: PersonalizationField[] }
export interface ShopProduct { sku: string; handle: string; name: string; description?: string; customFields?: CustomField[]; categories?: string[]; tags?: string[]; attributes?: { name: string; value: string }[]; media?: Media[]; options?: { name: string; values: string[] }[]; personalization?: PersonalizationField[]; skus: string[] }
export interface Catalogue { items: Item[]; products: ShopProduct[]; observedAt?: string; checkoutReady: boolean }
const plain = (product: ShopProduct) => !product.options?.length && !product.personalization?.length
export function Shop() {
 const [buy,setBuy]=useState('')
 useEffect(()=>setBuy(new URL(location.href).searchParams.get('buy')??''),[])
 return buy?<BuyLink id={buy} close={()=>{history.replaceState(null,'','/shop');setBuy('')}}/>:<ShopBrowse/>
}
function ShopBrowse() {
  const [catalogue, setCatalogue] = useState<Catalogue | null>(null)
  const [error, setError] = useState(''), [loading, setLoading] = useState(true)
  const [quantities, setQuantities] = useState<Record<string, string>>({})
  const [added, setAdded] = useState('')
  const basket = useBasket()
  const browse = useDiscovery()
  async function load() {
    setLoading(true); setError('')
    try { setCatalogue(await request<Catalogue>('/api/stall/catalogue')); void browse.reload() }
    catch (error) { setError(errorMessage(error)) }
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
  return <div className="st-app st-store"><Chrome /><main id="main" className="st-store-main">
    <HydrationUnit><header className="st-store-heading"><p className="st-eyebrow">{browse.result?.collection ? 'Collection' : 'The shop'}</p><h1>{browse.result?.collection?.title ?? 'Choose something good.'}</h1><p>{browse.result?.collection ? browse.result.collection.description : 'Available products, current stock, and a clear total in US dollars.'}</p></header></HydrationUnit>
    <Section title="Products" className="st-store-panel"><div className="st-row"><p>Stock is checked again when you continue to payment.</p><button className="st-secondary" onClick={() => void load()} disabled={loading || basket.busy}>Refresh availability</button></div>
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
      <div className="st-shop-layout">
        <div className="st-stack">
        {added && <p role="status">{added} <a href="#basket">View basket</a></p>}
        {!!items.length && browse.result?.total !== 0 && <div className="st-product-grid">{shown.map(product => {
          const stocked = items.filter(item => product.skus.includes(item.sku)), first = stocked[0]
          if (!first) return null
          const image = product.media?.find(media => media.kind === 'image'), from = Math.min(...stocked.map(item => item.unitCents)), sold = stocked.every(item => Number(item.available) <= 0)
          const simple = plain(product) && stocked.length === 1
          const inBasket = basket.state?.cart?.value.lines.find(line => line.sku === first.sku)?.quantity ?? 0
          const remaining = Math.min(1000, Math.floor(Number(first.available))) - inBasket
          const count = Number(quantities[first.sku] ?? '1')
          const canAdd = !!basket.state && !basket.busy && !basket.state.cart?.locked && Number.isSafeInteger(count) && count >= 1 && count <= remaining
          return <div className={`st-product st-stack${image ? ' has-image' : ''}`} key={product.sku}>
            {image && <a className="st-product-image" href={`/shop/${product.handle}`}><img src={image.url} alt={image.alt} loading="lazy" /></a>}
            <div><small>{product.sku}</small><h3><a href={`/shop/${product.handle}`}>{product.name}</a></h3></div><p>{product.description}</p><CustomFields fields={product.customFields} />
            {simple ? <><div className="st-row"><strong>{money(first.unitCents)}</strong>{first.compareAtCents && <s><span className="st-sr-only">Was </span>{money(first.compareAtCents)}</s>}<span>{Number(first.available) > 0 ? `${first.available} available` : 'Sold out'}</span></div>
              <form className="st-stack" onSubmit={event => { event.preventDefault(); if (canAdd) void add(first, count) }}>
                <label>Quantity<span className="st-sr-only"> for {first.name}</span><input type="number" min="1" max={remaining} step="1" inputMode="numeric" value={quantities[first.sku] ?? '1'} disabled={remaining < 1} onChange={event => setQuantities(current => ({ ...current, [first.sku]: event.target.value }))} /></label>
                <button disabled={!canAdd}>Add to basket<span className="st-sr-only">: {first.name}</span></button>
              </form></>
              : <><div className="st-row"><strong>{stocked.length > 1 && Math.max(...stocked.map(item => item.unitCents)) !== from ? `From ${money(from)}` : money(from)}</strong><span>{sold ? 'Sold out' : `${stocked.length} option${stocked.length === 1 ? '' : 's'} available`}</span></div><a className="st-button st-choose" href={`/shop/${product.handle}`}>Choose options<span className="st-sr-only"> for {product.name}</span></a></>}
          </div>
        })}</div>}
        {browse.result && <Pager result={browse.result} goPage={browse.goPage} />}
        </div>
        <StorefrontBasket basket={basket} items={items} checkoutReady={!!catalogue?.checkoutReady} />
      </div>
    </Section>
  <FooterMenu /></main></div>
}
