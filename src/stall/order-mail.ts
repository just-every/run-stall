import type { Bindings } from '../auth.server'
import { operatorMail } from '../mail.server.mjs'
import { digest, systemAudit } from './access'
import { orderNumber } from './source-orders'
import { exactRevision, readOrder, saveOrder } from './store'
import { shopName } from './storefront-brand'
import { cityLine, inShopCurrency, money, namesCountry } from './market'
import { includedTaxLine } from './included-tax'
import { orderSums } from './order-sums'
import { learnRefusal } from './customers/stops'
import { canTell, didNotAsk, isStale, isStop, type MailRefusal } from './order-notices'
import { addressChoice, addressDiffers, addressLine, addressUndecided } from './address-change'
import { openTaxForPerson } from './tax/open-tax'
import { asksPierAgain, physicalLines, shortageDraft, type Actor, type Line, type Order, type PierDispatch, type TrackingNotice } from './model'

export const escapeHtml = (text: string) => text.replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`)
export const plainHtml = (text: string) => `<pre style="font:inherit;white-space:pre-wrap">${escapeHtml(text)}</pre>`
export const lineDetail = (line: Line, currency: string) => [...(line.variant ? [Object.entries(line.variant).map(([name, value]) => `${name}: ${value}`).join(', ')] : []),
 ...(line.personalization ?? []).map(answer => `${answer.label}: ${answer.value}${answer.addOnCents ? ` (+${money(answer.addOnCents, currency)} each)` : ''}`)]
/** One plain-text confirmation once payment is verified. Durable outbox, delivery and bounce evidence belong to MAIL-001. */
export function confirmationText(order: Order) {
 const { shippingCents, discountCents } = orderSums(order), tax = order.includedTax
 const amount = (cents: number) => money(cents, order.currency)
 // "$" alone reads as Australian dollars to an Australian buyer.
 const named = namesCountry && order.currency === 'usd' && inShopCurrency(order) ? ' USD' : ''
 // The first moment a customer sees a mistyped address while the shop can still correct it.
 const to = ['pickup', 'digital'].includes(order.shipping?.service.kind ?? '') ? undefined : order.shippingDetails
 return [shopName === 'Stall' ? 'Thank you. Your payment is confirmed.' : `Thank you for shopping with ${shopName}. Your payment is confirmed.`, '', ...order.lines.flatMap(line => [`${line.quantity} × ${line.name} — ${amount(line.quantity * line.unitCents)}`, ...lineDetail(line, order.currency).map(detail => `   ${detail}`)]),
  '', `Shipping: ${amount(shippingCents)}`, ...(discountCents ? [`Discount: ${amount(-discountCents)}`] : []), ...(order.tax?.taxCents ? [`Sales tax: ${amount(order.tax.taxCents)}`] : []), `Total: ${amount(order.totalCents)}${named}`,
  ...(tax ? [includedTaxLine(tax, order.totalCents, amount), `${shopName}, ${tax.number}`] : []),
  ...(order.payment?.source==='store_credit' ? [`Paid with store credit: ${amount(order.totalCents)}`, `Store credit remaining after purchase: ${amount(order.payment.remainingCreditCents)}`] : []),
  ...(to ? ['', `Going to: ${[to.name, to.address.line1, to.address.line2, cityLine(to.address)].filter(Boolean).join(', ')}`, 'Is that wrong? Write to us before it is sent.',
   ...(addressDiffers(order) ? ['The postal code is not the one you checked out with, so the shop may write to you before it sends the parcel.'] : [])] : [])].join('\n')
}
/** A guest has no account to look in. This is how they name the order and reach the shop about it. */
export const helpText = (env: Bindings, order: Order) => `Order: ${order.id.slice(0, 8)}\nSee it, or ask to cancel, return or exchange: ${env.AUTH_ORIGIN}/order\nQuestions? Write to us: ${env.AUTH_ORIGIN}/shop/contact`
/** How to pay a bank transfer order, sent once when it is placed: the page with the details is easily closed before the
 * money is sent. Anyone can type this address, so the mail repeats no words of the buyer. */
export async function sendTransferInstructions(env: Bindings, order: Order, instructions: string, page: string) {
 let outcome: 'sent' | 'not-sent' | 'uncertain' = 'uncertain'
 try {
  const total = `${money(order.totalCents, order.currency)} ${order.currency.toUpperCase()}`
  const text = [`Your order at ${shopName} is waiting for your bank transfer.`, '', ...order.lines.map(line => `${line.quantity} × ${line.name}`), '',
   `Amount: ${total}`, `Reference: ${orderNumber(order)}`, '', instructions, '', `This order: ${page}`, '', helpText(env, order)].join('\n')
  const { status } = await deliver(env, order, { deliveryId: `stall-bank-transfer-${order.id}`, subject: `How to pay for your ${shopName} order`, text, html: plainHtml(text) })
  if (status !== 'uncertain') outcome = status === 'accepted' ? 'sent' : 'not-sent'
 } catch { /* The order stands and its page shows the same details. */ }
 await systemAudit(env.DB, order.id, `bank-transfer.instructions-${outcome}`, 'system').run()
}
/** Whether an earlier order mail to this mailbox was one its reader did not ask for. The quotes keep a customer's own text from matching. */
const wrongMailbox = (env: Bindings, email: string) =>
 env.DB.prepare("SELECT 1 FROM st_orders WHERE lower(json_extract(value_json,'$.customerEmail'))=? AND instr(value_json,?)>0 LIMIT 1").bind(email.toLowerCase(), `"refusal":{"code":"${didNotAsk}"`).first()
type OrderMessage = { deliveryId: string; subject: string; text: string; html: string }
/** One order mail to the customer. A buyer who wants no letters still gets it; a person who never asked for order mail does not. */
export async function deliver(env: Bindings, order: Order, message: OrderMessage) {
 const sender = operatorMail(env)
 if (!sender || !env.MAIL_FROM || !order.customerEmail) return { status: 'rejected' as const, refusal: undefined }
 if (await wrongMailbox(env, order.customerEmail)) return { status: 'rejected' as const, refusal: { code: didNotAsk } as MailRefusal }
 const result = await sender.send({ ...message, kind: 'transactional', from: env.MAIL_FROM, to: [order.customerEmail], headers: { 'Auto-Submitted': 'auto-generated' } })
 // The refusal also holds back letters. The outcome of this mail stands even if that cannot be recorded, and the relay is asked again before each letter.
 if (isStop(result.refusal)) await learnRefusal(env, order.customerEmail).catch(() => {})
 return result
}

type PickupNotice = { notice: 'sent' | 'failed' | 'uncertain' | 'off'; refusal?: MailRefusal }
/** The successful ready transition owns this attempt. Uncertain sends stay visible on the desk. */
export async function sendPickupReady(env: Bindings, order: Order): Promise<PickupNotice> {
 try {
  const sender = operatorMail(env)
  if (!sender && env.MAIL_PROVIDER === 'none') return { notice: 'off' }
  const place = order.shipping?.place
  if (!sender || !env.MAIL_FROM || !order.customerEmail || order.erasedAt || !place) return { notice: 'failed' }
  const text = [
   'Your order is ready for pickup.', '', place.name, place.address,
   place.hours && `Hours: ${place.hours}`, place.instructions && `Pickup instructions: ${place.instructions}`,
   '', `Order: ${order.id}`,
  ].filter(entry => entry !== undefined).join('\n')
  const result = await deliver(env, order, { deliveryId: `stall-pickup-ready-${order.id}`, subject: 'Your order is ready for pickup', text, html: plainHtml(text) })
  if (result.status === 'accepted') return { notice: 'sent' }
  // A shop on the owner's computer sends no mail, so the customer was not told.
  if (result.status === 'development') return { notice: 'off' }
  return result.status === 'uncertain' ? { notice: 'uncertain' } : { notice: 'failed', ...(result.refusal ? { refusal: result.refusal } : {}) }
 } catch {
  return { notice: 'uncertain' }
 }
}
type Confirmation = NonNullable<Order['confirmation']>
/** Only a mail that certainly did not go out may go now. An older plain `failed` can hide a lost answer. */
const confirmationDue = ({ confirmation, erasedAt, customerEmail }: Order) =>
 !erasedAt && !!customerEmail && (!confirmation || confirmation.status === 'failed' && !!(confirmation.code || confirmation.refusal))
/** Saves on the order as it is now. `saved` is false once `applies` no longer holds for it, or when the record cannot be written. */
async function saveConfirmation(env: Bindings, order: Order, applies: (order: Order) => boolean, confirmation: Confirmation) {
 for (let attempt = 0; attempt < 3 && applies(order); attempt++) {
  try { return { order: await saveOrder(env, { ...order, confirmation }, `confirmation.${confirmation.status}`, undefined, order.bankTransfer ? 'system' : 'stripe'), saved: true } }
  catch { order = await readOrder(env.DB, order.id) }
 }
 return { order, saved: false }
}
/** The claim commits before sending. A lost answer, or a result that could not be saved, leaves it uncertain and it is not sent again. */
export async function sendConfirmation(env: Bindings, order: Order): Promise<Order> {
 if (!confirmationDue(order)) return order
 const now = () => new Date().toISOString()
 if (!operatorMail(env) || !env.MAIL_FROM)
  return (await saveConfirmation(env, order, confirmationDue, { status: 'failed', at: now(), code: env.MAIL_PROVIDER === 'none' ? 'mail_off' : 'not_sent' })).order
 const claimed: Confirmation = { status: 'uncertain', at: now() }, claim = await saveConfirmation(env, order, confirmationDue, claimed)
 order = claim.order
 if (!claim.saved) return order
 const mine = ({ confirmation }: Order) => confirmation?.status === 'uncertain' && confirmation.at === claimed.at
 const unanswered = async () => (await saveConfirmation(env, order, mine, { ...claimed, unanswered: true })).order
 let result: Awaited<ReturnType<typeof deliver>>
 try {
  const text = `${confirmationText(order)}\n\n${helpText(env, order)}`
  result = await deliver(env, order, { deliveryId: `stall-confirmation-${order.id}`, subject: shopName === 'Stall' ? 'Your order is confirmed' : `Your ${shopName} order is confirmed`, text, html: plainHtml(text) })
 } catch { return unanswered() }
 if (result.status === 'uncertain') return unanswered()
 return (await saveConfirmation(env, order, mine, result.status === 'accepted' ? { status: 'sent', at: now() }
  : { status: 'failed', at: now(), ...(result.refusal ? { refusal: result.refusal } : { code: result.status === 'development' ? 'mail_off' : 'not_sent' }) })).order
}

/** Tells the owner that a paid order came in and whether its stock is set aside. The caller has just recorded the first
 * payment, so this runs once per order. The desk shows the order either way. `mail` names the later mail about
 * an order that turned out to be short once Pier answered. */
export async function tellOwner(env: Bindings, orderId: string, mail: 'stall-new-order' | 'stall-short-order' = 'stall-new-order') {
 try {
  const sender = operatorMail(env), order = await readOrder(env.DB, orderId)
  if (!sender || !env.MAIL_FROM || order.erasedAt) return
  const physical = physicalLines(order.lines).length > 0, total = money(order.totalCents, order.currency)
  const short = order.status === 'shortfall', open = physical && order.status === 'paid' && !order.pickup
  const refund = order.refunds.find(shortageDraft), address = addressUndecided(order)
  const text = [
   ...(order.analyticsExcluded === 'test' ? ['This is a test payment. No money moved.', ''] : []),
   ...order.lines.flatMap(line => [`${line.quantity} × ${line.name}`, ...lineDetail(line, order.currency).map(detail => `   ${detail}`)]),
   '', `Total: ${total}`, `Order: ${orderNumber(order)}`,
   ...(order.shopper?.note || order.shopper?.giftMessage || order.shopper?.giftReceipt ? ['', 'The customer left a note or gift wish. Read it on the order or the packing slip before the parcel goes.'] : []),
   ...(short ? ['', 'There is not enough stock for this order. It is paid, so decide what to do before you promise a delivery.',
    ...(refund ? [`A refund of ${money(refund.amountCents, order.currency)} is ready on the order. No money goes back until you approve it.`] : [])] : []),
   ...(order.taxOpen ? ['', `Do not send it yet. Stripe does not hold its sales tax. ${openTaxForPerson.includes(order.taxOpen.code) ? order.taxOpen.message : 'The shop asks Stripe again by itself and sets the stock aside after that.'}`] : open ? ['', asksPierAgain(order) ? 'Its stock is not set aside in Pier yet. The shop does not sell these pieces to anyone else, and it asks Pier again every minute.' : 'Its stock is not set aside yet. Open the order and select Reconcile.'] : []),
   ...(address ? ['', `Do not send it yet. ${addressLine(order)} ${addressChoice}`] : []),
   '', `Open your shop desk: ${env.AUTH_ORIGIN}/app`,
  ].join('\n')
  await sender.send({ deliveryId: `${mail}-${order.id}`, kind: 'transactional', from: env.MAIL_FROM, to: [env.OWNER_EMAIL], subject: `${short ? 'New order, not enough stock' : address ? 'New order, check the address' : 'New order'}: ${total}`, text, html: plainHtml(text), headers: { 'Auto-Submitted': 'auto-generated' } })
 } catch { /* The paid order stays in the desk. */ }
}

/** What one parcel brings, when stock recorded its lines: an order can arrive in several. */
const parcelItems = (dispatch: PierDispatch, order: Order) => (dispatch.lines ?? []).flatMap(({ itemId, quantity }) => {
 const line = order.lines.find(entry => entry.itemId === itemId)
 return line ? [`${Number(quantity)} × ${line.name}`] : []
})

function trackingMessage(env: Bindings, dispatch: PierDispatch, order: Order) {
 const items = parcelItems(dispatch, order), help = helpText(env, order)
 const heading = `Your shipment ${dispatch.reference}${order.movedFrom?.recordId ? ` for order ${order.movedFrom.recordId}` : ''} is on its way.`
 const parcels = dispatch.tracking.filter(parcel => parcel.trackingCode || parcel.trackingUrl).map(parcel => ({
  label: `${parcel.carton === undefined ? 'Tracking' : `Carton ${parcel.carton}`}${parcel.trackingCode ? `: ${parcel.trackingCode}` : ''}`,
  url: parcel.trackingUrl,
 }))
 const opening = [heading, ...(items.length ? ['', ...items] : [])].join('\n')
 if (!parcels.length) { const text = `${opening}\n\n${help}`; return { subject: 'Your order is on its way', text, html: plainHtml(text) } }
 return {
  subject: 'Track your shipment',
  text: [opening, '', ...parcels.map(({ label, url }) => url ? `${label} — ${url}` : label), '', help].join('\n'),
  html: `${plainHtml(opening)}<ul>${parcels.map(({ label, url }) => `<li>${escapeHtml(label)}${url ? ` · <a href="${escapeHtml(url)}">Track shipment</a>` : ''}</li>`).join('')}</ul>${plainHtml(help)}`,
 }
}

/** A manual send belongs to the exact order the person reviewed. Only queued work and
 * recording the result of a claimed send may continue on a newer order. */
export async function orderAfterMailConflict(env: Bindings, order: Order, from: TrackingNotice['status'] | undefined, error: unknown) {
 const latest = await readOrder(env.DB, order.id)
 if (latest.revision === order.revision) throw error
 if (from !== 'queued' && from !== 'uncertain') exactRevision(latest, order)
 return latest
}

async function changeTrackingNotice(env: Bindings, order: Order, dispatchId: string, from: TrackingNotice['status'] | undefined, notice: TrackingNotice, actor?: Actor) {
 for (let attempt = 0; attempt < 3; attempt++) {
  const shipment = order.shipment
  const dispatch = shipment?.dispatches?.find(record => record.id === dispatchId)
  if (!shipment || dispatch?.trackingNotice?.status !== from) break
  if (!dispatch || from !== 'uncertain' && (order.trackingMailRestored || order.erasedAt || !order.customerEmail || !canTell(dispatch))) break
  const dispatches = shipment.dispatches!.map(record => record.id === dispatchId ? { ...record, trackingNotice: notice } : record)
  try {
   return { order: await saveOrder(env, { ...order, shipment: { ...shipment, dispatches } }, `shipment.tracking-email-${notice.status}`, actor, 'mail'), changed: true }
  } catch (error) {
   order = await orderAfterMailConflict(env, order, from, error)
  }
 }
 return { order, changed: false }
}

/** The revision-checked claim commits before sending. An interrupted or
 * uncertain attempt stays visible and a later reconciliation cannot send it again. */
export async function sendTrackingNotices(env: Bindings, order: Order, actor?: Actor): Promise<Order> {
 if (actor?.agent || order.trackingMailRestored || order.erasedAt || !order.customerEmail) return order
 const queued = order.shipment?.dispatches?.filter(({ trackingNotice }) => trackingNotice?.status === 'queued' && !isStale(trackingNotice))
 if (!queued?.length) return order
 if (!operatorMail(env) || !env.MAIL_FROM) return order
 for (const dispatch of queued) order = await sendTracking(env, order, dispatch.id, 'queued', actor)
 return order
}

/** Claim one parcel's tracking mail, then send it once. */
export async function sendTracking(env: Bindings, order: Order, dispatchId: string, from: TrackingNotice['status'] | undefined, actor?: Actor): Promise<Order> {
 const deliveryId = `stall-tracking-${await digest(JSON.stringify([order.id, dispatchId]))}`
 const claim = await changeTrackingNotice(env, order, dispatchId, from, { status: 'uncertain', at: new Date().toISOString() }, actor)
 order = claim.order
 if (!claim.changed) return order
 const current = order.shipment!.dispatches!.find(record => record.id === dispatchId)!
 let result: Awaited<ReturnType<typeof deliver>> & { providerMessageId?: string | null }
 const unanswered = () => changeTrackingNotice(env, order, dispatchId, 'uncertain', { status: 'uncertain', at: new Date().toISOString(), unanswered: true }).then(saved => saved.order, () => order)
 try { result = await deliver(env, order, { deliveryId, ...trackingMessage(env, current, order) }) } catch { return unanswered() }
 if (result.status === 'uncertain') return unanswered()
 const status = result.status === 'accepted' ? 'submitted' : result.status === 'development' ? 'suppressed' : 'failed'
 const notice = { status, at: new Date().toISOString(), ...(result.providerMessageId ? { providerMessageId: result.providerMessageId } : {}), ...(result.refusal ? { refusal: result.refusal } : {}) } as const
 // The result belongs to the already-authorized attempt, even if its operator has since signed out.
 return (await changeTrackingNotice(env, order, dispatchId, 'uncertain', notice)).order
}
