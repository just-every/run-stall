import type { Bindings } from '../../auth.server'
import { operatorMail } from '../../mail.server.mjs'
import { clientKey, digest, systemAudit } from '../access'
import { rate } from '../headless/auth'
import { email as customerEmail, fail, type Order } from '../model'
import { deliver, escapeHtml } from '../order-mail'
import { shopName } from '../storefront-brand'
import { newOrderLink } from './guest-orders'

const lifetime = 7 * 86_400, pause = 10 * 60_000, newest = 5, mailsPerDay = 3
const accepted = { status: 'accepted', message: 'If this address paid for an order here, private links to its newest orders are on their way. They can take a few minutes.' }

/** A shopper without an account asks for their orders by mail. The links go only to the mailbox on
 * the order, and every address gets the same reply. */
export async function mailOrderLinks(env: Bindings, request: Request, p: Record<string, unknown>) {
 if (request.headers.get('origin') !== env.AUTH_ORIGIN) fail('ORIGIN', 'Use this shop’s own order page.', 403)
 if (Object.keys(p).some(key => key !== 'email')) fail('INPUT', 'Supply the email address only.', 400)
 const email = customerEmail(p.email), onItsWay = Date.now() + lifetime * 1000 - pause
 await rate(env, 'order-link-mail:' + await clientKey(env, request), 10)
 if (!operatorMail(env) || !env.MAIL_FROM) fail('MAIL_OFF', 'This shop cannot send email. Use the contact page.', 503)
 // A link sent in the last minutes is still on its way: asking again does not mail it twice.
 // Anyone can type an address here, so an order has a few of these mails a day. The last link keeps working.
 const { results } = await env.DB.prepare(`SELECT o.value_json,o.revision FROM st_orders o LEFT JOIN st_guest_order_links l ON l.order_id=o.id
  WHERE lower(json_extract(o.value_json,'$.customerEmail'))=? AND json_extract(o.value_json,'$.erasedAt') IS NULL AND json_extract(o.value_json,'$.payment') IS NOT NULL
   AND (l.expires_at IS NULL OR l.expires_at<=?)
   AND (SELECT COUNT(*) FROM st_audit WHERE subject=o.id AND action='customer.order-link-mailed' AND at>?)<?
  ORDER BY json_extract(o.value_json,'$.createdAt') DESC LIMIT ?`)
  .bind(email, onItsWay, new Date(Date.now() - 86_400_000).toISOString(), mailsPerDay, newest).all<{ value_json: string; revision: string }>()
 const orders = results.map(row => ({ ...JSON.parse(row.value_json), revision: row.revision }) as Order)
 const fresh = await Promise.all(orders.map(async order => ({ order, ...await newOrderLink(env, order.id, email, lifetime, onItsWay) })))
 // Of requests at the same moment only one gets to issue an order's link, and only that one mails it.
 const issued = fresh.length ? await env.DB.batch(fresh.map(({ issue }) => issue)) : []
 const links = fresh.filter((_, at) => issued[at].meta.changes)
 if (!links.length) return accepted
 const lines = links.map(({ order, token }) => ({
  label: `Order ${order.movedFrom?.recordId ?? order.id.slice(0, 8)}, ${order.lines.map(line => `${line.quantity} × ${line.name}`).join(', ')}`,
  url: `${env.AUTH_ORIGIN}/order#orderLink=${token}`,
 }))
 const heading = 'Open your order to see its progress or ask for a return, an exchange or a cancellation.', closing = 'Each link opens one order, works for 7 days and replaces an earlier link. Do not forward it.'
 const sent = await deliver(env, links[0].order, {
  deliveryId: `stall-order-link-${await digest(links.map(({ token }) => token).join('\n'))}`,
  subject: shopName === 'Stall' ? 'Your order' : `Your ${shopName} order`,
  text: [heading, '', ...lines.flatMap(({ label, url }) => [label, url, '']), closing].join('\n'),
  html: `<p>${escapeHtml(heading)}</p><ul>${lines.map(({ label, url }) => `<li><a href="${escapeHtml(url)}">${escapeHtml(label)}</a></li>`).join('')}</ul><p>${escapeHtml(closing)}</p>`,
 })
 // Nothing went out, so the next request may try again at once.
 await env.DB.batch(links.map(({ order }) => sent.status === 'rejected'
  ? env.DB.prepare('DELETE FROM st_guest_order_links WHERE order_id=? AND email=?').bind(order.id, email)
  : systemAudit(env.DB, order.id, 'customer.order-link-mailed', 'shopper')))
 return accepted
}
