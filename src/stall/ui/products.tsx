// Products in the pick's workspace: a dense table of products and the selected
// product's panel, where a revision is prepared and a person publishes it. A
// revision the shop agent prepared carries the Agent note, as orders do.
import { useContext, useEffect, useRef, useState, type FormEvent } from 'react'
import { HydrationUnit } from '../../base/hydration/unit'
import type { Product, ProductValue, Run, ShippingState, State } from './types'
import { ProductShipping } from './shipping-assign'
import { money } from './api'
import { Badge, Empty, Notice } from './primitives'
import { ProductDetailsEditor, ProductDetailsView, useProductDetails } from './product-details'
import { ListingEditor, ListingView, useListing } from './listing-editor'
import { listingState } from '../listing'
import { shortId, useBusinessTime, usePerson, When } from './presentation'
import { Icon } from './icons'
import { BulkProducts } from './bulk-products'
import { MerchProposals } from './merch-proposals'
import { Authority } from './authority'
import { relatedProductLimit } from '../product-details'

const blank: ProductValue = { sku: '', name: '', description: '', unitCents: 0, active: true }
const statusOf = (product: Product) => { const state = listingState(product.value); return state === 'archived' ? 'Archived' : state === 'scheduled' ? 'Scheduled' : !product.value.approval ? 'Staged' : state === 'published' ? 'Published' : 'Inactive' }
const productTabs = [['all', 'All'], ['Published', 'Published'], ['Scheduled', 'Scheduled'], ['Staged', 'Staged'], ['Inactive', 'Inactive'], ['Archived', 'Archived'], ['draft', 'Awaiting approval']] as const

const relatedName = (products: Product[], sku: string) => products.find(product => product.id === sku)?.value.name ?? sku
function RelatedProductsView({ skus, products }: { skus?: string[]; products: Product[] }) {
  return skus?.length ? <ul>{skus.map(sku => <li key={sku}>{relatedName(products, sku)} <small>({sku})</small></li>)}</ul> : <p className="st-small">Use products from the same published collections.</p>
}

