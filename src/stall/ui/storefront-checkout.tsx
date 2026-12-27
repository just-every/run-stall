import { adjectives, cityLine, currencyCode, delivers, postalKey, shipsTo } from '../market'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { AddressFields, blankAddress } from './address-book'
import { money, request, errorMessage } from './api'
import { cartReference, type useBasket } from './basket'
import { CheckoutAnswers, useCheckoutAnswers } from './checkout-answers'
import type { Cart, CartLine, CartShopper } from './customer-types'
import { leaveCheckout, orderPage, UnconfirmedPayment } from './leave-checkout'
import { Notice } from './primitives'
import { PromotionCode, usePromotionCode } from './promotion-code'
import { deliveryEstimateLabel, destination, ShippingChoice, useShippingQuote } from './shipping-options'
import type { Item } from './shop'
import { TaxCheckout, useTaxCheckout } from './tax-checkout'

type Basket = ReturnType<typeof useBasket>
type Review = {
  reviewToken: string
  revision: string
  review: {
    lines: { sku: string; name: string; quantity: number; unitCents: number; digital?: boolean }[]
    customerEmail: string
    shopper?: CartShopper & { fieldLabels: Record<string, string> }
    shipping: { service: { name: string }; estimate?: import('../model').DeliveryEstimate }
    subtotalCents: number
    discountCents: number
    shippingCents: number
    taxStatus: string
    taxCents: number
    includedTax?: string
    payableCents: number
    paymentMethod?: 'bank_transfer'
  }
}
type Reminder = { email: string; policyVersion: string; pending: boolean }

const signin = '/signin?returnTo=%2Fshop%23basket'

export function StorefrontBasket({ basket, items, checkoutReady, bankTransferAvailable }: { basket: Basket; items: Item[]; checkoutReady: boolean; bankTransferAvailable?: boolean }) {
  const [closedRevision, setClosedRevision] = useState<string>()
  const { state, busy, problem } = basket
  const cart = state?.cart
  const hasAccountItems = !!cart?.value.lines.length && !cart.locked
  return <section id="basket" className="st-checkout st-stack" aria-labelledby="basket-title">
    <h3 id="basket-title">Your basket</h3>
    {problem && <Notice error>{problem}</Notice>}
    {/* Keep the server-rendered status mounted even if the basket arrives during hydration. */}
    <p role="status" hidden={!!state || !!problem}>Loading your basket…</p>
    {!state && problem && <button type="button" className="st-secondary" onClick={() => void basket.reload()}>Reload basket</button>}
    {state?.accountEmail && <p className="st-small">Signed in as {state.accountEmail}</p>}
    {state?.guest && <Notice>
      <p>A guest basket on this browser matches your verified email.</p>
      {hasAccountItems
        ? <p>Finish or empty your account basket before moving the guest basket.</p>
        : <button type="button" disabled={busy} onClick={() => void basket.claim()}>Move guest basket to your account</button>}
    </Notice>}
    {cart && closedRevision === cart.revision && <Notice>The payment page closed without payment. You can edit this basket and review it again.</Notice>}
    {cart?.locked ? <LockedCheckout key={cart.revision} basket={basket} cart={cart} onClosed={setClosedRevision} />
      : cart?.value.lines.length ? <Checkout key={cart.id} basket={basket} cart={cart} items={items} checkoutReady={checkoutReady} bankTransferAvailable={bankTransferAvailable} />
      : state && <p>Choose a product to start your basket. {!state.accountEmail && <a href={signin}>Sign in to your account</a>}</p>}
  </section>
}

function BasketLine({ line, item, basket, disabled }: { line: CartLine; item?: Item; basket: Basket; disabled: boolean }) {
  const [quantity, setQuantity] = useState(String(line.quantity))
  useEffect(() => { setQuantity(String(line.quantity)) }, [line.quantity])
  const count = Number(quantity)
  const maximum = Math.min(1000, item?.quantityLimit ?? Number(item?.available ?? 0))
  const valid = Number.isSafeInteger(count) && count >= 1 && count <= maximum
  const name = item?.name ?? line.sku
  return <li className="st-stack">
    <strong>{name} × {line.quantity}</strong>
    {item?.digital && <small>Digital download</small>}
    {!item && <small>This product is no longer available to purchase.</small>}
    {item?.personalization?.filter(field => line.personalization?.[field.key]).map(field =>
      <small key={field.key}>{field.label}: {field.type === 'file' ? 'File attached' : line.personalization?.[field.key]}{field.addOnCents ? ` (+${money(field.addOnCents)} each)` : ''}</small>)}
    <form className="st-row" onSubmit={event => { event.preventDefault(); if (valid) void basket.setLine({ ...line, quantity: count }) }}>
      <label>Quantity<span className="st-sr-only"> in basket for {name}</span><input type="number" min="1" max={maximum} value={quantity} disabled={disabled || maximum <= 0} onChange={event => setQuantity(event.target.value)} /></label>
      <button className="st-secondary" aria-label={`Update ${name} quantity`} disabled={disabled || !valid || count === line.quantity}>Update</button>
      <button type="button" className="st-link" aria-label={`Remove ${name}`} disabled={disabled} onClick={() => void basket.setLine({ ...line, quantity: 0 })}>Remove</button>
    </form>
  </li>
}

