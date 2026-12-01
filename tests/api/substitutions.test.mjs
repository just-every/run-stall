import assert from 'node:assert/strict'
import test from 'node:test'
import { installation } from './harness.mjs'
import { publish,purchase,stripeEdge } from './network.mjs'
import { volumeStock } from './volume-stock.mjs'

test('AI-001: a verified shopper accepts one exact stock substitution after staff approval and a fresh check',async()=>{
 const email='shopper@example.test'
 const stock=volumeStock(['ORIGINAL','ALTERNATE-A','ALTERNATE-B','WRONG-PRICE'],{reserveAvailable:true})
 let stockUnavailable=false
 const edge=stripeEdge({forward:request=>stockUnavailable?new Response(null,{status:503}):stock.forward(request)})
 const h=await installation({
  bindings:{PIER_ORIGIN:'https://stock.example.test',PIER_SESSION:'test-network-edge',PIER_CUSTOMER_ID:'shop',STRIPE_SECRET_KEY:'test-network-edge',STRIPE_WEBHOOK_SECRET:'test-signature-edge'},
  outboundService:edge.handle,
 })
 try {
  await publish(h,'ORIGINAL','Blue ceramic mug',2450)
  await publish(h,'ALTERNATE-A','Green ceramic mug',2450)
  await publish(h,'ALTERNATE-B','Pink ceramic mug',2450)
  await publish(h,'WRONG-PRICE','Red ceramic mug',2451)
  const shopper=await h.signIn(email),foreign=await h.signIn('different-shopper@example.test')
  const grant=await h.api('/api/stall/agent-token',{})
  const agent={as:'',headers:{authorization:`Bearer ${grant.token}`}}
  const order=await purchase(h,edge,{skus:['ORIGINAL'],quantities:[2],email})
  const current=async()=>(await h.api('/api/stall/state')).orders.find(record=>record.id===order.orderId)
  const orderPath='/api/stall/account/orders/'+order.orderId
  const own=async()=>(await h.api(orderPath,undefined,{as:shopper})).order
  const propose=(record,options=agent)=>h.command('substitution.propose',{orderId:record.id,revision:record.revision},options)
  const approve=(record,options)=>h.command('substitution.approve',{orderId:record.id,revision:record.revision,offerId:record.substitution.id},options)
  const accept=(offerId,options={})=>h.api(orderPath+'/substitution',{offerId},{as:shopper,...options})
  assert.equal((await propose(await current(),{...agent,status:409})).error.code,'SUBSTITUTION_ORDER')

  stock.setAvailable('ORIGINAL','0')
  edge.pay(order.session.id)
  await h.api('/api/stall/checkout/confirm',{orderId:order.orderId},{as:''})
  const paid=await current()
  assert.equal(paid.status,'shortfall')
  assert.equal(paid.reservation.lines[0].reserved,'0')
  const reserveWrites=edge.pierCalls.length,stripeWrites=edge.calls.filter(call=>call.method==='POST').length

  const original=stock.orders.get(paid.reservation.id)
  original.lines[0].reserved='1'
  assert.equal((await propose(paid,{...agent,status:409})).error.code,'SUBSTITUTION_RESERVATION')
  original.lines[0].reserved='0'
  stock.setAvailable('ALTERNATE-A','1')
  stock.setAvailable('ALTERNATE-B','0')
  assert.equal((await propose(paid,{...agent,status:409})).error.code,'SUBSTITUTION_STOCK')
  stock.setAvailable('ALTERNATE-A','2')

  const proposed=await propose(paid)
  const firstOffer=proposed.substitution.id
  assert.equal(proposed.substitution.status,'proposed')
  assert.match(proposed.substitution.proposedBy,/^agent:/)
  assert.equal(proposed.substitution.shipmentDraft,undefined)
  assert.equal((await own()).substitution,undefined)
  assert.equal((await accept(firstOffer,{status:409})).error.code,'SUBSTITUTION_CHANGED')
  assert.equal((await approve(proposed,{...agent,status:403})).error.code,'PERSON_REQUIRED')
  assert.equal((await approve({...proposed,revision:paid.revision},{status:409})).error.code,'CHANGED')

  const approved=await approve(proposed)
  assert.equal(approved.substitution.status,'offered')
  assert.equal(approved.substitution.shipmentDraft,undefined)
  assert.deepEqual((await own()).substitution.changes,[{
   original:{sku:'ORIGINAL',name:'Blue ceramic mug',quantity:2,unitCents:2450},
   replacement:{sku:'ALTERNATE-A',name:'Green ceramic mug',quantity:2,unitCents:2450},
  }])
  assert.equal((await own()).substitution.approval,undefined)
  const guest=await h.api('/api/stall/account/guest-order-link',{orderId:order.orderId},{as:shopper})
  const guestAccess={as:'',headers:{'X-Stall-Order-Token':guest.token}}
  assert.equal((await h.api('/api/stall/guest-order',undefined,guestAccess)).order.substitution.id,firstOffer)
  await accept(firstOffer,{...guestAccess,status:401})
  await accept(firstOffer,{as:foreign,status:404})
  await accept(firstOffer,{headers:{origin:'https://foreign.example.test'},status:403})
  await accept(firstOffer,{...agent,status:401})

  stock.setAvailable('ALTERNATE-A','1')
  assert.equal((await accept(firstOffer,{status:409})).error.code,'SUBSTITUTION_STALE')
  assert.equal((await current()).substitution.shipmentDraft,undefined)
  stock.setAvailable('ALTERNATE-B','2')
  const fresh=await approve(await propose(await current()))
  const offerId=fresh.substitution.id
  assert.notEqual(offerId,firstOffer)
  assert.equal((await accept(firstOffer,{status:409})).error.code,'SUBSTITUTION_CHANGED')
  const results=await Promise.all([accept(offerId),accept(offerId)])
  assert.ok(results.every(result=>result.order.substitution.status==='accepted'))
  const accepted=await current(),draft=accepted.substitution.shipmentDraft
  assert.equal(draft.offerId,offerId)
  assert.deepEqual(draft.lines.map(({sku,quantity,unitCents})=>({sku,quantity,unitCents})),[{sku:'ALTERNATE-B',quantity:2,unitCents:2450}])
  assert.deepEqual(accepted.lines,paid.lines)
  assert.equal(accepted.totalCents,paid.totalCents)
  assert.equal(accepted.shipment,undefined)
  await accept(offerId)
  assert.equal((await current()).substitution.shipmentDraft.id,draft.id)
  assert.equal((await h.api('/api/stall/state')).audit.filter(event=>event.subject===paid.id&&event.action==='substitution.accepted-and-drafted').length,1)
  const exported=await h.api('/api/stall/exports/records')
  assert.equal(exported.orders.find(record=>record.id===paid.id).substitution.shipmentDraft.id,draft.id)
  await h.command('order.reconcile',{orderId:paid.id})
  assert.equal((await h.command('shipment.prepare',{orderId:paid.id,revision:accepted.revision,reference:'original'},{status:409})).error.code,'SUBSTITUTION_ACCEPTED')
  assert.equal(edge.pierCalls.length,reserveWrites)
  assert.equal(edge.calls.filter(call=>call.method==='POST').length,stripeWrites)

  // A paid order whose original stock request was never sent can use the same flow.
  stock.setAvailable('ORIGINAL','2')
  const delayed=await purchase(h,edge,{skus:['ORIGINAL'],quantities:[2],email})
  stock.setAvailable('ORIGINAL','0')
  stockUnavailable=true
  edge.pay(delayed.session.id)
  assert.equal((await h.api('/api/stall/checkout/confirm',{orderId:delayed.orderId},{as:''})).status,'paid')
  stockUnavailable=false
  const unreserved=(await h.api('/api/stall/state')).orders.find(record=>record.id===delayed.orderId)
  assert.equal(unreserved.status,'paid')
  assert.equal(unreserved.reservation,undefined)
  const reviewed=await approve(await propose(unreserved))
  const confirmed=await h.api(`/api/stall/account/orders/${delayed.orderId}/substitution`,{offerId:reviewed.substitution.id},{as:shopper})
  assert.equal(confirmed.order.substitution.status,'accepted')
  await h.command('order.reconcile',{orderId:delayed.orderId})
  assert.equal(edge.pierCalls.length,reserveWrites)
 } finally { await h.close() }
})
