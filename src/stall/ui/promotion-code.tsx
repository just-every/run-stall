import { useEffect, useRef, useState } from 'react'
import { errorMessage, money, request } from './api'
import { Notice } from './primitives'

type Input = { lines: { sku: string; quantity: number; personalization?: Record<string, string> }[]; customerEmail: string; shipping?: { service: string; country?: string; postalCode?: string; quote: string }; subtotal?: number; shippingCents?: number }
type Quote = { applicable: boolean; message: string; discountCents: number; totalCents: number;promotion?:{kind:string};lineDiscounts?:{sku:string;discountCents:number}[];explanations?:{id:string;applied:boolean;reason:string}[] }
export function usePromotionCode(input: Input, initialCode = '') {
  const [code, setCode] = useState(initialCode), [result, setResult] = useState<{ key: string; quote?: Quote; error?: string }>(), [loading, setLoading] = useState(false)
  const generation = useRef(0)
  const invalidate = () => { generation.current++; setResult(undefined) }
  const key = JSON.stringify({ ...input, code: code.trim() }), current = result?.key === key ? result : undefined
  const applied = current?.quote?.applicable ? current.quote : undefined
  useEffect(()=>{invalidate();if(!code.trim()&&input.lines.length&&input.customerEmail&&input.shipping)void apply()}, [key])
  async function apply() {
    if (!input.lines.length || !input.customerEmail || !input.shipping) return
    const attempt = ++generation.current
    setLoading(true); setResult(undefined)
    try {
      const quote = await request<Quote>('/api/stall/promotions/quote', { lines: input.lines, customerEmail: input.customerEmail, shipping: input.shipping, ...(code.trim()?{promotionCode:code.trim()}:{}) })
      if (input.subtotal !== undefined && input.shippingCents !== undefined && quote.totalCents + quote.discountCents !== input.subtotal + input.shippingCents) throw new Error('Prices changed. Refresh availability and review your order again.')
      if (generation.current === attempt) setResult({ key, quote })
    } catch (error) { if (generation.current === attempt) setResult({ key, error: errorMessage(error) }) }
    finally { setLoading(false) }
  }
  return { code, setCode, current, applied, loading, apply, ready: !!input.lines.length && !!input.customerEmail && !!input.shipping, blocked: (!!code.trim() && !applied)||(!code.trim()&&!!input.lines.length&&!!input.customerEmail&&!!input.shipping&&(!current||loading)) }
}
/** Why an offer without a code did not count, only where the shopper can do something about it.
 * One that the shop took back, that is over or that has no budget left is not the shopper's business. */
const shopperCanChange: Record<string, string> = {
  MINIMUM_BASKET: 'This shop has an offer for a larger basket.',
  MINIMUM_QUANTITY: 'This shop has an offer for more items.',
  COMBINATION: 'Another offer of this shop does not go together with this discount.',
}
export function PromotionCode({ state, busy, changed, removed }: { state: ReturnType<typeof usePromotionCode>; busy: boolean; changed: () => void; removed: () => void }) {
  return <div className="st-stack" aria-label="Promotion code">
    <label>Promotion code<input maxLength={320} autoComplete="off" value={state.code} disabled={busy} onChange={event => { changed(); state.setCode(event.target.value) }} /></label>
    <div className="st-actions"><button type="button" className="st-secondary" disabled={busy || state.loading || !state.code.trim() || !state.ready} onClick={() => { changed(); void state.apply() }}>{state.loading ? 'Checking code…' : 'Apply code'}</button>{state.code && <button type="button" className="st-link" disabled={busy} onClick={() => { changed(); state.setCode(''); removed() }}>Remove code</button>}</div>
    {state.current?.quote && (state.code.trim() || state.current.quote.applicable) && <Notice error={!state.current.quote.applicable}>{state.current.quote.message}</Notice>}
    {state.current?.error && <Notice error>{state.current.error}</Notice>}
    {state.code.trim() && !state.current && !state.loading && <p className="st-small" role="status">{state.ready ? 'Apply this code again for the basket as it is now, or remove it, to review the order.' : 'Enter your email, choose shipping and check this code before reviewing the order.'}</p>}
    {state.applied?.lineDiscounts?.filter(l=>l.discountCents>0).map(l=><div className="st-row" key={l.sku}><span>{l.sku} discount</span><strong>−{money(l.discountCents)}</strong></div>)}
    {state.current?.quote?.explanations?.filter(e=>!e.applied&&e.reason in shopperCanChange).map(e=><p key={e.id}>{shopperCanChange[e.reason]}</p>)}
    {state.applied && <div className="st-row"><span>{state.applied.promotion?.kind==='free_shipping'?'Promotion · free shipping':'Promotion discounts'}</span><strong>−{money(state.applied.discountCents)}</strong></div>}
  </div>
}