function Editor({ editing, products, busy, run, done }: { editing: Product | null; products: Product[]; busy: boolean; run: Run; done: () => void }) {
  const start = editing ? editing.value.draft ?? editing.value : blank
  const [value, setValue] = useState<ProductValue>({ sku: start.sku, name: start.name, description: start.description, unitCents: start.unitCents, active: start.active })
  const [publishAt, setPublishAt] = useState(start.publishAt ? start.publishAt.slice(0, 16) : ''), [archived, setArchived] = useState(!!start.archived), listing = useListing(start.details), [price, setPrice] = useState(editing ? (start.unitCents / 100).toFixed(2) : '')
  const details = useProductDetails(start.details), [detailsError, setDetailsError] = useState('')
  const [relatedSkus, setRelatedSkus] = useState(start.details?.relatedSkus ?? [])
  const cents = Math.round(Number(price) * 100), validPrice = /^\d+(\.\d{1,2})?$/.test(price) && Number.isSafeInteger(cents) && cents > 0
  async function prepare(event: FormEvent) {
    event.preventDefault()
    setDetailsError('')
    try {
      if (validPrice && await run('product.prepare', { ...value, active: archived ? false : value.active, archived, publishAt: publishAt ? new Date(publishAt).toISOString() : null, details: { ...details.read(), ...listing.read(), relatedSkus }, unitCents: cents, ...(editing ? { revision: editing.revision } : {}) })) done()
    } catch (error) { setDetailsError(error instanceof Error ? error.message : 'Review the product details.') }
  }
  return <form id="product-editor" className="st-stack st-editor" onSubmit={event => void prepare(event)}>
    <h3>{editing ? <>Prepare changes to <span className="st-keep">{editing.id}</span></> : 'Prepare a product'}</h3>
    <div className="st-editor-grid"><label>SKU<input required maxLength={100} value={value.sku} disabled={busy || !!editing} onChange={event => setValue({ ...value, sku: event.target.value })} /></label><label>Unit price · USD<input required inputMode="decimal" value={price} disabled={busy} onChange={event => setPrice(event.target.value)} placeholder="0.00" aria-describedby="price-help" /><small id="price-help">Dollars and cents, at most two decimal places.</small></label></div>
    <label>Product name<input required maxLength={200} value={value.name} disabled={busy} onChange={event => setValue({ ...value, name: event.target.value })} /></label>
    <label>Description<textarea rows={4} value={value.description} disabled={busy} maxLength={4000} onChange={event => setValue({ ...value, description: event.target.value })} /></label>
    <ProductDetailsEditor input={details} busy={busy} />
    <ListingEditor input={listing} sku={value.sku} busy={busy} />
    <fieldset className="st-stack" disabled={busy}><legend>Related products</legend>
      <p className="st-small">Pick up to {relatedProductLimit} products. The shop shows the first four available picks, or suggests in-stock products from the same published collections.</p>
      {!!relatedSkus.length && <ol className="st-picked">{relatedSkus.map(sku => <li key={sku}><span>{relatedName(products, sku)} <small>({sku})</small></span><button type="button" className="st-secondary" onClick={() => setRelatedSkus(current => current.filter(entry => entry !== sku))}>Remove<span className="st-sr-only"> {relatedName(products, sku)}</span></button></li>)}</ol>}
      <label>Add a related product<select value="" disabled={relatedSkus.length >= relatedProductLimit} onChange={event => { const sku = event.target.value; if (sku) setRelatedSkus(current => [...current, sku]) }}><option value="">Choose a product…</option>{products.filter(product => product.id !== value.sku.trim() && !relatedSkus.includes(product.id)).map(product => <option key={product.id} value={product.id}>{product.value.name} ({product.id})</option>)}</select></label>
    </fieldset>
    {detailsError && <Notice error>{detailsError}</Notice>}
    <label className="st-checkbox"><input type="checkbox" checked={value.active && !archived} disabled={busy || archived} onChange={event => setValue({ ...value, active: event.target.checked })} />Available for publication</label>
    <label>Publish at (optional, your browser’s time)<input type="datetime-local" value={publishAt} disabled={busy || archived || !value.active} onChange={event => setPublishAt(event.target.value)} /><small>Leave blank to go live when you approve. A scheduled product appears by itself at that time.</small></label>
    <label className="st-checkbox"><input type="checkbox" checked={archived} disabled={busy} onChange={event => { setArchived(event.target.checked); if (event.target.checked) setPublishAt('') }} />Archive this product (it leaves the shop and keeps its order history)</label>
    <div className="st-actions"><button disabled={busy || !validPrice}>Prepare revision</button><button className="st-secondary" type="button" disabled={busy} onClick={done}>Cancel edit</button></div>
  </form>
}

