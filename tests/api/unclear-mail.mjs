// A mail whose result nobody knows waits for the person who looks in the mail service: it was sent, or it goes out once more.
import assert from 'node:assert/strict'

export async function checkUnclearMail({ h, order, buy, cancel, refuse }) {
 const answer = (value, sent, options, notice = { notice: 'confirmation' }) => h.command('order.mail.check', { orderId: value.id, revision: value.revision, ...notice, sent }, options)
 const copies = email => h.messages.filter(message => String(message.to) === email).length
 /** Two people press at the same moment, on the same page. */
 const race = async (value, notice) => (await Promise.all([1, 2].map(() => h.request('/api/stall/commands', { method: 'POST', body: { type: 'order.mail.check', payload: { orderId: value.id, revision: value.revision, ...notice, sent: false } } })))).map(response => response.status).sort()
 const lost = async email => { const bought = await buy(email, { lost: true }); refuse(); return bought }

 let first = await lost('unclear@example.test')
 assert.deepEqual([first.confirmation.status, first.confirmation.unanswered, copies('unclear@example.test')], ['uncertain', true, 1])
 assert.equal((await answer(first, 'yes', { status: 400 })).error.code, 'INPUT')
 const { token } = await h.api('/api/stall/agent-token', { expiresInDays: 1 })
 assert.equal((await answer(first, true, { status: 403, as: '', headers: { authorization: 'Bearer ' + token } })).error.code, 'PERSON_REQUIRED')
 // Not found, and the next answer is lost as well: the same question stands again.
 refuse({ lost: true })
 assert.deepEqual(await race(first, { notice: 'confirmation' }), [200, 409])
 refuse()
 first = await order(first.id)
 assert.deepEqual([first.confirmation.status, first.confirmation.unanswered, copies('unclear@example.test')], ['uncertain', true, 2])
 // Found: recorded with who and when, and nothing is mailed.
 const { operator } = await h.api('/auth/session')
 first = await answer(first, true)
 assert.deepEqual([first.confirmation.status, first.mailChecked.map(({ at, ...check }) => check), copies('unclear@example.test')], ['sent', [{ notice: 'confirmation', by: operator.id }], 2])
 assert.ok(Date.parse(first.mailChecked[0].at) > Date.now() - 60_000)
 assert.equal((await answer(first, false, { status: 409 })).error.code, 'MAIL_NOT_UNCLEAR')

 // Not found, and this time it arrives.
 let second = await lost('unclear-again@example.test')
 assert.deepEqual(await race(second, { notice: 'confirmation' }), [200, 409])
 second = await order(second.id)
 assert.deepEqual([second.confirmation.status, second.mailChecked, copies('unclear-again@example.test')], ['sent', undefined, 2])

 // A mail whose answer may still come is nobody's question yet. One that was cut off long ago is.
 const tried = at => h.db.prepare("UPDATE st_orders SET value_json=json_set(value_json,'$.confirmation',json(?)) WHERE id=?").bind(JSON.stringify({ status: 'uncertain', at: new Date(at).toISOString() }), second.id).run()
 await tried(Date.now())
 assert.equal((await answer(second, false, { status: 409 })).error.code, 'MAIL_NOT_UNCLEAR')
 await tried(Date.now() - 3 * 60_000)
 assert.equal((await answer(second, true)).confirmation.status, 'sent')

 // A parcel's mail and a refund's mail answer the same question.
 let parcel = await buy('unclear-parcel@example.test')
 parcel = await h.command('shipment.prepare', { orderId: parcel.id, revision: parcel.revision, reference: 'USPS 9400 2222' })
 parcel = await h.command('shipment.approve', { orderId: parcel.id, revision: parcel.revision })
 const tracking = { notice: 'tracking', dispatchId: parcel.shipment.dispatches[0].id }, before = copies('unclear-parcel@example.test')
 refuse({ lost: true })
 parcel = await h.command('order.mail.send', { orderId: parcel.id, revision: parcel.revision, ...tracking })
 assert.deepEqual(await race(parcel, tracking), [200, 409])
 refuse()
 assert.deepEqual(await race(await order(parcel.id), tracking), [200, 409])
 assert.deepEqual([(await order(parcel.id)).shipment.dispatches[0].trackingNotice.status, copies('unclear-parcel@example.test') - before], ['submitted', 3])
 let back = await cancel('unclear-refund@example.test', { lost: true })
 refuse()
 const refund = { notice: 'cancellation', noticeId: back.customerNotices[0].id }, sent = copies('unclear-refund@example.test')
 assert.deepEqual([back.customerNotices[0].status, await race(back, refund)], ['uncertain', [200, 409]])
 back = await order(back.id)
 assert.deepEqual([back.customerNotices[0].status, copies('unclear-refund@example.test') - sent], ['submitted', 1])

 // Erasure leaves nothing to answer, nothing to send and no trace of the check.
 let gone = await cancel('unclear-gone@example.test', { lost: true })
 refuse()
 const last = { notice: 'cancellation', noticeId: gone.customerNotices[0].id }
 gone = await answer(gone, true, {}, last)
 assert.equal(gone.mailChecked.length, 1)
 await h.db.prepare("UPDATE st_orders SET value_json=json_set(value_json,'$.customerNotices[0].status','uncertain','$.customerNotices[0].unanswered',json('true')) WHERE id=?").bind(gone.id).run()
 await h.command('customer.erase', { email: 'unclear-gone@example.test', confirm: 'ERASE' })
 gone = await order(gone.id)
 assert.equal(gone.mailChecked, undefined)
 assert.equal((await answer(gone, false, { status: 409 }, last)).error.code, 'MAIL_NOT_UNCLEAR')
}
