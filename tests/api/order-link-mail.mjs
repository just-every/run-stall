// A shopper who paid without an account gets back to the order by mail: see it, and ask for a return.
import assert from 'node:assert/strict'
import { deliverWebhook, purchase } from './network.mjs'

export async function checkOrderLinkMail({ h, edge, secret, refuse }) {
 const buy = async (email, paid = true) => {
  const bought = await purchase(h, edge, { email, skus: ['MUG-BLUE'], quantities: [1] })
  if (paid) assert.equal((await deliverWebhook(h, secret, edge.pay(bought.session.id))).response.status, 200)
  return bought.orderId
 }
 const orderId = await buy('guest@example.test')
 await buy('other@example.test')
 await buy('unpaid@example.test', false)
 const ask = (email, status = 202) => h.api('/api/stall/guest-order/mail', { email }, { as: '', status })
 const open = (token, status = 200) => h.api('/api/stall/guest-order', undefined, { as: '', status, headers: { 'X-Stall-Order-Token': token } })
 const tokens = message => [...message.text.matchAll(/\/order#orderLink=([a-f0-9]{64})/g)].map(match => match[1])

 // The provider refused the first mail, so nothing is held back from the next request.
 const before = h.messages.length
 refuse({ code: 'business_mail_recipient_forbidden', reason: 'outside_mail_off' })
 const reply = await ask('guest@example.test')
 refuse()
 assert.deepEqual(await ask('Guest@Example.test'), reply)
 const mail = h.messages.at(-1), [token, ...more] = tokens(mail)
 assert.deepEqual([[mail.to].flat(), more.length], [['guest@example.test'], 0])
 const shown = await open(token)
 assert.deepEqual([shown.orderId, shown.order.lines[0].quantity], [orderId, 1])

 // Strangers, unpaid orders and a second press get the same words and no mail.
 const count = h.messages.length
 assert.equal(count, before + 2)
 for (const email of ['stranger@example.test', 'unpaid@example.test', 'guest@example.test']) assert.deepEqual(await ask(email), reply)
 assert.equal(h.messages.length, count)
 assert.equal((await open(token)).orderId, orderId, 'the mailed link still works')

 // Asked for again and again, also at the same moment, an order has three of these mails a day, and the last link keeps working.
 for (let press = 0; press < 4; press++) {
  await h.db.prepare('UPDATE st_guest_order_links SET expires_at=expires_at-700000 WHERE order_id=?').bind(orderId).run()
  for (const answer of await Promise.all([1, 2, 3, 4].map(client => h.api('/api/stall/guest-order/mail', { email: 'guest@example.test' }, { as: '', status: 202, headers: { 'cf-connecting-ip': '192.0.2.' + client } })))) assert.deepEqual(answer, reply)
 }
 assert.equal(h.messages.length, count + 2)
 assert.equal((await open(tokens(h.messages.at(-1))[0])).orderId, orderId)
 await ask('no address', 400)
}