function ProductPanel({ product, products, preparedBy, busy, run, canApprove, onEdit, shipping, reload }: { shipping?: ShippingState; reload: () => Promise<void>; product: Product; products: Product[]; preparedBy?: { actor: string; at: string }; busy: boolean; run: Run; canApprove: boolean; onEdit: () => void }) {
  const { shortTime } = useBusinessTime()
  const authority = useContext(Authority), canReviewMerch = ['owner', 'admin'].includes(authority.role) && !authority.staffRole
  const person = usePerson(), draft = product.value.draft, agent = !!preparedBy?.actor.startsWith('agent:')
  return <div className="st-panel-body st-product">
    <div className="st-panel-head"><h2>{product.value.name}</h2><Badge value={statusOf(product)} /></div>
    <p className="st-small">{product.id} · revision {shortId(product.revision)}</p>
    <section className="st-panel-block st-sums"><p><span>Unit price · USD</span><strong>{money(product.value.unitCents)}</strong></p></section>
    {product.value.description && <section className="st-panel-block"><div className="st-row"><h3>Description</h3><button className="st-link st-edit-link" disabled={busy} onClick={onEdit}>Edit<span className="st-sr-only"> description</span></button></div><p>{product.value.description}</p></section>}
    <section className="st-panel-block"><h3>Current product details</h3><ProductDetailsView details={product.value.details} /><h4>Shop listing</h4><ListingView details={product.value.details} />{product.value.publishAt && <p className="st-small">Scheduled to go live {shortTime(product.value.publishAt)}</p>}</section>
    <section className="st-panel-block"><h3>Related products</h3><RelatedProductsView skus={product.value.details?.relatedSkus} products={products} /></section>
    {shipping && canApprove && <ProductShipping sku={product.id} variants={(product.value.details?.variants ?? []).map(variant => variant.sku)} data={shipping} reload={reload} />}
    {product.value.approval && <section className="st-panel-block"><h3>Published</h3><p className="st-small">Published by {person(product.value.approval.by)} · <When at={product.value.approval.at} /> · revision {shortId(product.value.approval.revision)}</p></section>}
    {draft && <div className="st-note"><Icon name="spark" /><div>
      <h3>{agent ? 'Agent note' : `Revision ${shortId(product.revision)} for approval`}</h3>
      {preparedBy && <p>Revision {shortId(product.revision)} prepared by {person(preparedBy.actor)} · {shortTime(preparedBy.at)}</p>}
      <p><strong>{draft.name}</strong> · {money(draft.unitCents)} · {draft.active ? 'Active' : 'Inactive'}</p>
      {draft.description && <p>{draft.description}</p>}
      <h4>Prepared product details</h4><ProductDetailsView details={draft.details} /><h4>Prepared shop listing</h4><ListingView details={draft.details} />{draft.publishAt && <p className="st-small">Will go live {shortTime(draft.publishAt)}</p>}{draft.archived && <p className="st-small">Approving archives this product.</p>}
      <h4>Prepared related products</h4><RelatedProductsView skus={draft.details?.relatedSkus} products={products} />
      <p className="st-small">Approving publishes these exact details.</p>
    </div></div>}
    <div className="st-actions st-panel-actions">{draft && canApprove && <button disabled={busy} onClick={() => void run('product.approve', { sku: product.id, revision: product.revision })}>Approve & publish revision {shortId(product.revision)}</button>}<button className="st-secondary" disabled={busy} onClick={onEdit}>Edit<span className="st-sr-only"> product</span></button></div>
    {canReviewMerch && <MerchProposals key={product.id} product={product} busy={busy} run={run} canApprove={canApprove} />}
  </div>
}

