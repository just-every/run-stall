// The shop verifies receipts for Stripe, store credit and bank transfer.
import { useEffect, useState } from 'react'
import { request, errorMessage, money as inCurrency } from './api'
import { Chrome, Notice, Section } from './primitives'
import { OrderDownloads } from './order-downloads'
import { CustomerAccount } from './customer-account'
import type { PickupSummary } from '../pickup'
import { ShopperPickup } from './pickup'


interface Summary { currency: string; lines: { name: string; quantity: number; unitCents: number; detail: string[]; digital?: boolean }[]; shippingCents: number; discountCents?: number; taxCents?: number; includedTax?: string; totalCents: number; pickup?: PickupSummary; storeCredit?: { appliedCents: number; remainingCents: number } }
/** The number, what became of the order and the summary come only to the browser that checked out and to the signed-in buyer. */
type Confirmation = { status: string; number?: string; short?: true; addressOpen?: true; shipped?: true; canceled?: true; closed?: true; summary?: Summary; paymentMethod?: 'bank_transfer'; bankTransfer?: { instructions: string; reference: string } }
type Outcome = { kind: 'checking' | 'cancelled' | 'none' } | { kind: 'complete'; result: Confirmation; orderId: string } | { kind: 'error'; message: string }

export function OrderReturn() {
  const [outcome, setOutcome] = useState<Outcome>({ kind: 'checking' })
  useEffect(() => {
    const query = new URLSearchParams(location.search), orderId = query.get('orderId')
    const checkout=query.get('checkout')
    if (checkout === 'cancelled') {
      if (!orderId) return setOutcome({ kind: 'cancelled' })
      // Closing the payment page gives the goods back to the shop and the basket back to the buyer.
      void request<{ status: string }>('/api/stall/checkout/leave', { orderId })
        .then(({ status }) => status === 'paid' ? location.replace(`/order?checkout=success&orderId=${encodeURIComponent(orderId)}`) : setOutcome({ kind: 'cancelled' }))
        .catch(() => setOutcome({ kind: 'cancelled' }))
      return
    }
    if (!orderId || (checkout !== 'success' && checkout !== 'bank-transfer')) return setOutcome({ kind: 'none' })
    const transferKey=new URLSearchParams(location.hash.slice(1)).get('transferKey')
    request<Confirmation>('/api/stall/checkout/confirm', { orderId, ...(checkout === 'bank-transfer' ? { transferKey } : {}) })
      .then(result => setOutcome({ kind: 'complete', result, orderId }))
      .catch(error => setOutcome({ kind: 'error', message: errorMessage(error) }))
  }, [])
  if (outcome.kind === 'none') return <div className="st-app st-store"><Chrome /><main id="main" className="st-store-main st-store-narrow"><CustomerAccount /><a href="/shop">Return to the shop</a></main></div>
  const result=outcome.kind==='complete'?outcome.result:undefined,summary=result?.summary
  const currencyCode=summary?.currency.toUpperCase(),money=(cents:number)=>inCurrency(cents,summary?.currency)
  const paid=result?.status==='paid', bank=result?.paymentMethod==='bank_transfer'
  const title = result?.canceled ? 'This order was canceled' : paid ?'Thank you, your payment is confirmed' : result?.bankTransfer ? 'Order placed · awaiting bank transfer' : result?.closed ? 'This order was closed' : outcome.kind === 'cancelled' ? 'Payment canceled' : 'Thanks for visiting the checkout'
  return <div className="st-app st-store"><Chrome /><main id="main" className="st-store-main st-store-narrow"><Section title={title}>
    {outcome.kind === 'checking' && <p role="status">Checking your order…</p>}
    {result?.canceled && <p>The shop returned your payment. Nothing will be sent.</p>}
    {result?.closed && <p>The shop did not receive a bank transfer for this order. If you have sent one, <a href="/shop/contact">write to the shop</a>.</p>}
    {paid && !result?.canceled && <p>{bank?'The shop recorded receipt of your bank transfer.':summary?.storeCredit?'You paid with store credit.':'Stripe confirmed your payment.'}{!bank&&!summary?.pickup&&summary?.lines.some(line=>!line.digital)&&(result?.short?' Something in this order sold out while you were paying. The shop will contact you about sending it or returning your money. You do not need to pay again.':result?.shipped?' The shop has shipped your order.':result?.addressOpen?' The postal code you gave with your payment is not the one you checked out with. The shop checks whether it can send your order there and writes to you if it cannot, or if postage is missing. You do not need to pay again.':' The shop is preparing your order and will ship it to the address you gave at checkout.')}</p>}
    {paid && outcome.kind === 'complete' && summary?.lines.some(line => line.digital) && <OrderDownloads orderId={outcome.orderId} offerSignIn />}
    {summary?.pickup && <ShopperPickup pickup={summary.pickup} />}
    {result && !paid && !bank && <p>Stripe has not confirmed this payment yet. The shop checks again every minute and prepares your order once Stripe confirms it. You do not need to pay again. <button type="button" className="st-link" onClick={() => location.reload()}>Check payment again</button></p>}
    {paid && !summary && outcome.kind === 'complete' && <p>What you bought is shown in the browser where you checked out. Here, <a href={'/signin?returnTo=' + encodeURIComponent('/order?checkout=success&orderId=' + outcome.orderId)}>sign in with your order email</a> or <a href="/order">ask for a private link by email</a>.</p>}
    {summary && result?.bankTransfer && <section aria-label="Bank transfer instructions" className="st-stack" style={{overflowWrap:'anywhere'}}><h3>Bank transfer instructions</h3><p>Send exactly <strong>{money(summary.totalCents)} {currencyCode}</strong> and include order reference <strong>{result.bankTransfer.reference}</strong>. The shop will prepare your order after staff record receipt.</p><p style={{whiteSpace:'pre-wrap'}}>{result.bankTransfer.instructions}</p></section>}
    {summary && <section aria-label="Your order" className="st-stack"><p>Order number: <strong>{result?.number}</strong></p><ul className="st-lines">{summary.lines.map(line => <li key={line.name}><span>{line.name} × {line.quantity}{line.detail.map(entry => <small key={entry} className="st-line-detail">{entry}</small>)}</span><strong>{money(line.quantity * line.unitCents)}</strong></li>)}</ul><div className="st-row"><span>Shipping</span><strong>{money(summary.shippingCents)}</strong></div>{!!summary.discountCents&&<div className="st-row"><span>Discount</span><strong>−{money(summary.discountCents)}</strong></div>}{summary.taxCents !== undefined && <div className="st-row"><span>Tax</span><strong>{money(summary.taxCents)}</strong></div>}<div className="st-total"><span>Total · {currencyCode}</span><strong>{money(summary.totalCents)}</strong></div>{summary.includedTax && <p className="st-small">{summary.includedTax}</p>}
      {summary.storeCredit && <>
        <div className="st-row"><span>Paid with store credit</span><strong>{money(summary.storeCredit.appliedCents)}</strong></div>
        <div className="st-row"><span>Store credit remaining after purchase</span><strong>{money(summary.storeCredit.remainingCents)}</strong></div>
      </>}
    </section>}
    {outcome.kind === 'cancelled' && <p>No payment was taken. Your basket is still in the shop, but its items are no longer set aside for you.</p>}
    {outcome.kind === 'error' && <Notice error>{outcome.message}</Notice>}
    <a href="/order">Request order help</a>
    <a href="/shop">Return to the shop</a>
  </Section></main></div>
}
