import { currencyCode } from '../market'
import { useEffect, useState } from 'react'
import { HydrationUnit } from '../../base/hydration/unit'
import type { GoogleShoppingFeed } from '../proposals/model'
import { errorMessage, request } from './api'
import { Notice, Section } from './primitives'
import { When } from './presentation'

const path = '/api/stall/merchandising/google-shopping'

export function GoogleShopping({ close }: { close: () => void }) {
 const [feed, setFeed] = useState<GoogleShoppingFeed | null>(null), [version, setVersion] = useState(0)
 const [loading, setLoading] = useState(true), [downloading, setDownloading] = useState(false), [error, setError] = useState('')

 useEffect(() => {
  let current = true
  void request<GoogleShoppingFeed>(path).then(value => { if (current) setFeed(value) })
   .catch(failure => { if (current) { setFeed(null); setError(errorMessage(failure)) } })
   .finally(() => { if (current) setLoading(false) })
  return () => { current = false }
 }, [version])

 async function download() {
  setDownloading(true); setError('')
  try {
   const response = await fetch(`${path}.xml`, { credentials: 'same-origin', cache: 'no-store' })
   if (!response.ok) {
    const body = await response.json().catch(() => null) as { error?: { message?: string } } | null
    throw new Error(body?.error?.message ?? 'The download could not finish. Try again.')
   }
   const url = URL.createObjectURL(await response.blob()), link = document.createElement('a')
   link.href = url; link.download = 'google-shopping.xml'
   document.body.appendChild(link); link.click(); link.remove()
   setTimeout(() => URL.revokeObjectURL(url), 1000)
  } catch (failure) { setError(errorMessage(failure)) }
  finally { setDownloading(false) }
 }

 return <HydrationUnit><Section title="Google Shopping feed">
  <p>Approve Google Shopping mappings under each product’s Merchandising proposals. Download the feed for manual upload to Google Merchant Center. Shoppers finish purchases on your storefront. Set shipping and tax in Merchant Center.</p>
  <p>Each download checks the current published products, {currencyCode} prices and Pier stock again.</p>
  <div className="st-actions">
   <button className="st-secondary" onClick={close}>Back to products</button>
   <button className="st-secondary" disabled={loading || downloading} onClick={() => { setLoading(true); setError(''); setVersion(value => value + 1) }}>Refresh feed review</button>
   <button disabled={!feed || loading || downloading || feed.stockUnavailable} onClick={() => void download()}>{downloading ? 'Downloading…' : 'Download Google Shopping XML'}</button>
  </div>
  {loading && <p role="status">Checking the feed…</p>}
  {error && <Notice error>{error}</Notice>}
  {feed?.stockUnavailable && <Notice error>Current Pier stock could not be verified. Check the Pier connection and refresh the review.</Notice>}
  {feed && <div className="st-stack" style={{ overflowWrap: 'anywhere' }}>
   <p role="status">{feed.included.length} included · {feed.excluded.length} excluded{feed.observedAt && <> · Stock checked <When at={feed.observedAt} /></>}</p>
   {!!feed.included.length && <details open><summary>Included variants</summary><ul>{feed.included.map(item => <li key={item.id}><a href={item.link}>{item.title}</a> · {item.id} · {item.price} · {item.availability === 'in_stock' ? 'In stock' : 'Out of stock'}</li>)}</ul></details>}
   {!!feed.excluded.length && <details open><summary>Excluded variants</summary><ul>{feed.excluded.map(({ productSku, sku, reasons }) => <li key={JSON.stringify([productSku, sku])}><a href={`#products/${encodeURIComponent(productSku)}`} onClick={close}>{sku}</a> · {reasons.join(' ')}</li>)}</ul></details>}
  </div>}
 </Section></HydrationUnit>
}
