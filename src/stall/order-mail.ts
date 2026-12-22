import type { Bindings } from '../auth.server'
import { operatorMail } from '../mail.server.mjs'
import { digest } from './access'
import { readOrder, saveOrder } from './store'
import { shopName } from './storefront-brand'
import { shopCurrency, type Actor, type Line, type Order, type PierDispatch, type TrackingNotice } from './model'

export const usd = (cents: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: shopCurrency.toUpperCase() }).format(cents / 100)
const escapeHtml = (text: string) => text.replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`)
const plainHtml = (text: string) => `<pre style="font:inherit;white-space:pre-wrap">${text.replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`)}</pre>`
export const lineDetail = (line: Line) => [...(line.variant ? [Object.entries(line.variant).map(([name, value]) => `${name}: ${value}`).join(', ')] : []),
 ...(line.personalization ?? []).map(answer => `${answer.label}: ${answer.value}${answer.addOnCents ? ` (+${usd(answer.addOnCents)} each)` : ''}`)]
/** One plain-text confirmation once payment is verified. Durable outbox, delivery and bounce evidence belong to MAIL-001. */
export function confirmationText(order: Order) {
 const promotion=order.bankTransfer?order.promotion:undefined
 const shippingCents=(order.shippingCents??0)+(promotion?.shippingDiscountCents??0)
 return [shopName === 'Stall' ? 'Thank you. Your payment is confirmed.' : `Thank you for shopping with ${shopName}. Your payment is confirmed.`, '', ...order.lines.flatMap(line => [`${line.quantity} × ${line.name} — ${usd(line.quantity * line.unitCents)}`, ...lineDetail(line).map(detail => `   ${detail}`)]),
  '', `Shipping: ${usd(shippingCents)}`, ...(promotion?[`Discount: ${usd(-promotion.discountCents)}`]:[]), `Total: ${usd(order.totalCents)}`,
  ...(order.payment?.source==='store_credit' ? [`Paid with store credit: ${usd(order.totalCents)}`, `Store credit remaining after purchase: ${usd(order.payment.remainingCreditCents)}`] : [])].join('\n')
}
/** The successful ready transition owns this attempt. Uncertain sends stay visible on the desk. */
export async function sendPickupReady(env: Bindings, order: Order) {
 try {
  const sender = operatorMail(env)
  if (!sender && env.MAIL_PROVIDER === 'none') return 'off'
  const place = order.shipping?.place
  if (!sender || !env.MAIL_FROM || !order.customerEmail || order.erasedAt || !place) return 'failed'
  const text = [
   'Your order is ready for pickup.', '', place.name, place.address,
   place.hours && `Hours: ${place.hours}`, place.instructions && `Pickup instructions: ${place.instructions}`,
   '', `Order: ${order.id}`,
  ].filter(entry => entry !== undefined).join('\n')
  const result = await sender.send({ deliveryId: `stall-pickup-ready-${order.id}`, from: env.MAIL_FROM, to: [order.customerEmail], subject: 'Your order is ready for pickup', text, html: plainHtml(text), headers: { 'Auto-Submitted': 'auto-generated' } })
  if (result.status === 'accepted' || result.status === 'development') return 'sent'
  return result.status === 'uncertain' ? 'uncertain' : 'failed'
 } catch {
  return 'uncertain'
 }
}
export async function sendConfirmation(env: Bindings, order: Order): Promise<Order> {
 if (order.confirmation?.status === 'sent' || order.erasedAt || !order.customerEmail) return order
 let status: 'sent' | 'failed' = 'failed', off = false
 try {
  const sender = operatorMail(env)
  if (!sender && env.MAIL_PROVIDER === 'none') off = true
  if (sender && env.MAIL_FROM) {
   const text = confirmationText(order), html = `<pre style="font:inherit;white-space:pre-wrap">${escapeHtml(text)}</pre>`
   const result = await sender.send({ deliveryId: `stall-confirmation-${order.id}`, from: env.MAIL_FROM, to: [order.customerEmail], subject: shopName === 'Stall' ? 'Your order is confirmed' : `Your ${shopName} order is confirmed`, text, html, headers: { 'Auto-Submitted': 'auto-generated' } })
   if (result.status === 'accepted' || result.status === 'development') status = 'sent'
  }
 } catch { /* The order stays paid; the recorded status shows the notice did not go out. */ }
 try { return await saveOrder(env, { ...order, confirmation: { status, at: new Date().toISOString(), ...(off ? { code: 'mail_off' as const } : {}) } }, status === 'sent' ? 'confirmation.sent' : 'confirmation.failed', undefined, order.bankTransfer?'system':'stripe') }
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
  if (from === 'queued' && (order.trackingMailRestored || order.erasedAt || !order.customerEmail || !dispatch.tracking.some(t => t.trackingCode || t.trackingUrl))) break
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
 const sender = operatorMail(env), from = env.MAIL_FROM
 if (!sender || !from) return order
 for (const dispatch of queued) {
  const deliveryId = `stall-tracking-${await digest(JSON.stringify([order.id, dispatch.id]))}`
  const claim = await changeTrackingNotice(env, order, dispatch.id, 'queued', { status: 'uncertain', at: new Date().toISOString() }, actor)
  order = claim.order
  if (!claim.changed) continue
  const current = order.shipment!.dispatches!.find(record => record.id === dispatch.id)!
  let result: Awaited<ReturnType<typeof sender.send>>
  try {
   result = await sender.send({ deliveryId, from, to: [order.customerEmail!], ...trackingMessage(current, order), headers: { 'Auto-Submitted': 'auto-generated' } })
  } catch { continue }
  if (result.status === 'uncertain') continue
  const status = result.status === 'accepted' ? 'submitted' : result.status === 'development' ? 'suppressed' : 'failed'
  const notice = { status, at: new Date().toISOString(), ...(result.providerMessageId ? { providerMessageId: result.providerMessageId } : {}) } as const
  // The result belongs to the already-authorized attempt, even if its operator has since signed out.
  order = (await changeTrackingNotice(env, order, dispatch.id, 'uncertain', notice)).order
 }
 return order
}