function Checkout({ basket, cart, items, checkoutReady, bankTransferAvailable }: { basket: Basket; cart: Cart; items: Item[]; checkoutReady: boolean; bankTransferAvailable?: boolean }) {
  const [email, setEmail] = useState(basket.state?.accountEmail ?? cart.value.customerEmail)
  const [address, setAddress] = useState(cart.value.shopper?.address ?? blankAddress)
  const [paymentMethod, setPaymentMethod] = useState(cart.value.paymentMethod === 'bank_transfer' ? 'bank_transfer' : 'stripe')
  const [receipt, setReview] = useState<Review>()
  const [problem, setProblem] = useState('')
  const [working, setWorking] = useState(false)
  const emailInput = useRef<HTMLInputElement>(null)
  const reviewHeading = useRef<HTMLHeadingElement>(null)
  const [reminder, setReminder] = useState<Reminder | null>(null)
  const [canSignInForReminder, setCanSignInForReminder] = useState(false)
  const [reminderSaved, setReminderSaved] = useState('')
  const accountEmail = basket.state?.accountEmail
  const [creditCents, setCreditCents] = useState(0)
  useEffect(() => {
    let active = true
    setCreditCents(0)
    if (accountEmail) void request<{ creditCents: number }>('/api/stall/cart/store-credit').then(result => {
      if (active) setCreditCents(result.creditCents)
    }).catch(() => {})
    return () => { active = false }
  }, [accountEmail])
  const reminderLines = JSON.stringify(cart.value.lines)
  useEffect(() => {
    let active = true
    void request<{ reminder: Reminder | null; canSignIn: boolean }>('/api/stall/cart/recovery').then(result => {
      if (active) { setReminder(result.reminder); setCanSignInForReminder(result.canSignIn) }
    }).catch(() => {})
    return () => { active = false }
  }, [accountEmail])
  const busy = working || basket.busy
  const questions = useCheckoutAnswers(cart.value.shopper)
  const digitalOnly = cart.value.lines.every(line => items.some(item => item.sku === line.sku && item.digital))
  const hasDownloads = cart.value.lines.some(line => items.some(item => item.sku === line.sku && item.digital))
  const served = delivers(address.country)
  const zip = postalKey(address.country, address.postal_code)
  const delivery = useShippingQuote(served || digitalOnly ? cart.value.lines : [], digitalOnly ? '' : address.postal_code, cart.value.shipping?.service, address.country)
  // Someone who collects the order gives no address. A ZIP code already typed stays with its quote.
  const collected = delivery.chosen?.kind === 'pickup', noAddress = digitalOnly || collected
  const shipping = delivery.chosen && { service: delivery.chosen.code, quote: delivery.chosen.quote, ...(digitalOnly ? {} : { ...destination(address.country), ...(collected && !zip ? {} : { postalCode: zip }) }) }
  const purchase = { lines: cart.value.lines, customerEmail: email.trim(), shipping }
  const promotion = usePromotionCode(purchase, cart.value.promotionCode)
  const promotionCode = promotion.code.trim()
  const tax = useTaxCheckout({ ...purchase, ...(promotionCode ? { promotionCode } : {}) }, address.postal_code,
    postal_code => { setAddress(current => ({ ...current, postal_code })); changed() }, address, !digitalOnly)

  const offerBankTransfer = !!bankTransferAvailable && !hasDownloads && !tax.enabled && !tax.requiresReview
  const bankTransfer = offerBankTransfer && (paymentMethod === 'bank_transfer' || !checkoutReady)
  const paymentReady = checkoutReady || bankTransfer
  const review = receipt?.revision === cart.revision ? receipt : undefined
  function changed() { setReview(undefined); setProblem('') }
  useEffect(() => { setReview(undefined) }, [shipping?.quote, tax.quote?.quoteId])
  useEffect(() => { if (review) reviewHeading.current?.focus() }, [review])

  function details(): CartShopper {
    return {
      ...(noAddress ? {} : { address }),
      fieldsRevision: questions.definition?.revision,
      answers: Object.fromEntries((questions.definition?.fields ?? []).map(field => [field.key, questions.answers[field.key] ?? ''])),
      note: questions.note, giftMessage: questions.giftMessage, giftReceipt: questions.giftReceipt,
    }
  }

  async function signIn() {
    if (!emailInput.current?.reportValidity()) return
    const saved = await basket.save({ lines: cart.value.lines, customerEmail: email.trim(), shopper: details(), shipping, promotionCode: promotionCode || undefined })
    if (saved) location.assign(signin)
  }

  async function saveReminder() {
    if (!reminder || busy || reminder.email !== accountEmail) return
    setWorking(true)
    changed()
    try {
      const saved = await basket.save(cart.value, cart, reminder.policyVersion)
      if (saved) {
        setReminder({ ...reminder, pending: true })
        setReminderSaved(reminderLines)
      }
    } finally { setWorking(false) }
  }

  async function cancelReminder() {
    if (!reminder || busy) return
    setWorking(true)
    setProblem('')
    try {
      await request('/api/stall/cart/recovery/cancel', {})
      setReminder({ ...reminder, pending: false })
      setReminderSaved('')
    } catch (error) { setProblem(errorMessage(error)) }
    finally { setWorking(false) }
  }

  async function useStoreCredit() {
    if (busy || !accountEmail || !creditCents) return
    setWorking(true)
    changed()
    try {
      const saved = await basket.save({ ...cart.value, shopper: details(), shipping, promotionCode: promotionCode || undefined, paymentMethod: 'store_credit' })
      if (saved) location.assign('/shop?creditCart=' + encodeURIComponent(saved.id))
    } finally { setWorking(false) }
  }

  async function reviewOrder(event: FormEvent) {
    event.preventDefault()
    if (busy || !questions.definition || ((served || digitalOnly) && (!shipping || (!noAddress && !zip) || tax.blocked || promotion.blocked))) return
    setWorking(true)
    changed()
    try {
      const saved = await basket.save({
        lines: cart.value.lines, customerEmail: email.trim(), shopper: details(), shipping,
        promotionCode: promotionCode || undefined,
        ...(bankTransfer ? { paymentMethod: 'bank_transfer' as const } : {}),
        ...(tax.quote && (served || digitalOnly) ? { taxQuoteId: tax.quote.quoteId, taxTotalCents: tax.quote.totalCents } : {}),
      })
      if (saved) setReview(await request<Review>('/api/stall/cart/review', cartReference(saved)))
    } catch (error) {
      setProblem(errorMessage(error))
      delivery.reload()
      void questions.reload()
      void tax.refused(error)
    } finally { setWorking(false) }
  }

  async function pay() {
    if (busy || !review) return
    setWorking(true)
    setProblem('')
    try { await openPayment(cart, review.reviewToken) }
    catch (error) {
      setReview(undefined)
      setProblem(errorMessage(error))
      const current = await basket.reload()
      if (current?.cart?.locked) basket.setProblem(errorMessage(error))
      else {
        delivery.reload()
        void questions.reload()
        void tax.refused(error)
      }
      setWorking(false)
    }
  }

  return <>
    <ul className="st-lines">{cart.value.lines.map(line => <BasketLine key={line.sku} line={line} item={items.find(item => item.sku === line.sku && item.active !== false)} basket={basket} disabled={busy} />)}</ul>
    {problem && <Notice error>{problem}</Notice>}
    {!review && <form className="st-stack" onSubmit={event => void reviewOrder(event)}>
      <label>Email for your order<input ref={emailInput} type="email" autoComplete="email" maxLength={254} required readOnly={!!accountEmail} disabled={busy} value={email} onChange={event => { setEmail(event.target.value); changed() }} /></label>
      {!accountEmail && <button type="button" className="st-secondary" disabled={busy} onClick={() => void signIn()}>Save email and sign in</button>}
      {!digitalOnly && <fieldset className="st-stack" disabled={busy}><legend>Delivery address</legend>
        {collected ? <><p>You collect this order, so no address is needed.</p><button type="button" className="st-secondary" onClick={() => { delivery.setPicked(''); changed() }}>Have it delivered instead</button></> : <AddressFields value={address} change={value => { setAddress(value); changed() }} />}
      </fieldset>}
      {served || digitalOnly ? <>
        <ShippingChoice state={delivery} zip={address.postal_code} country={address.country} busy={busy} />
        {delivery.unasked && shipping && <div className="st-row"><span>{delivery.chosen?.name}</span><strong>{money(delivery.chosen!.cents)}</strong></div>}
        <PromotionCode state={promotion} busy={busy} changed={changed} removed={() => { if (cart.value.promotionCode) void basket.save({ ...cart.value, promotionCode: undefined }) }} />
        <TaxCheckout state={tax} disabled={busy || !shipping || !email || (!digitalOnly && (!zip || !address.line1 || !address.city || !address.state)) || promotion.blocked} useDeliveryAddress={!digitalOnly} />
      </> : <Notice>This shop accepts payments for {adjectives(shipsTo, 'and')} addresses only. You can save your Canadian address and basket.</Notice>}
      {offerBankTransfer && (checkoutReady
        ? <label>Payment method<select value={paymentMethod} disabled={busy} onChange={event => { setPaymentMethod(event.target.value); changed() }}><option value="stripe">Card</option><option value="bank_transfer">Bank transfer</option></select></label>
        : <p>Payment method · Bank transfer</p>)}
      <CheckoutAnswers state={questions} disabled={busy} changed={changed} />
      {canSignInForReminder && <p className="st-small">Sign in to request a basket reminder.</p>}
      {reminder && reminder.email === accountEmail && <div className="st-stack">
        <p className="st-small">You can ask for one email if you leave this basket. It will link back to your items for a fresh checkout review.</p>
        <button type="button" className="st-secondary" disabled={busy || reminderLines === reminderSaved} onClick={() => void saveReminder()}>Email me if I leave this basket</button>
        {reminderLines === reminderSaved && <p role="status">Reminder requested for this basket.</p>}
        {reminder.pending && <button type="button" className="st-secondary" disabled={busy} onClick={() => void cancelReminder()}>Cancel pending basket reminder</button>}
      </div>}
      {!!creditCents && !hasDownloads && <button type="button" className="st-secondary" disabled={busy} onClick={() => void useStoreCredit()}>Use store credit · {money(creditCents)} available</button>}
      {!!delivery.quote?.services.length && !delivery.chosen && <p className="st-small" role="status">Choose a delivery option to review your order.</p>}
      <button disabled={busy || !questions.definition|| !!questions.problem || ((served || digitalOnly) && (!paymentReady || !shipping || delivery.loading || promotion.blocked || tax.blocked))}>{working ? 'Checking order…' : 'Review order'}</button>
    </form>}
    {review && <>
      <ReviewedOrder data={review.review} heading={reviewHeading} />
      <div className="st-actions">
        <button type="button" disabled={busy} onClick={() => void pay()}>{review.review.paymentMethod === 'bank_transfer' ? (working ? 'Placing order…' : `Place ${money(review.review.payableCents)} bank transfer order`) : (working ? 'Opening Stripe…' : `Pay ${money(review.review.payableCents)} with Stripe`)}</button>
        <button type="button" className="st-secondary" disabled={busy} onClick={changed}>Edit order</button>
      </div>
    </>}
  </>
}

