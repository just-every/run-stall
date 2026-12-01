// The shop confirms Stripe sessions and verifies store credit receipts server-side.
import { useEffect, useState } from 'react'
import { request, errorMessage, money } from './api'
import { Chrome, Notice, Section } from './primitives'
import { CustomerAccount } from './customer-account'
import type { PickupSummary } from '../pickup'
import { ShopperPickup } from './pickup'

interface Summary { lines: { name: string; quantity: number; unitCents: number; detail: string[] }[]; shippingCents: number; taxCents?: number; totalCents: number; pickup?: PickupSummary; storeCredit?: { appliedCents: number; remainingCents: number } }
type Outcome = { kind: 'checking' | 'paid' | 'waiting' | 'cancelled' | 'none'; summary?: Summary } | { kind: 'error'; message: string }

export function OrderReturn() {
  const [outcome, setOutcome] = useState<Outcome>({ kind: 'checking' })
  useEffect(() => {
    const query = new URLSearchParams(location.search), orderId = query.get('orderId')
    if (query.get('checkout') === 'cancelled') return setOutcome({ kind: 'cancelled' })
    if (query.get('checkout') !== 'success' || !orderId) return setOutcome({ kind: 'none' })
    request<{ status: string; summary: Summary }>('/api/stall/checkout/confirm', { orderId })
      .then(result => setOutcome({ kind: result.status === 'paid' ? 'paid' : 'waiting', summary: result.summary }))
      .catch(error => setOutcome({ kind: 'error', message: errorMessage(error) }))
  }, [])
  if (outcome.kind === 'none') return <div className="st-app st-store"><Chrome /><main id="main" className="st-store-main st-store-narrow"><CustomerAccount /><a href="/shop">Return to the shop</a></main></div>
  const title = outcome.kind === 'paid' ? 'Thank you, your payment is confirmed' : outcome.kind === 'cancelled' ? 'Payment canceled' : 'Thanks for visiting the checkout'
  return <div className="st-app st-store"><Chrome /><main id="main" className="st-store-main st-store-narrow"><Section title={title}>
    {outcome.kind === 'checking' && <p role="status">Checking your payment…</p>}
    {outcome.kind === 'paid' && <p>{outcome.summary?.storeCredit ? 'You paid with store credit.' : 'Stripe confirmed your payment.'}{!outcome.summary?.pickup && ' The shop is preparing your order and will ship it to the address you gave at checkout.'}</p>}
    {(outcome.kind === 'paid' || outcome.kind === 'waiting') && outcome.summary?.pickup && <ShopperPickup pickup={outcome.summary.pickup} />}
    {outcome.kind === 'waiting' && <p>Stripe has not confirmed this payment yet. The shop checks again every minute and prepares your order once Stripe confirms it. You do not need to pay again.</p>}
    {(outcome.kind === 'paid' || outcome.kind === 'waiting') && outcome.summary && <section aria-label="Your order" className="st-stack"><ul className="st-lines">{outcome.summary.lines.map(line => <li key={line.name}><span>{line.name} × {line.quantity}{line.detail.map(entry => <small key={entry} className="st-line-detail">{entry}</small>)}</span><strong>{money(line.quantity * line.unitCents)}</strong></li>)}</ul><div className="st-row"><span>Shipping</span><strong>{money(outcome.summary.shippingCents)}</strong></div>{outcome.summary.taxCents!==undefined&&<div className="st-row"><span>Sales tax</span><strong>{money(outcome.summary.taxCents)}</strong></div>}<div className="st-total"><span>Total · USD</span><strong>{money(outcome.summary.totalCents)}</strong></div>
     {outcome.summary.storeCredit && <>
       <div className="st-row"><span>Paid with store credit</span><strong>{money(outcome.summary.storeCredit.appliedCents)}</strong></div>
       <div className="st-row"><span>Store credit remaining after purchase</span><strong>{money(outcome.summary.storeCredit.remainingCents)}</strong></div>
     </>}</section>}
    {outcome.kind === 'cancelled' && <p>No payment was taken. You can return to the shop and try again.</p>}
    {outcome.kind === 'error' && <Notice error>{outcome.message}</Notice>}
    <a href="/order">Request order help</a>
    <a href="/shop">Return to the shop</a>
  </Section></main></div>
}
