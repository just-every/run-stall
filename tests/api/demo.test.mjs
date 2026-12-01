import test from 'node:test'
import assert from 'node:assert/strict'
import { resolve, join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { archive, installation, restore } from './harness.mjs'
import { deliverWebhook, publish, purchase, stripeEdge } from './network.mjs'

test('DEMO-001: a lived-in demo seeds once and commerce/invitations send nothing', async () => {
 const outbound=[]
 const h=await installation({entry:resolve('tests/api/demo-worker.ts'),bindings:{RER_DEMO:'1'},outboundService:async request=>{outbound.push(`${request.method} ${new URL(request.url).host}`);return new Response('demo requests must not leave',{status:599})}})
 try {
  const state=await h.api('/api/stall/state')
  assert.deepEqual(state.connections,{pier:true,stripe:true,webhook:true})
  assert.equal(state.shipmentSync.error,undefined,'the demo stock provider must return coherent shipment lines')
  assert.equal(state.products.length,15)
  assert.ok(state.products.some(p=>p.value.active))
  assert.ok(state.products.some(p=>p.value.draft))
  for(const status of ['checkout_pending','paid','awaiting_payment','reserved','shipped','shortfall'])assert.ok(state.orders.some(o=>o.status===status),`sample orders include ${status}`)
  assert.ok(Math.min(...state.orders.map(o=>Date.parse(o.createdAt)))<Date.now()-28*86400000)
  assert.ok(state.audit.some(e=>e.actor.startsWith('agent:')))
  assert.ok((await h.api('/api/stall/agent-token')).grants.length>0)
  const again=await h.api('/api/stall/state')
  assert.deepEqual(again.products,state.products)
  assert.deepEqual(again.orders,state.orders)
  assert.deepEqual(again.audit,state.audit)
  assert.ok(state.orders.some(o=>o.refunds.some(r=>r.status==='succeeded')))
  // A person approves the refund the shop's agent prepared: Stripe refunds the customer (mocked).
  const waiting=state.orders.find(o=>o.refunds.some(r=>r.status==='draft'))
  const refunded=await h.command('refund.approve',{orderId:waiting.id,revision:waiting.revision})
  assert.equal(refunded.refunds.at(-1).status,'succeeded')
  assert.match(refunded.refunds.at(-1).stripeId,/^re_demo_/)
  // Approving a packed order's shipping dispatches it through Pier (mocked).
  const packed=state.orders.find(o=>o.shipment?.status==='draft')
  const shipped=await h.command('shipment.approve',{orderId:packed.id,revision:packed.revision})
  assert.equal(shipped.status,'shipped')
  // A shopper buys from the public shop: Checkout is paid at once and stock is reserved.
  const shop=await h.api('/api/stall/catalogue')
  const mug=shop.items.find(i=>i.sku==='SC-MUG-SALT')
  assert.ok(shop.checkoutReady&&Number(mug.available)>=2)
  const paid=await h.api('/api/stall/checkout',{customerEmail:'shopper@example.test',lines:[{sku:mug.sku,quantity:2}],expectedTotalCents:2*mug.unitCents,idempotencyKey:crypto.randomUUID()})
  assert.match(paid.url,/^\/order\?checkout=success&orderId=/)
  assert.equal(paid.status,'reserved')
  assert.equal(Number((await h.api('/api/stall/catalogue')).items.find(i=>i.sku===mug.sku).available),Number(mug.available)-2)
  // Inviting a teammate is accepted and no mail reaches the provider.
  await h.api('/auth/invite',{email:'ellie@example.test',displayName:'Ellie',role:'admin',returnTo:'/app'},{status:202})
  assert.equal(h.messages.length,0)
  assert.deepEqual(outbound,[])
 }finally{await h.close()}
})


test('DEMO-001: an ordinary installation stays empty and production build/deploy refuse demo mode',async()=>{
 const fresh=await installation({entry:resolve('tests/api/demo-worker.ts')})
 const home=await mkdtemp(join(tmpdir(),'stall-demo-refusal-'))
 try {
  const state=await fresh.api('/api/stall/state')
  assert.deepEqual(state.products,[])
  assert.deepEqual(state.orders,[])
  assert.deepEqual(state.audit,[])
  assert.deepEqual((await fresh.api('/api/stall/agent-token')).grants,[])
  assert.deepEqual((await fresh.api('/api/stall/catalogue')).items,[])
  for(const verb of ['build','deploy']) {
   const result=spawnSync(process.execPath,[resolve('node_modules/@runeditrun/rer/global/rer.mjs'),verb,'--json'],{
    env:{...process.env,HOME:home,RER_DEMO:'1'},encoding:'utf8',timeout:30000,
   })
   assert.equal(result.error,undefined)
   assert.notEqual(result.status,0,`production ${verb} must refuse RER_DEMO`)
   const events=result.stdout.trim().split('\n').flatMap(line=>{try{return [JSON.parse(line)]}catch{return []}})
   assert.ok(events.some(e=>e.event==='error'&&e.code==='safety_refusal'&&/RER_DEMO/.test(e.message)),`production ${verb} must name demo mode as the refusal`)
  }
 }finally{await fresh.close();await rm(home,{recursive:true,force:true})}
})

async function prepareStoreStock(h, sku, counts) {
 const draft = await h.command('product.prepare', {
  sku, name: 'Shop-made cups', description: '', unitCents: 2400, active: true,
  details: {
   options: [{ name: 'Glaze', values: ['Blue', 'White'] }],
   variants: ['Blue', 'White'].map(glaze => ({ sku: `${sku}-${glaze}`, options: { Glaze: glaze } })),
  },
 })
 for (const [glaze, onHand] of Object.entries(counts)) {
  await h.command('stock.set', { productSku: sku, sku: `${sku}-${glaze}`, revision: null, onHand, reason: 'received' })
 }
 await h.command('product.approve', { sku, revision: draft.revision })
 return async () => h.api('/api/stall/stock?productSku=' + encodeURIComponent(sku))
}

test('STOCK-003: demo shoppers race for the last store-managed unit and repeated fulfillment deducts once', async () => {
 const outbound = []
 const h = await installation({ entry: resolve('tests/api/demo-worker.ts'), bindings: { RER_DEMO: '1' }, outboundService: async request => {
  outbound.push(new URL(request.url).host)
  return new Response('demo requests must not leave', { status: 599 })
 } })
 try {
  const stock = await prepareStoreStock(h, 'LOCAL-CUP', { Blue: 2, White: 3 })
  const blue = 'LOCAL-CUP-Blue', white = 'LOCAL-CUP-White'
  const original = (await stock()).balances.find(row => row.sku === blue)
  const adjustment = { productSku: 'LOCAL-CUP', sku: blue, onHand: 1, reason: 'damaged', revision: original.revision }
  await h.command('stock.set', adjustment)
  assert.equal((await h.command('stock.set', adjustment, { status: 409 })).error.code, 'CHANGED')
  await h.api('/api/stall/stock?productSku=LOCAL-CUP', undefined, { as: '', status: 401 })
  await h.command('stock.set', adjustment, { as: '', status: 401 })

  const cart = email => ({
   customerEmail: email, idempotencyKey: crypto.randomUUID(),
   lines: [{ sku: blue, quantity: 1 }], expectedTotalCents: 2400,
  })
  const shoppers = [cart('first@example.test'), cart('second@example.test')]
  const checkouts = await Promise.all(shoppers.map(body => h.request('/api/stall/checkout', { as: '', method: 'POST', body })))
  const results = await Promise.all(checkouts.map(response => response.json()))
  assert.deepEqual(checkouts.map(response => response.status).sort(), [200, 409], JSON.stringify(results))
  assert.equal(results.find(result => result.error)?.error.code, 'STOCK')
  const paid = results.find(result => result.orderId)
  assert.equal(paid.status, 'reserved')
  assert.deepEqual((await stock()).balances.map(({ sku, onHand, committed, available }) => [sku, onHand, committed, available]), [[blue, 1, 1, 0], [white, 3, 0, 3]])
  const available = (await h.api('/api/stall/catalogue', undefined, { as: '' })).items
  assert.equal(available.find(item => item.sku === blue).available, '0')
  assert.equal(available.find(item => item.sku === white).available, '3')

  const order = (await h.api('/api/stall/state')).orders.find(order => order.id === paid.orderId)
  assert.equal(order.pierOrigin, undefined)
  assert.ok(order.payment)
  const committed = (await stock()).balances.find(row => row.sku === blue)
  assert.equal((await h.command('stock.set', { ...adjustment, onHand: 0, revision: committed.revision }, { status: 409 })).error.code, 'STOCK_COMMITTED')
  const draft = await h.command('shipment.prepare', { orderId: order.id, revision: order.revision, reference: 'USPS 940012345678' })
  assert.equal((await h.command('shipment.approve', { orderId: order.id, revision: order.revision }, { status: 409 })).error.code, 'CHANGED')
  const approval = { orderId: order.id, revision: draft.revision }
  const shipments = await Promise.all([h.command('shipment.approve', approval), h.command('shipment.approve', approval)])
  const shipped = await h.command('shipment.approve', approval)
  assert.equal((await h.command('shipment.approve', { ...approval, revision: order.revision }, { status: 409 })).error.code, 'CHANGED')
  assert.ok(shipments.every(result => result.shipment.fulfilledAt === shipped.shipment.fulfilledAt))
  assert.equal(shipped.shipment.reference, 'USPS 940012345678')
  assert.equal(shipped.status, 'shipped')
  const state = await stock()
  assert.deepEqual(state.balances.map(({ sku, onHand, committed, available }) => [sku, onHand, committed, available]), [[blue, 0, 0, 0], [white, 3, 0, 3]])
  assert.deepEqual(state.history.filter(move => move.sku === blue).map(({ before, after, reason }) => [before, after, reason]), [[1, 0, 'fulfilled'], [2, 1, 'damaged'], [0, 2, 'received']])
  assert.deepEqual(outbound, [])
 } finally { await h.close() }
})

test('STOCK-003: with Pier disconnected an unpaid checkout holds stock, releases on expiry and fences late payment', async () => {
 const webhookKey = 'stock-fixture-signature'
 const edge = stripeEdge({ forward: () => assert.fail('Only Stripe should be called') })
 const h = await installation({ bindings: { STRIPE_SECRET_KEY: 'sk_test_stock_fixture', STRIPE_WEBHOOK_SECRET: webhookKey }, outboundService: edge.handle })
 try {
  assert.equal((await h.api('/api/stall/state')).connections.pier, false)
  const stock = await prepareStoreStock(h, 'NO-PIER', { Blue: 1, White: 0 })
  const sku = 'NO-PIER-Blue'
  assert.equal((await h.api('/api/stall/catalogue', undefined, { as: '' })).checkoutReady, true)
  const first = await purchase(h, edge, { skus: [sku], quantities: [1] })
  assert.equal(first.status, 'awaiting_payment')
  const balance = async () => (await stock()).balances.find(row => row.sku === sku)
  const quantities = async () => { const { onHand, held, committed, available } = await balance(); return [onHand, held, committed, available] }
  assert.deepEqual(await quantities(), [1, 1, 0, 0])
  assert.equal(edge.sessions.size, 1)
  const competing = await h.api('/api/stall/checkout', { customerEmail: 'competing@example.test', idempotencyKey: crypto.randomUUID(), lines: [{ sku, quantity: 1 }] }, { as: '', status: 409 })
  assert.match(competing.error.message, /next hold expires in about \d+ minutes/)
  const heldItem = (await h.api('/api/stall/catalogue', undefined, { as: '' })).items.find(item => item.sku === sku)
  assert.equal(heldItem.available, '0')
  assert.ok(heldItem.nextHoldExpiresAt > Date.now() / 1000)
  assert.equal(edge.sessions.size, 1)
  const expired = await deliverWebhook(h, webhookKey, edge.expire(first.session.id), { type: 'checkout.session.expired' })
  assert.equal(expired.response.status, 200, JSON.stringify(expired.value))
  assert.deepEqual(await quantities(), [1, 0, 0, 1])
  const other = await purchase(h, edge, { skus: [sku], quantities: [1], email: 'other@example.test' })
  const late = await deliverWebhook(h, webhookKey, edge.pay(first.session.id))
  assert.equal(late.response.status, 200, JSON.stringify(late.value))
  assert.equal(late.value.status, 'shortfall')
  assert.deepEqual(await quantities(), [1, 1, 0, 0])
  const session = edge.pay(other.session.id)
  const results = await Promise.all([deliverWebhook(h, webhookKey, session), deliverWebhook(h, webhookKey, session)])
  assert.ok(results.every(result => result.response.status === 200 && result.value.status === 'reserved'), JSON.stringify(results.map(result => result.value)))
  assert.deepEqual(await quantities(), [1, 0, 1, 0])
 } finally { await h.close() }
})

test('STOCK-003: local sales survive a Pier outage and stock restores with one fulfillment per commitment', async () => {
 const webhookKey = 'stock-restore-fixture-signature'
 const bindings = { STRIPE_SECRET_KEY: 'sk_test_stock_fixture', STRIPE_WEBHOOK_SECRET: webhookKey }
 let pierUp = true
 const edge = stripeEdge({ forward: async request => {
  assert.equal(new URL(request.url).pathname, '/api/pier/state')
  return pierUp ? Response.json({
   items: [{ id: 'warehouse-cup', sku: 'WAREHOUSE' }], locations: [{ id: 'bin', kind: 'bin' }],
   positions: [{ itemId: 'warehouse-cup', locationId: 'bin', status: 'sellable', available: '4' }],
   parties: [{ id: 'shop', kind: 'customer' }],
  }) : new Response('Pier offline', { status: 503 })
 } })
 const source = await installation({ bindings: { ...bindings, PIER_ORIGIN: 'https://pier.example.test', PIER_SESSION: 'pier_channel=stock-fixture', PIER_CUSTOMER_ID: 'shop' }, outboundService: edge.handle })
 let destination
 try {
  await publish(source, 'WAREHOUSE', 'Warehouse cup', 1800)
  const stock = await prepareStoreStock(source, 'LOCAL-RESTORE', { Blue: 2, White: 3 })
  const sku = 'LOCAL-RESTORE-Blue'
  assert.ok((await source.api('/api/stall/catalogue')).items.some(item => item.sku === 'WAREHOUSE'))
  pierUp = false
  const unavailable = await source.api('/api/stall/checkout', { customerEmail: 'buyer@example.test', idempotencyKey: crypto.randomUUID(), lines: [{ sku: 'WAREHOUSE', quantity: 1 }] }, { as: '', status: 503 })
  assert.equal(unavailable.error.code, 'PIER_UNAVAILABLE')
  const mixed = await source.api('/api/stall/catalogue')
  assert.equal(mixed.pierUnavailable, true)
  assert.deepEqual(mixed.items.map(item => item.sku), [sku, 'LOCAL-RESTORE-White'])
  const checkout = await purchase(source, edge, { skus: [sku], quantities: [1] })
  assert.equal((await deliverWebhook(source, webhookKey, edge.pay(checkout.session.id))).value.status, 'reserved')

  destination = await installation({ bindings, outboundService: async () => assert.fail('Local fulfillment must not contact Pier or Stripe') })
  const catalog = await (await source.request('/api/stall/imports/catalog.csv')).text()
  const localRow = catalog.split('\n').find(row => row.startsWith('"product","LOCAL-RESTORE",'))
  assert.ok(localRow)
  const csv = 'Kind,ID,Value\n' + localRow + '\n'
  const preview = await destination.api('/api/stall/imports/preview', { csv })
  assert.match(preview.plan.entries[0].rejection, /missing the store-managed authority/)

  await restore(destination, await archive(source))
  const sourceRecord = await source.api('/api/stall/exports/records')
  const restoredRecord = await destination.api('/api/stall/exports/records')
  assert.deepEqual(restoredRecord.localStock, sourceRecord.localStock)
  assert.equal(restoredRecord.localStock.location, 'Main stockroom')
  const order = (await destination.api('/api/stall/state')).orders.find(row => row.id === checkout.orderId)
  const editedCsv = csv.replace('Shop-made cups', 'Restored cups')
  const review = await destination.api('/api/stall/imports/preview', { csv: editedCsv })
  assert.equal(review.counts.mapped, 1)
  const applied = await destination.api('/api/stall/imports/apply', { csv: editedCsv, fingerprint: review.fingerprint, reviewedAt: review.reviewedAt })
  assert.equal(applied.state, 'completed')
  assert.equal((await destination.api('/api/stall/catalogue')).products.find(row => row.sku === 'LOCAL-RESTORE').name, 'Restored cups')
  const draft = await destination.command('shipment.prepare', { orderId: order.id, revision: order.revision, reference: 'Local shipment 1' })
  const approval = { orderId: order.id, revision: draft.revision }
  const shipped = await destination.command('shipment.approve', approval)
  assert.equal((await destination.command('shipment.approve', approval)).shipment.fulfilledAt, shipped.shipment.fulfilledAt)
  const records = await destination.api('/api/stall/exports/records')
  assert.equal(records.orders.find(row => row.id === order.id).shipment.fulfilledAt, shipped.shipment.fulfilledAt)
  assert.equal(records.orders.find(row => row.id === order.id).lines[0].stockAuthority, 'local')
  assert.deepEqual(records.localStock.movements.filter(move => move.orderId === order.id).map(({ before, after, reason }) => [before, after, reason]), [[2, 1, 'fulfilled']])
  assert.equal((await stock()).balances.find(row => row.sku === sku).committed, 1, 'the receiving installation has its own ledger')
 } finally { await destination?.close(); await source.close() }
})

test('STOCK-003: catalog undo keeps draft products with later store-managed counts', async () => {
 const h = await installation()
 try {
  const inputs = [
   ['LOCAL-NATIVE', 'Kind,ID,Value\nproduct,LOCAL-NATIVE,"{""sku"":""LOCAL-NATIVE"",""name"":""New draft"",""description"":"""",""unitCents"":2400,""stockMode"":""preserve"",""publication"":""draft""}"\n'],
   ['LOCAL-LEGACY', 'Handle,Title,Body (HTML),Variant SKU,Variant Price,Published\nlocal-legacy,New draft,,LOCAL-LEGACY,24.00,FALSE\n'],
  ]
  for (const [sku, csv] of inputs) {
   const preview = await h.api('/api/stall/imports/preview', { csv })
   const job = await h.api('/api/stall/imports/apply', { csv, fingerprint: preview.fingerprint, reviewedAt: preview.reviewedAt })
   assert.equal(job.state, 'completed')
   await h.command('stock.set', { sku, productSku: sku, onHand: 8, revision: null, reason: 'received' })
   assert.equal((await h.api(`/api/stall/imports/${job.id}/undo`, {})).state, 'undone')
   const { undoReport } = await h.api(`/api/stall/imports/${job.id}`)
   assert.match(JSON.stringify(undoReport), /st_local_stock/)
   assert.ok((await h.api('/api/stall/state')).products.some(row => row.id === sku))
   assert.equal((await h.api('/api/stall/stock?productSku=' + sku)).balances[0].onHand, 8)
  }
 } finally { await h.close() }
})
