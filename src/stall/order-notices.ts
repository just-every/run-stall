import type { Order, TrackingNotice } from './model'

/** What the managed mail relay answered when it refused a message. Nothing was sent. */
export type MailRefusal = { code: string; reason?: string }
export type NoticeKind = 'confirmation' | 'pickup' | 'tracking'

const stopped = {
 business_mail_recipient_opted_out: { why: 'This person told the shop to stop writing.', next: 'Never write to them again. Answer only if they contact the shop.' },
 business_mail_recipient_did_not_ask: { why: 'This person said they did not ask for the order or code mail they were sent.', next: 'Do not write to them again. A person checks whether the email address on the order is right.' },
}
const later = {
 outside_mail_off: { why: 'The owner has not turned on mail to customers.', next: 'Keep the mail. Once the owner turns on mail to customers, a person sends it from the order.' },
 business_mail_reply_address_forbidden: { why: 'The mail relay does not accept the shop’s reply address.', next: 'The owner fixes the reply address. Then a person sends the mail from the order.' },
}
export const stopCodes = Object.keys(stopped)
export const isStop = (refusal?: MailRefusal) => !!refusal && refusal.code in stopped
/** The owner can clear this one, and then the same mail can go. */
export const canWait = (refusal?: MailRefusal) => refusal?.code === 'business_mail_recipient_forbidden' ? refusal.reason === 'outside_mail_off' : refusal?.code === 'business_mail_reply_address_forbidden'

/** The reason and the next step for one refusal. A code Stall does not know stays readable as itself. */
export function explainRefusal(refusal: MailRefusal) {
 const { code, reason } = refusal
 if (isStop(refusal)) return stopped[code as keyof typeof stopped]
 if (canWait(refusal)) return later[code === 'business_mail_recipient_forbidden' ? 'outside_mail_off' : code as keyof typeof later]
 return { why: `The mail relay refused this mail: ${code}${reason ? ` (${reason})` : ''}.`, next: 'Nothing was sent. The owner looks this code up before anyone tries again.' }
}

type MailedOrder = Pick<Order, 'confirmation' | 'pickup' | 'shipment' | 'erasedAt' | 'customerEmail' | 'trackingMailRestored'> & { status: string }
type Notice = { notice: NoticeKind; status: 'sent' | 'not_sent' | 'unconfirmed' | 'waiting'; at: string; dispatchId?: string; parcel?: string; refusal?: MailRefusal; byAgent?: true; off?: true; tracked?: boolean }
const trackingStatus: Record<TrackingNotice['status'], Notice['status']> = { queued: 'waiting', submitted: 'sent', failed: 'not_sent', uncertain: 'unconfirmed', suppressed: 'not_sent' }

/** Every order mail Stall has recorded, sent or not. */
export function orderNotices(order: MailedOrder): Notice[] {
 const { confirmation, pickup } = order, ready = pickup?.ready
 return [
  ...(confirmation ? [{ notice: 'confirmation' as const, at: confirmation.at, ...(confirmation.refusal ? { refusal: confirmation.refusal } : {}), ...(confirmation.code === 'mail_off' ? { off: true as const } : {}),
   // An older record cannot tell a failed mail from one whose answer was lost.
   status: confirmation.status === 'sent' ? 'sent' as const : confirmation.refusal || confirmation.code ? 'not_sent' as const : 'unconfirmed' as const }] : []),
  ...(ready ? [{ notice: 'pickup' as const, at: ready.at, ...(ready.refusal ? { refusal: ready.refusal } : {}), ...(ready.notice === 'off' ? { off: true as const } : {}),
   status: ready.notice === 'sent' ? 'sent' as const : ['failed', 'off'].includes(ready.notice) ? 'not_sent' as const : 'unconfirmed' as const }] : []),
  ...(order.shipment?.dispatches ?? []).flatMap(({ id, reference, trackingNotice, parcel, tracking }) => trackingNotice ? [{
   notice: 'tracking' as const, at: trackingNotice.at, dispatchId: id, parcel: reference, status: trackingStatus[trackingNotice.status],
   tracked: tracking.some(entry => entry.trackingCode || entry.trackingUrl),
   ...(trackingNotice.refusal ? { refusal: trackingNotice.refusal } : {}),
   ...(trackingNotice.status === 'suppressed' && parcel?.approval.by.startsWith('agent:') ? { byAgent: true as const } : {}),
  }] : []),
 ]
}

/** The mails a person may send now. None of them reached the customer, so sending one cannot repeat it. */
export function sendableNotices(order: MailedOrder) {
 const notices = orderNotices(order)
 if (order.erasedAt || !order.customerEmail || notices.some(entry => isStop(entry.refusal))) return []
 return notices.filter(entry => entry.status === 'not_sent' && (canWait(entry.refusal) || entry.byAgent)
  && (entry.notice !== 'tracking' || ((entry.tracked || !entry.byAgent) && !order.trackingMailRestored))
  && (entry.notice !== 'pickup' || order.status === 'reserved'))
}

/** Parcels Pier holds no tracking for, so Stall wrote to nobody. Their reference is what someone typed, often
 * the carrier and number, so a person reads it and may send it. Stall never does so by itself. */
export function untoldParcels(order: MailedOrder) {
 if (order.erasedAt || !order.customerEmail || order.trackingMailRestored || orderNotices(order).some(entry => isStop(entry.refusal))) return []
 return (order.shipment?.dispatches ?? []).filter(dispatch => !dispatch.trackingNotice && !dispatch.tracking.some(entry => entry.trackingCode || entry.trackingUrl))
}

/** The same record for an agent: what the customer was told, and what happens next when they were not. */
export function noticeView(order: MailedOrder) {
 return orderNotices(order).map(entry => {
  const { notice, status, at, parcel, refusal, byAgent, off, tracked } = entry
  const told = refusal ? explainRefusal(refusal) : byAgent ? { why: 'An agent sent this parcel, and agents do not mail customers.', next: tracked ? 'A person sends the tracking mail from the order.' : 'Pier has no tracking for this parcel yet. A person can send the tracking mail once it has.' }
   : off ? { why: 'This shop runs without outbound mail.', next: 'A person tells the customer another way.' } : null
  return { notice, status, at, ...(parcel ? { parcel } : {}), ...(refusal ? { code: refusal.code, ...(refusal.reason ? { reason: refusal.reason } : {}) } : {}), ...(told ?? {}) }
 })
}
const string = { type: 'string' }
export const noticeSchema = { type: 'array', items: { type: 'object' as const, additionalProperties: false, required: ['notice', 'status', 'at'], properties: {
 notice: { enum: ['confirmation', 'pickup', 'tracking'] }, status: { enum: ['sent', 'not_sent', 'unconfirmed', 'waiting'] }, at: string, parcel: string, code: string, reason: string, why: string, next: string,
} } }
