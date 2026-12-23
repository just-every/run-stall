import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { archive, installation, restore } from './harness.mjs'

const contact = '/api/stall/contact', inbox = contact + '/inbox'
const submission = (email = 'shopper@example.test') => ({ submissionId: randomUUID(), email, message: 'A question about the shop' })

test('STORE-003 public intake is atomic under retries and sender limits', async () => {
 const h = await installation()
 try {
  const send = (body, headers) => h.api(contact, body, { as: '', status: 202, headers })
  const first = submission()
  await h.api(contact, first, { as: '', status: 403, headers: { origin: 'https://another-shop.example.test' } })
  await Promise.all([send(first), send(first)])
  await h.api(contact, { ...first, message: 'Different question' }, { as: '', status: 409 })
  await Promise.all([send(submission()), send(submission()), send(submission())])
  assert.equal(h.messages.length, 3)
  const { messages } = await h.api(inbox)
  assert.equal(messages.length, 4)
  assert.equal(messages.filter(item => item.id === first.submissionId).length, 1)
  assert.equal(messages.filter(item => item.mailStatus === 'sent').length, 3)
  assert.equal(messages.find(item => item.mailStatus === 'held').reviewReason, 'sender_limit')
  assert.ok(messages.every(item => item.orderReference === null))
  await h.api(inbox, undefined, { as: '', status: 401 })
  const staff = await h.signIn('staff@example.test')
  await h.api(inbox, undefined, { as: staff, status: 403 })
  const roster = await h.api('/api/stall/staff')
  await h.command('staff.configure', { actorId: roster.staff.find(person => person.email === 'staff@example.test').id, staffRole: 'customer_support' })
  assert.equal((await h.api(inbox, undefined, { as: staff })).messages.length, 4)
  const grant = await h.api('/api/stall/agent-token', {})
  await h.api(inbox, undefined, { as: '', status: 403, headers: { authorization: `Bearer ${grant.token}` } })
 } finally { await h.close() }
})

test('STORE-003 the desk keeps messages with mail off, transfers records without mail replay and erases them by email', async () => {
 const h = await installation({ bindings: { MAIL_PROVIDER: 'none' } })
 let destination
 try {
  const first = { ...submission(), orderReference: 'TEST-123' }
  const held = { ...submission(), website: 'bot' }
  for (const message of [first, held]) await h.api(contact, message, { as: '', status: 202, headers: { 'cf-connecting-ip': '192.0.2.10' } })
  const { messages } = await h.api(inbox)
  assert.equal(messages.find(item => item.id === first.submissionId).mailStatus, 'unavailable')
  assert.equal(messages.find(item => item.id === held.submissionId).reviewReason, 'honeypot')
  assert.equal(h.messages.length, 0)
  const client = await h.db.prepare('SELECT client_key FROM st_contact_messages WHERE id=?').bind(first.submissionId).first('client_key')
  assert.ok(client)
  const exported = await archive(h)
  assert.ok(!JSON.stringify(exported).includes(client))
  const json = (await h.api('/api/stall/exports/records')).storefrontMessages
  assert.deepEqual(json, [...messages].reverse())
  destination = await installation({ bindings: { OWNER_EMAIL: 'receiving@example.test' } })
  assert.deepEqual((await destination.api(inbox)).messages, [])
  await destination.api(inbox, undefined, { as: h.cookie, status: 401 })
  await restore(destination, exported)
  assert.deepEqual((await destination.api(inbox)).messages, messages)
  assert.equal(await destination.db.prepare('SELECT client_key FROM st_contact_messages WHERE id=?').bind(first.submissionId).first('client_key'), null)
  await destination.api(contact, first, { as: '', status: 202 })
  assert.equal(destination.messages.length, 0)
  await h.command('customer.erase', { email: 'shopper@example.test', confirm: 'ERASE' })
  assert.deepEqual((await h.api(inbox)).messages, [])
  assert.ok(!JSON.stringify(await archive(h)).includes(first.message))
 } finally { try { await destination?.close() } finally { await h.close() } }
})

test('STORE-003 network limits hold excess senders and an unconfirmed email is never attempted twice', async () => {
 const h = await installation({ mailResponse: message => new Response(null, { status: message.reply_to === 'rejected@example.test' ? 400 : 503 }) })
 try {
  const send = (body) => h.api(contact, body, { as: '', status: 202, headers: { 'cf-connecting-ip': '192.0.2.2' } })
  const uncertain = submission('uncertain@example.test')
  const rejected = submission('rejected@example.test')
  await send(uncertain)
  await send(uncertain)
  await send(rejected)
  for (let i = 0; i < 8; i++) await send({ ...submission(`bot${i}@example.test`), website: 'bot' })
  const limited = submission('new-sender@example.test')
  await send(limited)
  const byId = new Map((await h.api(inbox)).messages.map(item => [item.id, item]))
  assert.equal(byId.get(uncertain.submissionId).mailStatus, 'forwarding')
  assert.equal(byId.get(rejected.submissionId).mailStatus, 'failed')
  assert.equal(byId.get(limited.submissionId).reviewReason, 'client_limit')
  assert.equal(h.messages.length, 2)
  let refused
  for (let i = 0; i < 70 && !refused; i++) {
   const response = await h.request(contact, { method: 'POST', as: '', headers: { 'cf-connecting-ip': '192.0.2.2' }, body: submission(`many${i}@example.test`) })
   if (response.status !== 202) refused = response
  }
  assert.equal(refused?.status, 429, 'one address can store only so many messages a minute')
  await h.api(contact, submission('neighbour@example.test'), { as: '', status: 202, headers: { 'cf-connecting-ip': '192.0.2.3' } })
 } finally { await h.close() }
})

test('STORE-003 staff can reach older held messages even when timestamps tie', async () => {
 const h = await installation()
 try {
  const insert = h.db.prepare("INSERT INTO st_contact_messages(id,email,message,received_at,review_reason,mail_status) VALUES (?,?,?,?,'honeypot','held')")
  const now = Date.now()
  const expired = randomUUID()
  await insert.bind(expired, 'old@example.test', 'Expired contact', now - 31 * 86400000).run()
  const ids = Array.from({ length: 101 }, () => randomUUID()).sort().reverse()
  await h.db.batch(ids.slice(0, 100).map(id => insert.bind(id, 'script@example.test', 'Held for review', now)))
  await insert.bind(ids[100], 'script@example.test', 'Held for review', now).run()
  const page = await h.api(inbox)
  assert.deepEqual(page.messages.map(message => message.id), ids.slice(0, 100))
  assert.ok(page.nextCursor)
  await insert.bind(randomUUID(), 'script@example.test', 'Newer message', now + 1).run()
  const older = await h.api(`${inbox}?before=${encodeURIComponent(page.nextCursor)}`)
  assert.deepEqual(older.messages.map(message => message.id), ids.slice(100))
  assert.equal(older.nextCursor, null)
  await h.api(`${inbox}?before=invalid`, undefined, { status: 400 })
  const run = await (await h.mf.getWorker()).scheduled({ scheduledTime: new Date(), cron: '* * * * *' })
  assert.equal(run.outcome, 'ok')
  assert.equal(await h.db.prepare('SELECT id FROM st_contact_messages WHERE id=?').bind(expired).first(), null)
 } finally { await h.close() }
})
