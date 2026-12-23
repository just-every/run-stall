export default async function prepare({ request, origin, cookie, fixtures, email }) {
 async function command(type, payload) {
  const response = await request(new URL('/api/stall/commands', origin).href, {
   method: 'POST', headers: { cookie, origin, 'content-type': 'application/json' },
   body: JSON.stringify({ type, payload }),
  })
  if (type === 'product.prepare' && response.status === 409) return null
  if (response.status !== 200) throw Error('Door fixture failed at ' + type + ' (' + response.status + ')')
  return (await response.json()).result
 }
 // Keep the published SKU between phases, but give each proposal a fresh order.
 const sku = 'DOOR-MUG'
 const key = 'pier_stall_' + (crypto.randomUUID() + crypto.randomUUID()).replaceAll('-', '')
 await command('connection.pier', { origin: 'https://stock.example.test', key })
 await command('connection.stripe', { secretKey: 'sk_' + 'test_door', webhookSecret: 'whsec' + '_door' })
 const product = await command('product.prepare', { sku, name: 'Stoneware mug', description: '', unitCents: 2450, active: true })
 if (product) await command('product.approve', { sku, revision: product.revision })
 const purchase = customerEmail => command('order.manual', {
  idempotencyKey: crypto.randomUUID(), customerEmail, name: 'Test Buyer',
  address: { line1: '1 Test Lane', city: 'Austin', state: 'TX', postal_code: '78702', country: 'US' },
  lines: [{ sku, quantity: 2 }], expectedTotalCents: 4900, amountCents: 4900, method: 'cash', receivedOn: '2025-01-01',
 })
 const sale = await purchase('buyer@example.test'), returned = await purchase(email), reserved = await purchase('buyer@example.test')
 const inspected = await purchase(email), question = await purchase('question@example.test')
 await fixtures.set('https://stock.example.test', { orders: [sale.reservation, inspected.reservation, returned.reservation, reserved.reservation, question.reservation],
  reserved: reserved.reservation.id, held: question.reservation.id, at: new Date().toISOString() })
 await command('order.reconcile', { orderId: returned.id })
 const policy = await request(new URL('/api/stall/return-policy', origin).href)
 if (!(await policy.json()).configured)
  await command('return.policy.save', { windowDays: 30, condition: 'Unused', returnShipping: 'Return to shop' })
 async function intake(orderId) {
  const response = await request(new URL('/api/stall/returns/requests', origin).href, {
   method: 'POST', headers: { cookie, origin, 'content-type': 'application/json' },
   body: JSON.stringify({ orderId, kind: 'return', lines: [{ sku, quantity: 1, reason: 'changed_mind' }] }),
  })
  if (response.status !== 201) throw Error('Could not request the return')
  return (await response.json()).case.id
 }
 const requestId = await intake(returned.id)
 await command('order.reconcile', { orderId: inspected.id })
 const caseId = await intake(inspected.id)
 const revision = async () => {
  const desk = await request(new URL('/api/stall/returns', origin).href, { headers: { cookie } })
  return (await desk.json()).cases.find(c => c.id === caseId).revision
 }
 await command('return.decide', { caseId, revision: await revision(), decision: 'accept', explanation: 'Within policy' })
 await command('return.inspect', { caseId, revision: await revision(),
  groups: [{ sku, quantity: 1, condition: 'resellable', disposition: 'quarantine', approved: true }] })
 await command('order.reconcile', { orderId: sale.id })
 const state = await request(new URL('/api/stall/state', origin).href, { headers: { cookie } })
 const { products, orders } = await state.json(), current = products.find(product => product.id === sku)
 if (!await command('product.prepare', { sku, revision: current.revision, name: 'Stoneware mug', description: 'Blue glaze', unitCents: 2450, active: true }))
  throw Error('Could not prepare the exact publication fixture')
 return { values: { sale: { id: sale.id }, reserved: { id: reserved.id }, question: { id: question.id, email: 'question@example.test' },
  inspected: { caseId, orderId: inspected.id, revision: orders.find(order => order.id === inspected.id).revision }, request: { id: requestId }, newProduct: { handle: crypto.randomUUID(), sku: 'CUP-' + crypto.randomUUID() } } }
}
