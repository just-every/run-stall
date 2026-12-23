import type { Bindings } from '../auth.server'
import { operatorMail } from '../mail.server.mjs'
import { normalizeEmail } from '../modules/operator-auth/policy.mjs'
import { clientKey, live } from './access'
import { rate } from './headless/auth'
import { fail, requirePerson, text, type Actor } from './model'
import { authorize } from './permissions'

const hour = 60 * 60 * 1000
const retention = 30 * 24 * hour
const inboxLimit = 100
const submissionId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

export type ContactMessage = {
 id: string
 email: string
 orderReference: string | null
 message: string
 receivedAt: string
 reviewReason: 'honeypot' | 'sender_limit' | 'client_limit' | null
 mailStatus: 'held' | 'forwarding' | 'sent' | 'failed' | 'unavailable' | 'suppressed'
}

type StoredMessage = Omit<ContactMessage, 'receivedAt'> & { receivedAt: number }
const messageFields = 'id,email,order_reference AS orderReference,message,received_at AS receivedAt,review_reason AS reviewReason,mail_status AS mailStatus'
const present = (item: StoredMessage): ContactMessage => ({ ...item, receivedAt: new Date(item.receivedAt).toISOString() })

export async function submitContact(env: Bindings, request: Request, input: Record<string, unknown>) {
 const id = input.submissionId
 if (typeof id !== 'string' || !submissionId.test(id)) {
  fail('INPUT', 'Reload the contact page and try again.', 400)
 }
 let email: string
 try { email = normalizeEmail(input.email) }
 catch { return fail('INPUT', 'Enter a valid email address.', 400) }
 const message = text(input.message, 'Message', 4000)
 const orderReference = input.orderReference == null || (typeof input.orderReference === 'string' && !input.orderReference.trim())
  ? null : text(input.orderReference, 'Order reference', 100)
 const trapped = Number(input.website !== undefined && input.website !== '')
 const client = request.headers.has('CF-Connecting-IP') ? await clientKey(env, request) : null
 // Held messages are stored too, so one address has an allowance here, like at every other public door.
 await rate(env, 'contact:' + await clientKey(env, request), 30)
 const now = Date.now()
 const suppressed = env.RER_DEMO === '1' || env.AUTH_LOCAL === 'true'
 const sender = !suppressed && env.MAIL_FROM ? operatorMail(env) : undefined
 const initialStatus = suppressed ? 'suppressed' : sender ? 'forwarding' : 'unavailable'

 // Count and claim in one write. Only the first use of a submission ID can send mail.
 const stored = await env.DB.prepare(`
  WITH assessment(reason) AS (
   SELECT CASE
    WHEN ? THEN 'honeypot'
    WHEN EXISTS(SELECT 1 FROM st_contact_messages WHERE email=? AND received_at>=? LIMIT 1 OFFSET (3 - 1)) THEN 'sender_limit'
    WHEN EXISTS(SELECT 1 FROM st_contact_messages WHERE client_key=? AND received_at>=? LIMIT 1 OFFSET (10 - 1)) THEN 'client_limit'
   END
  )
  INSERT INTO st_contact_messages(id,email,order_reference,message,received_at,client_key,review_reason,mail_status)
  SELECT ?,?,?,?,?,?,reason,CASE WHEN reason IS NULL THEN ? ELSE 'held' END FROM assessment WHERE 1
  ON CONFLICT(id) DO NOTHING RETURNING mail_status AS mailStatus
 `).bind(trapped, email, now - hour, client, now - hour, id, email, orderReference, message, now, client, initialStatus)
  .first<{ mailStatus: ContactMessage['mailStatus'] }>()
 if (!stored) {
  const previous = await env.DB.prepare(`SELECT ${messageFields} FROM st_contact_messages WHERE id=?`).bind(id).first<StoredMessage>()
  if (!previous || previous.email !== email || previous.orderReference !== orderReference || previous.message !== message || (previous.reviewReason === 'honeypot') !== Boolean(trapped)) {
   fail('CONTACT_REPLAY', 'This submission does not match the original. Reload the form and try again.', 409)
  }
 }
 if (stored?.mailStatus === 'forwarding' && sender && env.MAIL_FROM) {
  let status: ContactMessage['mailStatus'] = 'failed'
  try {
   // The managed relay takes no reply address, so the message itself says how to answer.
   const relayed = env.MAIL_PROVIDER === 'rer'
   const result = await sender.send({
    deliveryId: `stall-contact-${id}`, from: env.MAIL_FROM, to: [env.OWNER_EMAIL], ...(relayed ? {} : { replyTo: email }),
    subject: 'New storefront message',
    text: [`From: ${email}`, ...(relayed ? [`To answer, write a new email to ${email}. A reply to this message does not reach them.`] : []), ...(orderReference ? [`Order reference: ${orderReference}`] : []), '', message].join('\n'),
    headers: { 'Auto-Submitted': 'auto-generated' },
   })
   if (result.status === 'accepted') status = 'sent'
   else if (result.status === 'uncertain') status = 'forwarding'
  } catch { /* Keep the message and show the forwarding failure in the desk. */ }
  if (status !== 'forwarding') await env.DB.prepare("UPDATE st_contact_messages SET mail_status=? WHERE id=? AND mail_status='forwarding'").bind(status, id).run()
 }
 return { received: true }
}

export async function contactInbox(env: Bindings, actor: Actor, cursor: string | null) {
 requirePerson(actor)
 authorize(actor, 'support')
 const [stamp, id, extra] = cursor?.split('.') ?? []
 const before = Number(stamp)
 if (cursor !== null && (!id || !submissionId.test(id) || extra !== undefined || !Number.isSafeInteger(before) || before <= 0)) {
  fail('INPUT', 'Refresh the storefront inbox and try again.', 400)
 }
 const cutoff = Date.now() - retention
 const { results } = await env.DB.prepare(`
  SELECT ${messageFields} FROM st_contact_messages WHERE received_at>?
  ${cursor === null ? '' : 'AND (received_at,id)<(?,?)'}
  ORDER BY received_at DESC,id DESC LIMIT ?
 `).bind(...(cursor === null ? [cutoff, inboxLimit + 1] : [cutoff, before, id, inboxLimit + 1])).all<StoredMessage>()
 await live(env, actor)
 const last = results[inboxLimit - 1]
 return {
  messages: results.slice(0, inboxLimit).map(present),
  nextCursor: results.length > inboxLimit ? `${last.receivedAt}.${last.id}` : null,
 }
}

export async function contactBusinessRecords(db: D1Database) {
 const { results } = await db.prepare(`
  SELECT ${messageFields} FROM st_contact_messages WHERE received_at>? ORDER BY received_at,id
 `).bind(Date.now() - retention).all<StoredMessage>()
 return results.map(present)
}

export function expireContactMessages(db: D1Database) {
 return db.prepare('DELETE FROM st_contact_messages WHERE received_at<=?').bind(Date.now() - retention)
}
