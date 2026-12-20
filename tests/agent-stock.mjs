// Isolated Pier edge for the signed door's manual-sale fixture.
export default {
 async fetch(request, { fixture }) {
  const { pathname } = new URL(request.url)
  if (pathname === '/api/pier/state') return Response.json({
   items: [{ id: 'mug', sku: 'DOOR-MUG', archived: false }], parties: [{ id: 'shop', kind: 'customer' }],
   locations: [{ id: 'shelf', kind: 'bin' }],
   positions: [{ itemId: 'mug', locationId: 'shelf', status: 'sellable', available: '100' }],
   orders: fixture ? [{ ...fixture, lines: fixture.lines.map(line => ({ ...line, reserved: '0', dispatched: line.quantity })) }] : [],
   shipments: fixture ? [{
    id: 'parcel-' + fixture.id, reference: 'Warehouse dispatch', orderId: fixture.id,
    lines: fixture.lines.map(({ id, itemId, quantity }) => ({ orderLineId: id, itemId, quantity })),
   }] : [],
  })
  if (pathname !== '/api/pier/commands') return new Response(null, { status: 404 })
  const { type, commandId: id, payload } = await request.json()
  if (type === 'order.create') return Response.json({ result: {
   id, reference: id, customerId: payload.customerId,
   lines: payload.lines.map(line => ({ ...line, id: id + '-1', reserved: line.quantity, dispatched: '0', cancelled: '0' })),
  } })
  return new Response(null, { status: 400 })
 },
}