/** `focus` is a SKU from a link (#products/<sku>). */
export function ProductsView({ products, audit, focus, query, busy, run, canApprove, reload, shipping, collections }: { collections?: import('./types').Merchandising['collections']; shipping?: ShippingState; products: Product[]; audit: State['audit']; focus?: string; query: string; busy: boolean; run: Run; canApprove: boolean; reload: () => Promise<void> }) {
  const { businessTime, shortDate } = useBusinessTime()
  const [bulk, setBulk] = useState(false)
  const [tab, setTab] = useState<typeof productTabs[number][0]>('all'), [selectedId, setSelectedId] = useState(focus ?? ''), [editing, setEditing] = useState<Product | 'new' | null>(null)
  const panel = useRef<HTMLElement>(null)
  useEffect(() => { if (focus) { setTab('all'); setSelectedId(focus); setEditing(null) } }, [focus])
  const preparedBy = (sku: string) => audit.filter(event => event.subject === sku && event.action === 'product.prepared').sort((a, b) => b.at.localeCompare(a.at))[0]
  const q = query.trim().toLowerCase()
  const shown = products.filter(product => (tab === 'all' || (tab === 'draft' ? !!product.value.draft : statusOf(product) === tab)) && (!q || [product.id, product.value.name, product.value.description].some(text => text.toLowerCase().includes(q))))
  const selected = products.find(product => product.id === selectedId) ?? shown[0]
  function reveal() { if (matchMedia('(max-width: 1180px)').matches) requestAnimationFrame(() => panel.current?.scrollIntoView({ block: 'start' })) }
  const draftCount = products.filter(product => product.value.draft).length
  if (bulk) return <BulkProducts products={products} collections={collections} reload={reload} close={() => setBulk(false)} />
  return <div className={`st-orders-layout${editing || selected ? '' : ' is-single'}`} id="products">
    <HydrationUnit><section className="st-orders" aria-labelledby="products-title">
      <div className="st-view-head"><h1 id="products-title">Products</h1><div className="st-actions">{canApprove && <button className="st-secondary" disabled={busy} onClick={() => setBulk(true)}>Bulk edit staged products</button>}<button disabled={busy} onClick={() => { setEditing('new'); reveal() }}>Prepare a product</button></div></div>
      <nav className="st-tabs" aria-label="Product status">{productTabs.map(([id, label]) => <button key={id} aria-current={tab === id ? 'true' : undefined} onClick={() => { setTab(id); setSelectedId('') }}>{label}{id === 'draft' && !!draftCount && <span className="st-tab-count">{draftCount}</span>}</button>)}</nav>
      {!products.length ? <Empty><h3>Bring your products into Stall</h3><p><a href="#move-in">Import a Shopify product CSV</a>, or prepare a product. <a href="#connections">Connect Pier and Stripe</a> before taking orders.</p></Empty>
        : !shown.length ? <p className="st-none">No products match.</p>
        : <div className="st-table-wrap"><table className="st-product-table"><caption className="st-sr-only">Products</caption>
          <thead><tr><th scope="col">Product</th><th scope="col">SKU</th><th scope="col" className="st-num">Price</th><th scope="col">Status</th><th scope="col">Published</th><th scope="col">Revision</th></tr></thead>
          <tbody>{shown.map(product => <tr key={product.id} className={product === selected && editing !== 'new' ? 'is-selected' : undefined} onClick={() => { setSelectedId(product.id); setEditing(null); reveal() }}>
            <td data-label="Product" className="st-product-cell"><button className="st-order-id st-product-name" aria-pressed={product === selected} title={product.value.name} onClick={event => { event.stopPropagation(); setSelectedId(product.id); setEditing(null); reveal() }}>{product.value.draft && <span className="st-flag" title="Revision awaiting approval" aria-hidden="true" />}<span>{product.value.name}</span></button>{product.value.description && <small title={product.value.description}>{product.value.description}</small>}</td>
            <td data-label="SKU" className="st-muted-cell st-sku st-labeled">{product.id}</td>
            <td data-label="Price" className="st-num st-money">{money(product.value.unitCents)}</td>
            <td data-label="Status"><Badge value={statusOf(product)} /></td>
            <td data-label="Published" className={`st-muted-cell st-labeled${product.value.approval ? '' : ' is-empty'}`} title={product.value.approval ? businessTime(product.value.approval.at) : undefined}>{product.value.approval ? shortDate(product.value.approval.at) : '—'}</td>
            <td data-label="Revision" className="st-labeled">{product.value.draft ? <Badge value="draft" tone="need">Draft {shortId(product.revision)}</Badge> : <span className="st-muted-cell">{shortId(product.revision)}</span>}</td>
          </tr>)}</tbody>
        </table></div>}
    </section></HydrationUnit>
    {(editing || selected) && <HydrationUnit><aside className="st-order-panel" ref={panel} aria-label={editing === 'new' ? 'Prepare a product' : `Product ${selected?.id}`}>
      {editing ? <Editor key={editing === 'new' ? 'new' : editing.id} editing={editing === 'new' ? null : editing} products={products} busy={busy} run={run} done={() => setEditing(null)} />
        : selected && <ProductPanel product={selected} products={products} preparedBy={selected.value.draft ? preparedBy(selected.id) : undefined} busy={busy} run={run} canApprove={canApprove} onEdit={() => setEditing(selected)} shipping={shipping} reload={reload} />}
    </aside></HydrationUnit>}
  </div>
}
