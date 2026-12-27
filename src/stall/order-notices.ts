import { canceledOrder, sentByAgent, type CustomerNotice, type MailCheck, type Order, type PierDispatch, type TrackingNotice } from './model'

/** What the managed mail relay answered when it refused a message. Nothing was sent. */
export type MailRefusal = { code: string; reason?: string }
export type NoticeKind = MailCheck['notice']
export const mailNames: Record<NoticeKind, string> = { confirmation: 'confirmation email', pickup: 'ready-for-pickup email', tracking: 'tracking email', refund: 'refund email', cancellation: 'cancellation email', return: 'accepted-return email', refund_failed: 'failed-refund email' }

/** This person wants no letters. They still paid for their order, so its mail goes. */
const optedOut = 'business_mail_recipient_opted_out'
/** This person may not be the buyer at all, so order mail ends too. */
export const didNotAsk = 'business_mail_recipient_did_not_ask'
const stopped = {
 [optedOut]: { why: 'This person told the company to stop writing, and the mail relay refused this mail.', next: 'Mail about their own order may still go: a person sends it from the order. Send them no letters.' },
 [didNotAsk]: { why: 'This person said they did not ask for the order or code mail they were sent.', next: 'Do not write to them again. A person checks whether the email address on the order is right.' },
}
const later = {
 outside_mail_off: { why: 'The owner has not turned on mail to customers.', next: 'Keep the mail. Once the owner turns on mail to customers, a person sends it from the order.' },
 business_mail_reply_address_forbidden: { why: 'The mail relay does not accept the shop’s reply address.', next: 'The owner fixes the reply address. Then a person sends the mail from the order.' },
}
/** The mail service may have taken this mail: its answer was lost, or the result could not be saved. */
const unclear = { why: 'This mail may have been sent: its result is not known.', next: 'Do not send it again. Look at this order and at the sent messages in the mail service, and tell the owner. A person closes it on the order.' }
/** The mail service gave no reason and took nothing, for example because it was asked too often. */
export const untaken = { why: 'The mail service did not take this mail, so the customer does not have it.', next: 'A person sends it from the order.' }
/** Either answer ends letters, such as a basket reminder. */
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

type MailedOrder = Pick<Order, 'confirmation' | 'pickup' | 'shipment' | 'erasedAt' | 'customerEmail' | 'trackingMailRestored' | 'customerNotices' | 'refunds'> & { status: string }
type Notice = { notice: NoticeKind; status: 'sent' | 'not_sent' | 'unconfirmed' | 'waiting'; at: string; dispatchId?: string; noticeId?: string; parcel?: string; refusal?: MailRefusal; byAgent?: true; byHand?: true; untaken?: true; unanswered?: true; off?: true; restored?: true; tracked?: boolean; tellable?: boolean; typed?: true }
const trackingStatus: Record<TrackingNotice['status'], Notice['status']> = { queued: 'waiting', submitted: 'sent', failed: 'not_sent', uncertain: 'unconfirmed', suppressed: 'not_sent' }

/** Whether a mail about this parcel has something to say: Pier's tracking, or the reference of a
 * parcel a person sent themselves. A label bought at the counter never gets a tracking code in Pier. */
export const isTracked = ({ tracking }: Pick<PierDispatch, 'tracking'>) => tracking.some(entry => entry.trackingCode || entry.trackingUrl)
export const canTell = (dispatch: PierDispatch) => isTracked(dispatch) || (!!dispatch.parcel && !sentByAgent(dispatch))

/** A tracking mail waits while customer mail is off. After three days the parcel is no news, so turning mail on later
 * does not announce every old one at once. */
export const newsSince = () => new Date(Date.now() - 3 * 86_400_000).toISOString()
export const isStale = (notice: Pick<TrackingNotice, 'status' | 'at'>) => notice.status === 'queued' && notice.at < newsSince()

/** Every order mail Stall has recorded, sent or not. */
export function orderNotices(order: MailedOrder): Notice[] {
 const { confirmation, pickup } = order, ready = pickup?.ready
 return [
  ...(confirmation ? [{ notice: 'confirmation' as const, at: confirmation.at, ...(confirmation.unanswered ? { unanswered: true as const } : {}), ...(confirmation.refusal ? { refusal: confirmation.refusal } : {}), ...(confirmation.code === 'mail_off' ? { off: true as const } : {}), ...(confirmation.code === 'not_sent' && !confirmation.refusal ? { untaken: true as const } : {}),
   // An older record cannot tell a failed mail from one whose answer was lost.
   status: confirmation.status === 'sent' ? 'sent' as const : confirmation.refusal || confirmation.code ? 'not_sent' as const : 'unconfirmed' as const }] : []),
  ...(ready ? [{ notice: 'pickup' as const, at: ready.mailedAt ?? ready.at, ...(ready.notice === 'uncertain' ? { unanswered: true as const } : {}), ...(ready.refusal ? { refusal: ready.refusal } : {}), ...(ready.notice === 'off' ? { off: true as const } : {}), ...(ready.notice === 'failed' && !ready.refusal ? { untaken: true as const } : {}),
   status: ready.notice === 'sent' ? 'sent' as const : ['failed', 'off'].includes(ready.notice) ? 'not_sent' as const : 'unconfirmed' as const }] : []),
  ...(order.shipment?.dispatches ?? []).flatMap((dispatch): Notice[] => {
   const { id, trackingNotice, parcel } = dispatch, tracked = isTracked(dispatch), tellable = canTell(dispatch)
   const about = { notice: 'tracking' as const, dispatchId: id, parcel: dispatch.reference, tracked, tellable, ...(tracked || sentByAgent(dispatch) ? {} : { typed: true as const }) }
   if (!trackingNotice) return parcel && tellable && !tracked ? [{ ...about, at: dispatch.shippedAt ?? parcel.approval.at, status: 'not_sent', byHand: true }] : []
   if (isStale(trackingNotice)) return [{ ...about, at: trackingNotice.at, status: 'not_sent', off: true }]
   return [{ ...about, at: trackingNotice.at, status: trackingStatus[trackingNotice.status], ...(trackingNotice.unanswered ? { unanswered: true as const } : {}),
    ...(trackingNotice.refusal ? { refusal: trackingNotice.refusal } : trackingNotice.status === 'failed' ? { untaken: true as const } : {}),
    ...(trackingNotice.status === 'suppressed' && sentByAgent(dispatch) ? { byAgent: true as const } : {}) }]
  }),
  ...(order.customerNotices ?? []).map(({ id, kind, at, status, unanswered, refusal, off, restored, byAgent }) => ({ notice: kind, noticeId: id, at, status: trackingStatus[status], ...(unanswered ? { unanswered } : {}),
   ...(refusal ? { refusal } : status === 'failed' ? { untaken: true as const } : {}), ...(off ? { off } : {}), ...(restored ? { restored } : {}), ...(byAgent && status === 'suppressed' && !off ? { byAgent } : {}) })),
 ]
}