function ReviewedOrder({ data, heading }: { data: Review['review']; heading: React.Ref<HTMLHeadingElement> }) {
  const address = data.shopper?.address
  const answers = Object.entries(data.shopper?.answers ?? {})
  return <div className="st-stack" aria-label="Reviewed order totals">
    <h3 ref={heading} tabIndex={-1}>Review your order</h3>
    <p>{data.customerEmail}</p>
    {address && <address>{address.name}<br />{address.line1}<br />{address.line2 && <>{address.line2}<br /></>}{cityLine(address)} · {address.country}</address>}
    {data.shopper?.note && <p>Order note: {data.shopper.note}</p>}
    {data.shopper?.giftMessage && <p>Gift message: {data.shopper.giftMessage}</p>}
    {data.shopper?.giftReceipt && <p>Gift receipt requested</p>}
    {!!answers.length && <dl className="st-stack">{answers.map(([key, value]) => <div key={key}><dt>{data.shopper?.fieldLabels[key]}</dt><dd>{value}</dd></div>)}</dl>}
    <ul className="st-lines">{data.lines.map(line => <li key={line.sku}><span>{line.name} × {line.quantity}{line.digital && <small className="st-line-detail">Digital download</small>}</span><strong>{money(line.unitCents * line.quantity)}</strong></li>)}</ul>
    <div className="st-row"><span>Product subtotal</span><strong>{money(data.subtotalCents)}</strong></div>
    <div className="st-row"><span>Discount</span><strong>{data.discountCents > 0 ? '−' : ''}{money(data.discountCents)}</strong></div>
    <div className="st-row"><span>{data.shipping.service.name === 'Shipping' ? 'Shipping' : `Shipping · ${data.shipping.service.name}`}</span><strong>{money(data.shippingCents)}</strong></div>
    {data.shipping.estimate && <p className="st-small">Estimated delivery {deliveryEstimateLabel(data.shipping.estimate)}</p>}
    {!data.includedTax && <div className="st-row"><span>Tax · {data.taxStatus === 'calculated' ? 'calculated' : 'no tax recorded'}</span><strong>{money(data.taxCents)}</strong></div>}
    <div className="st-total"><span>Total · {currencyCode}</span><strong>{money(data.payableCents)}</strong></div>
    {data.includedTax && <p className="st-small">{data.includedTax}</p>}
    <p className="st-small">{data.paymentMethod === 'bank_transfer'
      ? 'Transfer instructions appear after you place your order. The shop records receipt before preparing your order.'
      : `Payment opens on Stripe’s secure checkout. ${data.lines.some(line => !line.digital) ? 'Your items are set aside for 35 minutes while you pay. ' : ''}Your order is confirmed after payment is verified.`}</p>
  </div>
}

