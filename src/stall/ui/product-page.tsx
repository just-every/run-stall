import { previewHref } from '../theme'
import { heldMessage, stockLabel } from '../held-stock'
import { ThemedStorefront } from './storefront-theme'
import { recordAnalytics } from './analytics-events'
// One product's own page: gallery, option choice, personalization, and add to basket.
import { useEffect, useState } from 'react'
import { ProductReviews } from './product-reviews'
import { useLocation } from '@tanstack/react-router'
import type { productPageData } from '../product-seo'
import { HydrationUnit } from '../../base/hydration/unit'
import { request, errorMessage, money } from './api'
import { useBasket } from './basket'
import { Empty, Notice, Section } from './primitives'
import { FooterMenu } from './menus'
import { CustomFields, Description } from './product-details'
import { Personalization, type Answers } from './personalization-form'
import type { Catalogue, Item } from './shop'
import { Tooltip } from './tooltip'
import { ProductDelivery } from './shipping-options'

const same = (a: Record<string, string>, b: Record<string, string>) => Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([key, value]) => b[key] === value)
export function ProductPage({ handle, data }: { handle: string; data: Awaited<ReturnType<typeof productPageData>> }) {
  return <ThemedStorefront published={data.theme}>{(_, preview) => <ProductDetailsPage handle={handle} reviews={data.reviews} preview={preview} />}</ThemedStorefront>
}
function ProductDetailsPage({ handle, reviews, preview }: { handle: string; reviews: Awaited<ReturnType<typeof productPageData>>['reviews']; preview?: string }) {
  const shop = previewHref('/shop', preview)
  const basket = useBasket(!preview)
  const variant = useLocation({ select: location => new URLSearchParams(location.searchStr).get('variant') })
  const [catalogue, setCatalogue] = useState<Catalogue | null>(null), [loading, setLoading] = useState(true), [error, setError] = useState('')
  const [pickedOptions, setPicked] = useState<Record<string, string> | null>(null), [shown, setShown] = useState(0), [answers, setAnswers] = useState<Answers>({}), [quantity, setQuantity] = useState('1')
  const [busy, setBusy] = useState(false), [added, setAdded] = useState('')
  useEffect(() => { request<Catalogue>('/api/stall/catalogue').then(setCatalogue, () => setError('The shop does not take orders yet. Please try again later.')).finally(() => setLoading(false)) }, [])
  const product = catalogue?.products.find(entry => entry.handle === handle)
  const stocked = product ? catalogue!.items.filter(item => product.skus.includes(item.sku)) : []
  const options = product?.options ?? []
  const linkedOptions = stocked.find(item => item.sku === variant)?.variant?.options
  const picked = pickedOptions ?? linkedOptions ?? {}
  const item: Item | undefined = options.length ? stocked.find(entry => entry.variant && same(entry.variant.options, picked)) : stocked[0]
  useEffect(() => { const media = item?.variant?.mediaId && product?.media?.findIndex(entry => entry.id === item.variant!.mediaId); if (typeof media === 'number' && media >= 0) setShown(media) }, [item?.sku])
  useEffect(()=>{if(preview||!item?.sku)return;const record=()=>void recordAnalytics('product_view',item.sku);record();addEventListener('stall-analytics-consented',record);return ()=>removeEventListener('stall-analytics-consented',record)},[item?.sku,preview])
  const fields = product?.personalization ?? [], addOn = fields.reduce((sum, field) => sum + (answers[field.key]?.value ? field.addOnCents ?? 0 : 0), 0)
  const previous = basket.state?.cart?.value.lines.find(line => line.sku === item?.sku)
  const unit = item ? item.unitCents + addOn : 0, count = Number(quantity)
  const remaining = Math.min(1000, item?.quantityLimit ?? Math.floor(Number(item?.available ?? 0))) - (previous?.quantity ?? 0)
  const tooLong = fields.some(field => field.type === 'text' && [...(answers[field.key]?.value ?? '')].length > field.maxLength!)
  const ready = !tooLong && !!item && Number.isSafeInteger(count) && count >= 1 && count <= remaining
  const personalization = Object.fromEntries(fields.flatMap(field => answers[field.key]?.value ? [[field.key, answers[field.key].value]] : []))
  const canEstimate = ready && count <= 1000 && fields.every(field => !field.required || personalization[field.key]?.trim())
  async function add() {
    if (preview || !item || busy) return
    setBusy(true); setError(''); setAdded('')
    try {
      if (previous && !same(previous.personalization ?? {}, personalization)) {
        setError('This item is already in your basket with different personalization. Remove it before adding a new version.')
        return
      }
      const quantity = (previous?.quantity ?? 0) + count
      const line = await request<{ name: string; addOnCents: number; personalization: { label: string; value: string; addOnCents: number }[] }>('/api/stall/catalogue/validate', { sku: item.sku, quantity, ...(fields.length ? { personalization } : {}) })
      const saved = await basket.setLine({ sku: item.sku, quantity, ...(line.personalization.length ? { personalization } : {}) })
      if (saved) setAdded(`${line.name} is in your basket${line.addOnCents ? ` with ${money(line.addOnCents)} of personalization per item` : ''}.`)
    } catch (failure) { setError(errorMessage(failure)) } finally { setBusy(false) }
  }
  const media = product?.media ?? [], current = media[shown]
  return <>
    {loading && <p role="status">Loading this product…</p>}
    {!loading && !product && <Empty><h3>This product is not available</h3><p>It may have been unpublished or moved. <a href={shop}>Browse the shop</a>.</p></Empty>}
    {product && <HydrationUnit><section className="st-pdp"><div className="st-gallery">
      {current ? current.kind === 'video' ? <video key={current.id} controls src={current.url} aria-label={current.alt} /> : <img key={current.id} src={current.url} alt={current.alt} /> : <div className="st-gallery-empty" aria-hidden="true" />}
      {media.length > 1 && <div className="st-thumbs" role="group" aria-label="Product images and videos">{media.map((entry, index) => <Tooltip key={entry.id} label={`Show ${entry.kind} ${index + 1}`}><button type="button" className="st-thumb" aria-pressed={index === shown} aria-label={`Show ${entry.kind} ${index + 1}: ${entry.alt}`} onClick={() => setShown(index)}>{entry.kind === 'image' ? <img src={entry.url} alt="" /> : <span aria-hidden="true">▶</span>}</button></Tooltip>)}</div>}
    </div>
    <div className="st-stack st-pdp-info"><p className="st-eyebrow">{product.categories?.join(' · ')}</p><h1>{product.name}</h1>
      <p className="st-pdp-price" aria-live="polite">{item ? <><strong>{money(unit)}</strong>{item.compareAtCents && <s><span className="st-sr-only">Was </span>{money(item.compareAtCents)}</s>}</> : options.length ? <span>Choose {options.map(option => option.name.toLowerCase()).join(' and ')} to see the price.</span> : null}</p>
      <Description text={product.description} />
      {options.map(option => <fieldset className="st-options" key={option.name}><legend>{option.name}</legend><div className="st-option-values">{option.values.map(value => {
        const offered = stocked.some(entry => entry.variant?.options[option.name] === value && Object.entries(picked).every(([name, chosen]) => name === option.name || entry.variant!.options[name] === chosen))
        return <button type="button" key={value} className="st-option" aria-pressed={picked[option.name] === value} disabled={!offered} onClick={() => { setPicked(current => ({ ...(current ?? linkedOptions), [option.name]: value })); setAdded('') }}>{value}{!offered && <span className="st-sr-only"> unavailable</span>}</button>
      })}</div></fieldset>)}
      {linkedOptions && stocked.length > 1 && Object.keys(picked).length > 0 && <button type="button" className="st-secondary" onClick={() => { setPicked({}); setAdded('') }}>Clear variant selection</button>}
      {options.length > 0 && Object.keys(picked).length === options.length && !item && <Notice error>This combination is not available. Choose another.</Notice>}
      {item && <p className="st-small">{item.digital ? 'Digital download after payment' : stockLabel(item)}{item.variant ? ` · ${item.sku}` : ''}</p>}
      {item?.held && Number(item.available) <= 0 && <p className="st-small">{heldMessage(item.held)}</p>}
      <CustomFields fields={product.customFields} />
      {product.attributes?.length ? <dl className="st-attributes">{product.attributes.map(attribute => <div key={attribute.name}><dt>{attribute.name}</dt><dd>{attribute.value}</dd></div>)}</dl> : null}
      {fields.length > 0 && <Personalization fields={fields} sku={item?.sku ?? product.skus[0]} answers={answers} setAnswers={next => { setAnswers(next); setAdded(''); setError('') }} disabled={!!preview || busy} />}
      <label>Quantity<input type="number" min="1" max={Math.max(1, remaining)} step="1" inputMode="numeric" disabled={!!preview} value={quantity} onChange={event => { setQuantity(event.target.value); setAdded('') }} /></label>
      {!preview && <ProductDelivery lines={item && canEstimate ? [{ sku: item.sku, quantity: count, ...(fields.length ? { personalization } : {}) }] : []} />}
      {previous && <p className="st-small">{previous.quantity} already in your basket. <a href="/shop#basket">Edit your basket</a>.</p>}
      {(error || basket.problem) && <Notice error>{error || basket.problem}</Notice>}
      {basket.state?.cart?.locked && <Notice>Checkout has already started. <a href="/shop#basket">Open your basket</a>.</Notice>}
      {added && <Notice>{added} <a href="/shop#basket">Review your basket and check out</a>.</Notice>}
      <div className="st-actions"><button type="button" disabled={!!preview || busy || basket.busy || !ready || !basket.state || basket.state.cart?.locked} onClick={() => void add()}>{busy ? 'Checking…' : item ? `Add to basket · ${money(unit * (count || 1))}` : 'Add to basket'}</button><a className="st-secondary st-button" href={shop}>Back to the shop</a></div>
    </div></section></HydrationUnit>}
    {!product && error && !loading && <Notice error>{error}</Notice>}
    <ProductReviews reviews={reviews} />
    <HydrationUnit><Section title="Need something else?" className="st-store-panel"><p><a href={shop}>All products</a></p></Section></HydrationUnit>
  <FooterMenu preview={preview} /></>
}