type Named = { notice?: unknown; dispatchId?: unknown; noticeId?: unknown }
export const sameNotice = (a: Named, b: Named) => a.notice === b.notice && a.dispatchId === b.dispatchId && a.noticeId === b.noticeId

/** The mails that still have something to say to a customer who may be written to. */
function mailable(order: MailedOrder) {
 const notices = orderNotices(order)
 if (order.erasedAt || !order.customerEmail || notices.some(entry => entry.refusal?.code === didNotAsk)) return []
 return notices.filter(entry => (entry.notice !== 'tracking' || entry.tellable) && !(entry.dispatchId && order.trackingMailRestored) && !entry.restored
  && (entry.notice !== 'pickup' || order.status === 'reserved') && !(entry.notice === 'confirmation' && canceledOrder(order)))
}
/** The mails a person may send now. None of them reached the customer, so sending one cannot repeat it. */
export const sendableNotices = (order: MailedOrder) => mailable(order).filter(entry => entry.status === 'not_sent'
 && (canWait(entry.refusal) || entry.refusal?.code === optedOut || entry.byAgent || entry.byHand || entry.untaken))
/** No try takes this long. A mail still without a result after it was cut off in the middle. */
const longestTry = 2 * 60_000
/** The mails nobody knows the result of. Only a person who looked in the mail service can tell. */
export const unclearNotices = (order: MailedOrder, now = Date.now()) => mailable(order).filter(entry => entry.status === 'unconfirmed'
 && (entry.unanswered || Date.parse(entry.at) <= now - longestTry))
/** The mails that wait for a person, on the desk and in the work list, for thirty days. Who sent a parcel by hand sees its
 * mail on the order. */
export function openNotices(order: MailedOrder, now = Date.now()) {
 const since = new Date(now - 30 * 86_400_000).toISOString()
 return [...unclearNotices(order, now), ...sendableNotices(order).filter(entry => !entry.byHand)].filter(entry => entry.at >= since)
}

/** The same record for an agent: what the customer was told, and what happens next when they were not.
 * A reference a person typed is free text and may name the customer, so it stays with the shop. */
export function noticeView(order: MailedOrder) {
 const sendable = sendableNotices(order)
 return orderNotices(order).map(entry => {
  const { notice, status, at, refusal, byAgent, byHand, off, tracked } = entry, parcel = entry.typed ? undefined : entry.parcel
  const told = status === 'unconfirmed' ? unclear : refusal ? explainRefusal(refusal) : byAgent && notice === 'return' ? { why: 'An agent accepted this return, and agents do not mail customers.', next: 'A person sends the mail from the order.' } : byAgent ? { why: 'An agent sent this parcel, and agents do not mail customers.', next: tracked ? 'A person sends the tracking mail from the order.' : 'Pier has no tracking for this parcel yet. A person can send the tracking mail once it has.' }
   : byHand ? { why: 'A person sent this parcel and Pier has no tracking code for it.', next: 'A person can send the customer its shipping reference from the order.' }
   : entry.untaken ? { why: untaken.why, next: sendable.some(other => sameNotice(other, entry)) ? untaken.next : 'This mail is not sent any more.' }
   : off ? { why: 'This shop runs without outbound mail.', next: 'A person tells the customer another way.' } : null
  return { notice, status, at, ...(parcel ? { parcel } : {}), ...(refusal ? { code: refusal.code, ...(refusal.reason ? { reason: refusal.reason } : {}) } : {}), ...(told ?? {}) }
 })
}
const string = { type: 'string' }
export const noticeSchema = { type: 'array', items: { type: 'object' as const, additionalProperties: false, required: ['notice', 'status', 'at'], properties: {
 notice: { enum: ['confirmation', 'pickup', 'tracking', 'refund', 'cancellation', 'return', 'refund_failed'] }, status: { enum: ['sent', 'not_sent', 'unconfirmed', 'waiting'] }, at: string, parcel: string, code: string, reason: string, why: string, next: string,
} } }