async function openPayment(cart: Cart, reviewToken: string) {
  const result = await request<{ url: string }>('/api/stall/cart/checkout', { ...cartReference(cart), reviewToken })
  const url = new URL(result.url, location.origin)
  if (!(url.protocol === 'https:' && url.hostname === 'checkout.stripe.com') && !(url.origin === location.origin && url.pathname === '/order')) {
    throw Error('Payment could not open. Contact the shop.')
  }
  location.assign(url.href)
}

function LockedCheckout({ basket, cart, onClosed }: { basket: Basket; cart: Cart; onClosed: (revision: string) => void }) {
  const [uncertain, setUncertain] = useState(false)
  const [action, setAction] = useState<'resume' | 'leave'>()
  const [problem, setProblem] = useState('')
  const busy = !!action || basket.busy
  const token = basket.state?.resumeToken
  async function resume() {
    if (!token || busy) return
    setAction('resume')
    setProblem('')
    try { await openPayment(cart, token) }
    catch (error) {
      const message = errorMessage(error)
      setProblem(message)
      // Once the time to pay has run out, the basket is open again.
      const current = await basket.reload()
      if (!current?.cart?.locked) basket.setProblem(message)
      setAction(undefined)
    }
  }
  async function startAgain() {
    if (busy || !cart.orderId) return
    if (cart.value.paymentMethod === 'bank_transfer') return basket.start()
    setAction('leave')
    setProblem('')
    const status = await leaveCheckout(cart.orderId)
    if (status === 'paid') return
    if (status === 'closed') {
      // Closure already unlocked this basket and retired its old review.
      const current = await basket.reload()
      if (current?.cart?.id === cart.id && !current.cart.locked) onClosed(current.cart.revision)
    } else setUncertain(true)
    setAction(undefined)
  }
  if (cart.orderId && cart.value.paymentMethod === 'store_credit') return <>
    <p>This basket has been paid with store credit.</p>
    <a href={orderPage(cart.orderId)}>View receipt</a>
    <button type="button" className="st-secondary" disabled={busy} onClick={() => void basket.start()}>Start a new basket</button>
  </>
  return <>
    {problem && <Notice error>{problem}</Notice>}
    {token ? <>
      {uncertain ? <UnconfirmedPayment orderId={cart.orderId} /> : <p>
        Checkout has already started for this basket.{' '}
        {cart.orderId && !cart.value.paymentMethod && <a href={orderPage(cart.orderId)}>Check original payment</a>}
      </p>}
      <button type="button" disabled={busy} onClick={() => void resume()}>{cart.value.paymentMethod === 'bank_transfer' ? 'Open bank transfer instructions' : action === 'resume' ? 'Opening Stripe…' : 'Continue to Stripe'}</button>
      {cart.orderId && <button type="button" className="st-secondary" disabled={busy} onClick={() => void startAgain()}>{action === 'leave' ? 'Checking payment…' : 'Start a new basket'}</button>}
    </> : <>
      <p>This saved basket needs a fresh review before payment.</p>
      <button type="button" disabled={basket.busy} onClick={() => void basket.copy(cart)}>Copy items to a new basket</button>
    </>}
  </>
}
