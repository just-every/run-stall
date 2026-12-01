import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { archive, installation } from './harness.mjs'

const contact = '/api/stall/contact', inbox = contact + '/inbox'
const submission = (email = 'shopper@example.test') => ({ submissionId: randomUUID(), email, message: 'A question about the shop' })

test('STORE-003 public intake is atomic under retries and sender limits', async () => {
 const h = await installation()
 try {
  const send = (body, headers) => h.api(contact, body, { as: '', status: 202, headers })
  const first = submission()
  await h.api(contact, first, { as: '', status: 403, headers: { origin: 'https://another-shop.example.test' } })
  await Promise.all([send(first), send(first)])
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

test('STORE-003 the desk keeps messages with mail off, excludes them from archives and erases them by email', async () => {
 const h = await installation({ bindings: { MAIL_PROVIDER: 'none' } })
 try {
  await h.api(contact, submission(), { as: '', status: 202 })
  assert.equal((await h.api(inbox)).messages[0].mailStatus, 'unavailable')
  assert.equal(h.messages.length, 0)
  assert.ok(!(JSON.stringify(await archive(h))).includes('A question about the shop'))
  await h.command('customer.erase', { email: 'shopper@example.test', confirm: 'ERASE' })
  assert.deepEqual((await h.api(inbox)).messages, [])
 } finally { await h.close() }
})
