// Isolated Pier edge for manual sales and deterministic parcel receipts, and at Stripe one payout and a Tax setup nobody has begun.
// It shows a sale from another place in its state afterwards, as Pier does.
const dispatched = new Map(), elsewhere = new Map()
const row = { currency: 'usd', created: 1775500000 }
const payout = { ...row, id: 'po_door', object: 'payout', amount: 4728, arrival_date: Date.parse('2026-04-10') / 1000, status: 'paid', automatic: true, livemode: false }
const stripe = {
 '/v1/balance': { object: 'balance', available: [], pending: [] },
 '/v1/payouts': { object: 'list', has_more: false, data: [payout] },
 '/v1/payouts/po_door': payout,
 '/v1/balance_transactions': { object: 'list', has_more: false, data: [
  { ...row, id: 'txn_out', type: 'payout', reporting_category: 'payout', amount: -4728, fee: 0, net: -4728, fee_details: [], source: null },
  { ...row, id: 'txn_door', type: 'charge', reporting_category: 'charge', amount: 4900, fee: 172, net: 4728, fee_details: [{ type: 'stripe_fee', amount: 172 }], source: { id: 'ch_door', object: 'charge', currency: 'usd', metadata: {} } },
 ] },
 '/v1/account': { id: 'acct_door', country: 'US' },
 '/v1/tax/settings': { object: 'tax.settings', status: 'pending', livemode: false, head_office: null, defaults: { tax_code: null } },
 '/v1/tax/registrations': { object: 'list', has_more: false, data: [] },
}
export default {
 async fetch(request, { fixture }) {
  const { hostname, pathname } = new URL(request.url)
  if (hostname === 'api.stripe.com') return stripe[pathname] ? Response.json(stripe[pathname]) : new Response(null, { status: 404 })
  if (pathname === '/api/pier/state') {
   const orders = [...elsewhere.values()], shipments = []
   for (const order of fixture?.orders ?? []) {
    const parcel = dispatched.get(order.id)
    if (!parcel && [fixture.reserved, fixture.held].includes(order.id)) { orders.push({ ...order, customerId: 'shop' }); continue }
    orders.push({ ...order, lines: order.lines.map(line => ({ ...line, reserved: '0', dispatched: line.quantity })) })
    shipments.push(parcel ?? {
     id: 'parcel-' + order.id, reference: 'Warehouse dispatch', orderId: order.id, createdAt: fixture.at,
     lines: order.lines.map(({ id, itemId, quantity }) => ({ orderLineId: id, itemId, quantity })),
    })
   }
   return Response.json({
    items: [{ id: 'mug', sku: 'DOOR-MUG', name: 'Stoneware mug', archived: false }], parties: [{ id: 'shop', kind: 'customer' }],
    locations: [{ id: 'shelf', kind: 'bin' }],
    positions: [{ itemId: 'mug', locationId: 'shelf', status: 'sellable', available: '100' }], orders, shipments,
   })
  }
  if (pathname !== '/api/pier/commands') return new Response(null, { status: 404 })
  const { type, commandId: id, payload } = await request.json()
  if (type === 'order.create') {
   const order = {
    id, reference: id, customerId: payload.customerId,
    lines: payload.lines.map(line => ({ ...line, id: id + '-1', reserved: line.quantity, dispatched: '0', cancelled: '0' })),
   }
   if (id.startsWith('stall-elsewhere-') && !elsewhere.has(id)) elsewhere.set(id, { ...order, channel: payload.channel, customerPO: payload.customerPO, createdAt: new Date().toISOString() })
   return Response.json({ result: elsewhere.get(id) ?? order })
  }
  if (type === 'dispatch.create' && payload.orderId === fixture.reserved) {
   const order = fixture.orders.find(o => o.id === payload.orderId)
   const lines = order.lines.map(({ id, quantity }) => ({ orderLineId: id, quantity }))
   if (JSON.stringify(lines) !== JSON.stringify(payload.lines)) return new Response(null, { status: 409 })
   if (!dispatched.has(order.id)) dispatched.set(order.id, {
    id, orderId: order.id, reference: payload.shipmentReference, createdAt: new Date().toISOString(),
    lines: lines.map(line => ({ ...line, itemId: 'mug' })),
   })
   return Response.json({ result: dispatched.get(order.id) })
  }
  return new Response(null, { status: 400 })
 },
}
