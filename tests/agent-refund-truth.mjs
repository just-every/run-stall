// Money goes back once and every report says so, also when a person refunds in Stripe itself.
// Only Stripe is stood in for, at the network edge, with the shapes its API returns.
import assert from 'node:assert/strict'

const write = args => ({ ...args, idempotency_key: crypto.randomUUID() })

export async function checkRefundTruth({ shop, edge, sku, act, buy, at, send, approve, paidBack, totals }) {
 const minute = async () => assert.equal((await (await shop.mf.getWorker()).scheduled({ scheduledTime: new Date(), cron: '* * * * *' })).outcome, 'ok')
 const sessionOf = id => [...edge.sessions.values()].find(entry => entry.client_reference_id === id)
 const sent = async email => { const id = await buy(email); await send(id); return id }
 const draft = async (id, amountCents) => act('refund.prepare', write({ ...await at(id), amountCents, reason: 'Late delivery' }))
 const read = orderId => act('order.read', { orderId })
 const steps = async id => (await act('work.list')).steps.filter(step => step.orderId === id).map(({ do: kind, by, amountCents }) => [kind, by, amountCents])
 const record = async (id, lines, options) => shop.command('refund.record', { ...await at(id), reason: 'Refunded by phone', ...(lines ? { lines } : {}) }, options)
 const money = async () => {
  const { currencies: [{ netRecordedCents, stripeNetCents, storeCreditNetCents, refundsToRecordCents }] } = await totals()
  assert.equal(netRecordedCents, stripeNetCents + storeCreditNetCents)
  return [stripeNetCents, refundsToRecordCents]
 }
 const letters = email => shop.messages.filter(({ to }) => JSON.stringify(to).includes(email)).map(({ subject }) => subject).filter(subject => /refund/i.test(subject))

 // The owner refunds one cup in Stripe while the agent's draft waits. The yes that follows within the minute sends nothing.
 const dee = await sent('dee@example.test'), [before, open] = await money()
 const waiting = await draft(dee, 2000)
 edge.refundInStripe(sessionOf(dee), 2450)
 assert.equal((await approve(waiting, { status: 409 })).error.code, 'STRIPE_REFUND')
 assert.equal(await paidBack(dee), 2450)
 assert.deepEqual(await money(), [before - 2450, open + 2450], 'the money is not counted as kept while nobody has recorded it')
 const seen = await read(dee)
 assert.deepEqual([seen.netRecordedCents, seen.refunds.map(refund => refund.status), seen.refundedInStripe.map(refund => [refund.status, refund.amountCents])], [2450, ['draft'], [['succeeded', 2450]]])
 assert.deepEqual(await steps(dee), [['settle_refund', 'person', 2450]])
 // Which goods it was for is the person's to say, and their price has to be what Stripe paid.
 assert.equal((await record(dee, [{ sku, quantity: 2 }], { status: 400 })).error.code, 'LINES')
 await record(dee, [{ sku, quantity: 1 }])
 const recorded = await read(dee)
 assert.deepEqual([recorded.netRecordedCents, recorded.lines[0].refundedQuantity, recorded.refundedInStripe], [2450, 1, undefined])
 assert.deepEqual([await money(), await steps(dee)], [[before - 2450, open], []])

 // Stripe pays, its answer is lost, and two people press again.
 const eve = await sent('eve@example.test'), lost = await draft(eve, 2000)
 edge.loseNextRefundResponse()
 await approve(lost).catch(() => {})
 await Promise.allSettled([approve(lost), shop.command('order.reconcile', { orderId: eve })])
 await minute()
 const [paid] = (await read(eve)).refunds
 assert.deepEqual([await paidBack(eve), paid.status], [2000, 'succeeded'])

 // Days later the bank sends it back: the buyer has nothing, so it stands open again until a person approves a new one.
 const [kept] = await money()
 edge.failRefundLater([...edge.refunds.values()].find(refund => refund.payment_intent === sessionOf(eve).payment_intent).id)
 await minute(); await minute()
 assert.deepEqual([(await read(eve)).refunds[0].status, await steps(eve), await money()], ['failed', [['finish_refund', 'person', 2000]], [kept + 2000, open]])
 assert.deepEqual(letters('eve@example.test'), ['Your refund', 'Your refund did not go through'])
 await approve(await draft(eve, 2000))
 assert.deepEqual([await paidBack(eve), await steps(eve), await money()], [2000, [], [kept, open]])
}
