export default async function prepare({ request, origin, cookie, fixtures }) {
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
 const product = await command('product.prepare', { sku, name: 'Stoneware mug', description: '', unitCents: 2450, active: true })
 if (product) await command('product.approve', { sku, revision: product.revision })
 const sale = await command('order.manual', {
  idempotencyKey: crypto.randomUUID(), customerEmail: 'buyer@example.test', name: 'Test Buyer',
  address: { line1: '1 Test Lane', city: 'Austin', state: 'TX', postal_code: '78702', country: 'US' },
  lines: [{ sku, quantity: 2 }], expectedTotalCents: 4900, amountCents: 4900, method: 'cash', receivedOn: '2025-01-01',
 })
 // Observe the warehouse's dispatch through the normal reconciliation command.
 await fixtures.set('https://stock.example.test', sale.reservation)
 await command('order.reconcile', { orderId: sale.id })
 const state = await request(new URL('/api/stall/state', origin).href, { headers: { cookie } })
 const current = (await state.json()).products.find(product => product.id === sku)
 if (!await command('product.prepare', { sku, revision: current.revision, name: 'Stoneware mug', description: 'Blue glaze', unitCents: 2450, active: true }))
  throw Error('Could not prepare the exact publication fixture')
 return { values: { sale: { id: sale.id } } }
}
