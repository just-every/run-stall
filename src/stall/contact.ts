import type { Bindings } from '../auth.server'
import { operatorMail } from '../mail.server.mjs'
import { normalizeEmail } from '../modules/operator-auth/policy.mjs'
import { clientKey, live } from './access'
import { fail, requirePerson, text, type Actor } from './model'
import { authorize } from './permissions'

const hour = 60 * 60 * 1000
const retention = 30 * 24 * hour
const inboxLimit = 100

export type ContactMessage = {
 id: string
 email: string
 orderReference: string | null
 message: string
 receivedAt: string
 reviewReason: 'honeypot' | 'sender_limit' | 'client_limit' | null
 mailStatus: 'held' | 'forwarding' | 'sent' | 'failed' | 'unavailable' | 'suppressed'
}

export async function submitContact(env: Bindings, request: Request, input: Record<string, unknown>) {
 const id = input.submissionId
 if (typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)) {
  fail('INPUT', 'Reload the contact page and try again.', 400)
 }
 let email: string
 try { email = normalizeEmail(input.email) }
 catch { return fail('INPUT', 'Enter a valid email address.', 400) }
 const message = text(input.message, 'Message', 4000)
 const orderReference = input.orderReference === undefined || (typeof input.orderReference === 'string' && !input.orderReference.trim())
  ? null : text(input.orderReference, 'Order reference', 100)
 const trapped = Number(input.website !== undefined && input.website !== '')
 const client = request.headers.has('CF-Connecting-IP') ? await clientKey(env, request) : null
 const now = Date.now()
 const suppressed = env.RER_DEMO === '1' || env.AUTH_LOCAL === 'true'
 // The managed RER relay does not support Reply-To.
 const sender = !suppressed && env.MAIL_PROVIDER !== 'rer' && env.MAIL_FROM ? operatorMail(env) : undefined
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
 if (stored?.mailStatus === 'forwarding' && sender && env.MAIL_FROM) {
  let status = 'failed'
  try {
   const result = await sender.send({
    deliveryId: `stall-contact-${id}`, from: env.MAIL_FROM, to: [env.OWNER_EMAIL], replyTo: email,
    subject: 'New storefront message',
    text: [`From: ${email}`, ...(orderReference ? [`Order reference: ${orderReference}`] : []), '', message].join('\n'),
    headers: { 'Auto-Submitted': 'auto-generated' },
   })
   if (result.status === 'accepted') status = 'sent'
  } catch { /* Keep the message and show the forwarding failure in the desk. */ }
  await env.DB.prepare("UPDATE st_contact_messages SET mail_status=? WHERE id=? AND mail_status='forwarding'").bind(status, id).run()
 }
 return { received: true }
}

export async function contactInbox(env: Bindings, actor: Actor) {
 requirePerson(actor)
 authorize(actor, 'support')
 const { results } = await env.DB.prepare(`
  SELECT id,email,order_reference AS orderReference,message,received_at AS receivedAt,review_reason AS reviewReason,mail_status AS mailStatus
  FROM st_contact_messages WHERE received_at>? ORDER BY received_at DESC,id DESC LIMIT ?
 `).bind(Date.now() - retention, inboxLimit).all<Omit<ContactMessage, 'receivedAt'> & { receivedAt: number }>()
 await live(env, actor)
 return { messages: results.map(item => ({ ...item, receivedAt: new Date(item.receivedAt).toISOString() })), limit: inboxLimit }
}

export function expireContactMessages(db: D1Database) {
 return db.prepare('DELETE FROM st_contact_messages WHERE received_at<=?').bind(Date.now() - retention)
}
