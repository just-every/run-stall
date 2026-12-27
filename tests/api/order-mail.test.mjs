// Mail through the managed relay: what its refusals mean for a shop, and a contact form it cannot give a reply address.
import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import test from 'node:test'
import { installation } from './harness.mjs'
import { deliverWebhook, publish, purchase, stripeEdge } from './network.mjs'
import { checkAddressCorrection } from './order-address.mjs'
import { checkOrderLinkMail } from './order-link-mail.mjs'
import { stopsJourney } from './stops.mjs'
import { checkUnclearMail } from './unclear-mail.mjs'
import { volumeStock } from './volume-stock.mjs'

test('MAIL-001 the managed relay carries a contact message, and each refusal keeps its own reason and next step', { timeout: 300_000 }, async () => {
 const stock = volumeStock(['MUG-BLUE']), edge = stripeEdge({ forward: stock.forward }), secret = randomBytes(32).toString('hex')
 let refusal
 const h = await installation({ outboundService: edge.handle, mailResponse: () => refusal && Response.json(refusal, { status: refusal.lost ? 503 : refusal.busy ? 429 : 403 }), bindings: {
  PIER_ORIGIN: 'https://stock.example.test', PIER_SESSION: 'test-stock-network-edge', PIER_CUSTOMER_ID: 'shop', STRIPE_SECRET_KEY: 'test-network-edge', STRIPE_WEBHOOK_SECRET: secret,
  MAIL_PROVIDER: 'rer', MAIL_RELAY_URL: 'https://mail-relay.example.test/send' } })
 try {
  const message = { submissionId: randomUUID(), email: 'shopper@example.test', message: 'Is the blue mug dishwasher safe?' }
  await h.api('/api/stall/contact', message, { as: '', status: 202 })
  const [arrived] = h.messages, [kept] = (await h.api('/api/stall/contact/inbox')).messages
  assert.deepEqual([h.messages.length, arrived.to, kept.mailStatus], [1, 'owner@example.test', 'sent'])
  assert.match(arrived.text, /From: shopper@example\.test\nTo answer, write a new email to shopper@example\.test\./)
  assert.ok(arrived.text.endsWith(message.message) && !('replyTo' in arrived))

  await publish(h, 'MUG-BLUE', 'Blue ceramic mug', 2450)
  const order = async id => (await h.api('/api/stall/state')).orders.find(entry => entry.id === id)
  const buy = async (email, answer) => {
   refusal = answer
   const bought = await purchase(h, edge, { email, skus: ['MUG-BLUE'], quantities: [1] })
   assert.equal((await deliverWebhook(h, secret, edge.pay(bought.session.id))).response.status, 200)
   return order(bought.orderId)
  }
  const send = (value, options) => h.command('order.mail.send', { orderId: value.id, revision: value.revision, notice: 'confirmation' }, options)

  // Kept while the owner has mail to customers off, then sent once.
  let held = await buy('later@example.test', { error: { code: 'business_mail_recipient_forbidden', reason: 'outside_mail_off', to: 'later@example.test' } })
  assert.deepEqual([held.confirmation.status, held.confirmation.refusal], ['failed', { code: 'business_mail_recipient_forbidden', reason: 'outside_mail_off' }])
  held = await send(held)
  assert.equal(held.confirmation.refusal.reason, 'outside_mail_off', 'still off, still kept')
  refusal = undefined
  held = await send(held)
  assert.equal(held.confirmation.status, 'sent')

  // A guest has only this mail: it shows where the parcel goes, names the order and says where to write.
  const { name, address: home } = held.shippingDetails
  assert.ok(h.messages.at(-1).text.includes(`\n\nGoing to: ${name}, ${home.line1}, ${home.city}, ${home.state} ${home.postal_code}\nIs that wrong? Write to us before it is sent.\n\n`), h.messages.at(-1).text)
  assert.ok(h.messages.at(-1).text.endsWith(`Order: ${held.id.slice(0, 8)}\nSee it, or ask to cancel, return or exchange: ${h.origin}/order\nQuestions? Write to us: ${h.origin}/shop/contact`))

  // The owner hears of each paid order once, however often Stripe repeats itself.
  const told = () => h.messages.filter(entry => entry.to === 'owner@example.test' && entry.subject.startsWith('New order')), before = told().length
  const bought = await purchase(h, edge, { email: 'owner-hears@example.test', skus: ['MUG-BLUE'], quantities: [2] }), paid = edge.pay(bought.session.id)
  await deliverWebhook(h, secret, paid)
  await deliverWebhook(h, secret, paid)
  assert.equal(told().length, before + 1)
  assert.match(told().at(-1).subject, /^New order: \$/)
  assert.match(told().at(-1).text, /^This is a test payment\. No money moved\.\n\n2 × Blue ceramic mug\n\nTotal: \$[\d.]+\nOrder: [0-9a-f]{8}\n\nOpen your shop desk: https:\/\/\S+\/app$/)
  assert.equal((await send(held, { status: 409 })).error.code, 'MAIL_NOT_WAITING')

  // A note left at checkout is announced, never quoted: anyone can write one.
  const noted = await purchase(h, edge, { email: 'note@example.test', skus: ['MUG-BLUE'], quantities: [1] })
  await h.db.prepare("UPDATE st_orders SET value_json=json_set(value_json,'$.shopper',json(?)) WHERE id=?").bind(JSON.stringify({ note: 'Please wrap it twice.', answers: {}, fieldLabels: {}, fieldsRevision: 'x' }), noted.orderId).run()
  await deliverWebhook(h, secret, edge.pay(noted.session.id))
  assert.match(told().at(-1).text, /\n\nThe customer left a note or gift wish\. Read it on the order or the packing slip before the parcel goes\.\n\n/)
  assert.doesNotMatch(told().at(-1).text, /wrap it twice/)

  // A reply address the owner can fix behaves the same way.
  const address = await buy('address@example.test', { code: 'business_mail_reply_address_forbidden' })
  refusal = undefined
  assert.equal((await send(address)).confirmation.status, 'sent')

  // A service that is too busy took nothing, so a person can send that mail, once.
  refusal = { busy: true }
  const crowded = await purchase(h, edge, { email: 'busy@example.test', skus: ['MUG-BLUE'], quantities: [1] })
  await deliverWebhook(h, secret, edge.pay(crowded.session.id))
  refusal = undefined
  const turned = await order(crowded.orderId), copies = () => h.messages.filter(message => message.to === 'busy@example.test').length, tried = copies()
  assert.deepEqual([turned.confirmation.status, turned.confirmation.code], ['failed', 'not_sent'])
  const pressed = await Promise.all([1, 2].map(() => h.request('/api/stall/commands', { method: 'POST', body: { type: 'order.mail.send', payload: { orderId: turned.id, revision: turned.revision, notice: 'confirmation' } } })))
  assert.deepEqual([pressed.map(response => response.status).sort(), copies() - tried, (await order(turned.id)).confirmation.status], [[200, 409], 1, 'sent'])

  // A person who never asked for order mail gets none, on this order or the next. One who only wants no letters paid for
  // the order: an earlier refusal holds back neither its mail nor that of the next one.
  for (const [code, goes] of [['business_mail_recipient_did_not_ask', false], ['business_mail_recipient_opted_out', true]]) {
   const email = `${code}@example.test`, first = await buy(email, { error: code }), written = () => h.messages.filter(message => message.to === email).length, count = written()
   assert.deepEqual(first.confirmation.refusal, { code })
   if (goes) {
    assert.equal((await buy(email)).confirmation.status, 'sent')
    assert.equal((await send(first)).confirmation.status, 'sent')
   } else {
    assert.equal((await send(first, { status: 409 })).error.code, 'MAIL_NOT_WAITING')
    assert.deepEqual((await buy(email)).confirmation.refusal, { code })
   }
   assert.equal(written() - count, goes ? 2 : 0)
  }

  // The relay took the confirmation, then its answer was lost or the result could not be saved. Stripe repeats the
  // payment while Pier is silent, and the buyer still has one mail.
  for (const lost of ['answer', 'record']) {
   const email = `lost-${lost}@example.test`, bought = await purchase(h, edge, { email, skus: ['MUG-BLUE'], quantities: [1] }), paid = edge.pay(bought.session.id)
   if (lost === 'answer') refusal = { lost: true }
   else await h.db.prepare("CREATE TRIGGER lost_record BEFORE UPDATE ON st_orders WHEN json_extract(NEW.value_json,'$.confirmation.status')='sent' BEGIN SELECT RAISE(ABORT,'not saved'); END").run()
   stock.silent = true
   const { response, id } = await deliverWebhook(h, secret, paid)
   assert.equal(response.status, 503)
   refusal = undefined
   if (lost === 'record') await h.db.prepare('DROP TRIGGER lost_record').run()
   await deliverWebhook(h, secret, paid, { id })
   await deliverWebhook(h, secret, paid)
   stock.silent = false
   assert.equal((await deliverWebhook(h, secret, paid, { id })).response.status, 200)
   const unclear = await order(bought.orderId)
   assert.deepEqual([unclear.status, unclear.confirmation.status, h.messages.filter(message => message.to === email).length], ['reserved', 'uncertain', 1], lost)
   assert.equal((await send(unclear, { status: 409 })).error.code, 'MAIL_NOT_WAITING')
  }

  // A basket reminder waits for the owner, and a stop ends all marketing mail to that person.
  const remind = async (email, answer) => {
   const id = randomUUID(), hash = createHash('sha256').update(email).digest('hex'), at = Date.now()
   await h.db.batch([
    h.db.prepare("INSERT INTO st_shop_carts(id,owner_email,revision,value_json,updated_at) VALUES(?,?,'1','{\"lines\":[]}','2026-01-01')").bind(id, email),
    h.db.prepare("INSERT INTO st_cart_recovery(cart_id,cart_revision,email_hash,policy_version,snapshot_json,due_at,expires_at) VALUES(?,'1',?,'1','[]',?,?)").bind(id, hash, at - 1, at + 86_400_000 * 5),
   ])
   refusal = answer
   assert.equal((await (await h.mf.getWorker()).scheduled({ scheduledTime: new Date(at), cron: '* * * * *' })).outcome, 'ok')
   return { row: await h.db.prepare('SELECT token_hash,due_at FROM st_cart_recovery WHERE cart_id=?').bind(id).first(), stopped: !!await h.db.prepare("SELECT 1 FROM st_customer_suppressions WHERE email_hash=? AND channel='email'").bind(hash).first() }
  }
  const waiting = await remind('basket@example.test', { code: 'business_mail_recipient_forbidden', reason: 'outside_mail_off' })
  assert.ok(waiting.row.token_hash === null && waiting.row.due_at > Date.now() && !waiting.stopped)
  assert.deepEqual(await remind('basket-stop@example.test', { code: 'business_mail_recipient_opted_out' }), { row: null, stopped: true })

  // A label bought at the counter gives Pier no tracking code. The person who sent the parcel tells the customer, once.
  let parcel = await buy('counter@example.test')
  parcel = await h.command('shipment.prepare', { orderId: parcel.id, revision: parcel.revision, reference: 'USPS 9400 1111' })
  const quiet = h.messages.length
  parcel = await h.command('shipment.approve', { orderId: parcel.id, revision: parcel.revision })
  assert.deepEqual([parcel.status, h.messages.length], ['shipped', quiet], 'approving a parcel mails nobody by itself')
  const tell = (value, options) => h.command('order.mail.send', { orderId: value.id, revision: value.revision, notice: 'tracking', dispatchId: value.shipment.dispatches[0].id }, options)
  refusal = { code: 'business_mail_recipient_forbidden', reason: 'outside_mail_off' }
  parcel = await tell(parcel)
  assert.equal(parcel.shipment.dispatches[0].trackingNotice.status, 'failed')
  refusal = undefined
  parcel = await tell(parcel)
  assert.equal(parcel.shipment.dispatches[0].trackingNotice.status, 'submitted')
  const mail = h.messages.at(-1)
  assert.deepEqual([mail.to, mail.subject, mail.text], ['counter@example.test', 'Your order is on its way', `Your shipment USPS 9400 1111 is on its way.\n\n1 × Blue ceramic mug\n\nOrder: ${parcel.id.slice(0, 8)}\nSee it, or ask to cancel, return or exchange: ${h.origin}/order\nQuestions? Write to us: ${h.origin}/shop/contact`])
  assert.equal((await tell(parcel, { status: 409 })).error.code, 'MAIL_NOT_WAITING')

  // The shop cannot send an order. Its customer hears once, when the money is back, and only while mail to customers is on.
  const written = email => h.messages.filter(message => String(message.to) === email && /canceled|refund/i.test(message.subject))
  const cancel = async (email, answer) => {
   const { id, revision } = await buy(email), draft = await h.command('order.cancel', { orderId: id, revision, reason: 'The last mug broke.' })
   assert.equal(written(email).length, 0, 'no money has moved yet')
   refusal = answer
   const approval = { orderId: id, revision: draft.revision, refundId: draft.refunds[0].id }, done = await h.command('refund.approve', approval)
   assert.deepEqual(await h.command('refund.approve', approval), done)
   return done
  }
  const canceled = await cancel('canceled@example.test'), day = new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'America/Chicago' }).format(new Date())
  assert.deepEqual(written('canceled@example.test').map(({ subject, text }) => [subject, text.split('\n\nOrder: ')[0]]), [['Your order is canceled',
   `Your order is canceled and will not be sent. $${(canceled.totalCents / 100).toFixed(2)} was refunded on ${day}.\nIt goes back to the way you paid. Your bank may take 5 to 10 days to show it.\n\nThe shop says: The last mug broke.`]])
  const seen = as => h.api('/api/stall/checkout/confirm', { orderId: canceled.id }, { as })
  assert.equal((await seen(await h.signIn('canceled@example.test'))).canceled, true, 'the page the customer opens again no longer promises a parcel')
  assert.deepEqual(await seen(''), { status: 'paid' }, 'an order number alone shows nobody what became of the order')
  const off = await cancel('canceled-off@example.test', { code: 'business_mail_recipient_forbidden', reason: 'outside_mail_off' }), [notice] = off.customerNotices
  assert.deepEqual([notice.status, notice.kind], ['failed', 'cancellation'])
  refusal = undefined
  const minute = async () => assert.equal((await (await h.mf.getWorker()).scheduled({ scheduledTime: new Date(), cron: '* * * * *' })).outcome, 'ok')
  const tries = written('canceled-off@example.test').length
  await minute()
  assert.equal(written('canceled-off@example.test').length, tries, 'nothing goes out later by itself')
  await h.command('order.mail.send', { orderId: off.id, revision: off.revision, notice: 'cancellation', noticeId: notice.id })
  assert.equal(written('canceled-off@example.test').length, tries + 1)
  // The work stopped after the refund was recorded and before its mail: the shop's own minute sends it, once.
  await h.db.prepare("UPDATE st_orders SET value_json=json_set(value_json,'$.customerNotices[0].status','queued') WHERE id=?").bind(off.id).run()
  await minute()
  await minute()
  assert.equal(written('canceled-off@example.test').length, tries + 2)

  // A code nobody has met yet stays readable, and nothing but the code is kept.
  const unknown = await buy('unknown@example.test', { code: 'business_mail_new_rule', detail: 'private words' })
  assert.deepEqual(unknown.confirmation.refusal, { code: 'business_mail_new_rule' })
  assert.equal((await send(unknown, { status: 409 })).error.code, 'MAIL_NOT_WAITING')
  refusal = undefined

  await checkUnclearMail({ h, order, buy, cancel, refuse: answer => { refusal = answer } })
  await checkOrderLinkMail({ h, edge, secret, refuse: answer => { refusal = answer } })
  await checkAddressCorrection({ h, edge, secret })
 } finally { await h.close() }
 await stopsJourney()
})
