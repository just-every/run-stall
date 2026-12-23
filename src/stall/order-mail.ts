import type { Bindings } from '../auth.server'
import { operatorMail } from '../mail.server.mjs'
import { digest } from './access'
import { readOrder, saveOrder } from './store'
import { shopName } from './storefront-brand'
import { inShopCurrency, money, namesCountry } from './market'
import { includedTaxLine } from './included-tax'
import { orderSums } from './order-sums'
import { learnRefusal } from './customers/stops'
import { isStop, stopCodes, type MailRefusal } from './order-notices'
import { type Actor, type Line, type Order, type PierDispatch, type TrackingNotice } from './model'

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`)
const plainHtml = (text: string) => `<pre style="font:inherit;white-space:pre-wrap">${text.replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`)}</pre>`
export const lineDetail = (line: Line, currency: string) => [...(line.variant ? [Object.entries(line.variant).map(([name, value]) => `${name}: ${value}`).join(', ')] : []),
 ...(line.personalization ?? []).map(answer => `${answer.label}: ${answer.value}${answer.addOnCents ? ` (+${money(answer.addOnCents, currency)} each)` : ''}`)]
/** One plain-text confirmation once payment is verified. Durable outbox, delivery and bounce evidence belong to MAIL-001. */
export function confirmationText(order: Order) {
 const { shippingCents, discountCents } = orderSums(order), tax = order.includedTax
 const amount = (cents: number) => money(cents, order.currency)
 // "$" alone reads as Australian dollars to an Australian buyer.
 const named = namesCountry && order.currency === 'usd' && inShopCurrency(order) ? ' USD' : ''
 return [shopName === 'Stall' ? 'Thank you. Your payment is confirmed.' : `Thank you for shopping with ${shopName}. Your payment is confirmed.`, '', ...order.lines.flatMap(line => [`${line.quantity} × ${line.name} — ${amount(line.quantity * line.unitCents)}`, ...lineDetail(line, order.currency).map(detail => `   ${detail}`)]),
  '', `Shipping: ${amount(shippingCents)}`, ...(discountCents ? [`Discount: ${amount(-discountCents)}`] : []), ...(order.tax?.taxCents ? [`Sales tax: ${amount(order.tax.taxCents)}`] : []), `Total: ${amount(order.totalCents)}${named}`,
  ...(tax ? [includedTaxLine(tax, order.totalCents, amount), `${shopName}, ${tax.number}`] : []),
  ...(order.payment?.source==='store_credit' ? [`Paid with store credit: ${amount(order.totalCents)}`, `Store credit remaining after purchase: ${amount(order.payment.remainingCreditCents)}`] : [])].join('\n')
}
/** What an earlier order mail to this mailbox was told, when that was to stop. The quotes keep a customer's own text from matching. */
async function priorStop(env: Bindings, email: string): Promise<MailRefusal | undefined> {
 for (const code of stopCodes) {
  if (await env.DB.prepare("SELECT 1 FROM st_orders WHERE lower(json_extract(value_json,'$.customerEmail'))=? AND instr(value_json,?)>0 LIMIT 1").bind(email.toLowerCase(), `"refusal":{"code":"${code}"`).first()) return { code }
 }
}
type OrderMessage = { deliveryId: string; subject: string; text: string; html: string }
/** One order mail to the customer. A mailbox that said stop is not written to again. */
async function deliver(env: Bindings, order: Order, message: OrderMessage) {
 const sender = operatorMail(env)
 if (!sender || !env.MAIL_FROM || !order.customerEmail) return { status: 'rejected' as const, refusal: undefined }
 const refusal = await priorStop(env, order.customerEmail)
 if (refusal) return { status: 'rejected' as const, refusal }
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
export async function sendConfirmation(env: Bindings, order: Order): Promise<Order> {
 if (order.confirmation?.status === 'sent' || order.erasedAt || !order.customerEmail) return order
 let status: 'sent' | 'failed' = 'failed', off = false, refusal: MailRefusal | undefined
 try {
  const sender = operatorMail(env)
  if (!sender && env.MAIL_PROVIDER === 'none') off = true
  if (sender && env.MAIL_FROM) {
   const text = confirmationText(order), html = `<pre style="font:inherit;white-space:pre-wrap">${escapeHtml(text)}</pre>`
   const result = await deliver(env, order, { deliveryId: `stall-confirmation-${order.id}`, subject: shopName === 'Stall' ? 'Your order is confirmed' : `Your ${shopName} order is confirmed`, text, html })
   if (result.status === 'accepted') status = 'sent'
   off = result.status === 'development'
   refusal = result.refusal
  }
 } catch { /* The order stays paid; the recorded status shows the notice did not go out. */ }
 try { return await saveOrder(env, { ...order, confirmation: { status, at: new Date().toISOString(), ...(off ? { code: 'mail_off' as const } : {}), ...(refusal ? { refusal } : {}) } }, status === 'sent' ? 'confirmation.sent' : 'confirmation.failed', undefined, order.bankTransfer?'system':'stripe') }
 catch { return readOrder(env.DB, order.id) }
}

function trackingMessage(dispatch: PierDispatch, order: Order) {
 const heading = `Your shipment ${dispatch.reference}${order.movedFrom?.recordId ? ` for order ${order.movedFrom.recordId}` : ''} is on its way.`
 const parcels = dispatch.tracking.filter(parcel => parcel.trackingCode || parcel.trackingUrl).map(parcel => ({
  label: `${parcel.carton === undefined ? 'Tracking' : `Carton ${parcel.carton}`}${parcel.trackingCode ? `: ${parcel.trackingCode}` : ''}`,
  url: parcel.trackingUrl,
 }))
 return {
  subject: 'Track your shipment',
  text: [heading, '', ...parcels.map(({ label, url }) => url ? `${label} — ${url}` : label)].join('\n'),
  html: `<p>${escapeHtml(heading)}</p><ul>${parcels.map(({ label, url }) => `<li>${escapeHtml(label)}${url ? ` · <a href="${escapeHtml(url)}">Track shipment</a>` : ''}</li>`).join('')}</ul>`,
 }
}

async function changeTrackingNotice(env: Bindings, order: Order, dispatchId: string, from: TrackingNotice['status'], notice: TrackingNotice, actor?: Actor) {
 for (let attempt = 0; attempt < 3; attempt++) {
  const shipment = order.shipment
  const dispatch = shipment?.dispatches?.find(record => record.id === dispatchId)
  if (!shipment || dispatch?.trackingNotice?.status !== from) break
  if (['queued', 'suppressed', 'failed'].includes(from) && (order.trackingMailRestored || order.erasedAt || !order.customerEmail || !dispatch.tracking.some(t => t.trackingCode || t.trackingUrl))) break
  const dispatches = shipment.dispatches!.map(record => record.id === dispatchId ? { ...record, trackingNotice: notice } : record)
  try {
   return { order: await saveOrder(env, { ...order, shipment: { ...shipment, dispatches } }, `shipment.tracking-email-${notice.status}`, actor, 'mail'), changed: true }
  } catch (error) {
   const latest = await readOrder(env.DB, order.id)
   if (latest.revision === order.revision) throw error
   order = latest
  }
 }
 return { order, changed: false }
}

/** The revision-checked claim commits before sending. An interrupted or
 * uncertain attempt stays visible and a later reconciliation cannot send it again. */
export async function sendTrackingNotices(env: Bindings, order: Order, actor?: Actor): Promise<Order> {
 if (actor?.agent || order.trackingMailRestored || order.erasedAt || !order.customerEmail) return order
 const queued = order.shipment?.dispatches?.filter(dispatch => dispatch.trackingNotice?.status === 'queued')
 if (!queued?.length) return order
 if (!operatorMail(env) || !env.MAIL_FROM) return order
 for (const dispatch of queued) order = await sendTracking(env, order, dispatch.id, 'queued', actor)
 return order
}

/** Claim one parcel's tracking mail, then send it once. */
export async function sendTracking(env: Bindings, order: Order, dispatchId: string, from: TrackingNotice['status'], actor?: Actor): Promise<Order> {
 const deliveryId = `stall-tracking-${await digest(JSON.stringify([order.id, dispatchId]))}`
 const claim = await changeTrackingNotice(env, order, dispatchId, from, { status: 'uncertain', at: new Date().toISOString() }, actor)
 order = claim.order
 if (!claim.changed) return order
 const current = order.shipment!.dispatches!.find(record => record.id === dispatchId)!
 let result: Awaited<ReturnType<typeof deliver>> & { providerMessageId?: string | null }
 try { result = await deliver(env, order, { deliveryId, ...trackingMessage(current, order) }) } catch { return order }
 if (result.status === 'uncertain') return order
 const status = result.status === 'accepted' ? 'submitted' : result.status === 'development' ? 'suppressed' : 'failed'
 const notice = { status, at: new Date().toISOString(), ...(result.providerMessageId ? { providerMessageId: result.providerMessageId } : {}), ...(result.refusal ? { refusal: result.refusal } : {}) } as const
 // The result belongs to the already-authorized attempt, even if its operator has since signed out.
 return (await changeTrackingNotice(env, order, dispatchId, 'uncertain', notice)).order
}
