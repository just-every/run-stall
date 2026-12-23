import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readCsv } from './csv-reader.mjs'
import { archive, installation, restore } from './harness.mjs'
import { deliverWebhook, purchase, stripeEdge } from './network.mjs'
import { volumeStock } from './volume-stock.mjs'

test('REVIEWS-001: only a fulfilled line’s shopper can submit once, and publishing changes its product rating', async () => {
 const stockOrigin='https://stock.example.test', stock=volumeStock(['MUG-BLUE','MUG-GREEN'])
 const edge=stripeEdge({livemode:true,forward:async request=>{
  const command=request.method==='POST'?await request.clone().json():undefined
  const response=await stock.forward(request)
  if(command?.type!=='order.create') return response
  const result=await response.json()
  // The first reservation response was short one unit while stock was being replenished.
  result.result.lines.find(line=>line.quantity==='2').reserved='1'
  return Response.json(result)
 }}), secret=randomBytes(32).toString('hex')
 const h=await installation({bindings:{PIER_ORIGIN:stockOrigin,PIER_SESSION:'test-stock-network-edge',PIER_CUSTOMER_ID:'shop',STRIPE_SECRET_KEY:'test-network-edge',STRIPE_WEBHOOK_SECRET:secret},outboundService:edge.handle})
 const account='/api/stall/account', moderation='/api/stall/reviews/moderation'
 let destination
 try {
  const email='review-shopper@example.test', shopper=await h.signIn(email), other=await h.signIn('other-shopper@example.test')
  const support=await h.signIn('review-staff@example.test')
  const {operator}=await h.api('/auth/session',undefined,{as:support})
  await h.command('staff.configure',{actorId:operator.id,staffRole:'customer_support'})
  const {token}=await h.api('/api/stall/agent-token',{})
  const draft=await h.command('product.prepare',{sku:'MUG',name:'Studio mug',description:'Hand thrown',unitCents:2450,active:true,details:{handle:'studio-mug',options:[{name:'Glaze',values:['Blue','Green']}],variants:[{sku:'MUG-BLUE',options:{Glaze:'Blue'}},{sku:'MUG-GREEN',options:{Glaze:'Green'}}]}})
  await h.command('product.approve',{sku:'MUG',revision:draft.revision})
  const baseline=await h.api('/api/stall/reviews',{productId:'MUG',rating:3,body:'Merchant-entered baseline.',reviewerName:'Jamie',date:'2025-01-01T00:00:00Z',verifiedPurchase:true})
  const publicPage=()=>h.api('/api/stall/reviews?handle=studio-mug',undefined,{as:''})
  const bought=await purchase(h,edge,{skus:['MUG-BLUE','MUG-GREEN'],quantities:[1,2],email})
  const payment=await deliverWebhook(h,secret,edge.pay(bought.session.id))
  assert.ok(payment.response.ok,JSON.stringify(payment.value))
  assert.equal(payment.value.status,'shortfall')
  const input={orderId:bought.orderId,sku:'MUG-BLUE',rating:5,body:'The blue glaze looks lovely in daylight.',reviewerName:'Morgan'}
  const submit=(payload=input,options={})=>h.api(`${account}/reviews`,payload,{as:shopper,...options})
  const history=async()=> (await h.api(account,undefined,{as:shopper})).orders.find(order=>order.id===bought.orderId).reviewLines
  await submit(input,{as:'',status:401})
  await submit(input,{as:other,status:404})
  await submit(input,{headers:{origin:'https://another-shop.example.test'},status:403})
  assert.equal((await submit(input,{status:409})).error.code,'REVIEW_FULFILLMENT')
  assert.deepEqual(await history(),[])

  const reserved=(await h.api('/api/stall/state')).orders.find(order=>order.id===bought.orderId)
  async function dispatch(reference,lines) {
   const shipmentLines=lines.map(([sku,quantity])=>{
    const item=stock.items.find(item=>item.sku===sku)
    return {orderLineId:reserved.reservation.lines.find(line=>line.itemId===item.id).id,quantity}
   })
   const body={type:'dispatch.create',commandId:reference,payload:{orderId:reserved.reservation.id,shipmentReference:reference,lines:shipmentLines}}
   const response=await stock.forward(new Request(`${stockOrigin}/api/pier/commands`,{method:'POST',body:JSON.stringify(body)}))
   assert.ok(response.ok)
  }
  await dispatch('warehouse-first-box',[['MUG-BLUE','1'],['MUG-GREEN','1']])
  assert.deepEqual((await h.api(account,undefined,{as:other})).orders,[])
  const stored=(await h.db.prepare('SELECT value_json FROM st_orders WHERE id=?').bind(bought.orderId).first()).value_json
  assert.equal(JSON.parse(stored).shipment,undefined,'Another shopper cannot refresh this order')
  for(const lines of await Promise.all([history(),history()])) {
   assert.deepEqual(lines,[{sku:'MUG-BLUE',name:'Studio mug — Blue',status:'eligible'}])
  }
  const partial=(await h.api('/api/stall/exports/records')).orders.find(order=>order.id===bought.orderId)
  assert.deepEqual(partial.shipment.fulfilledSkus,['MUG-BLUE'])
  const shipmentCsv=readCsv(await (await h.request('/api/stall/exports/shipments')).text())
  assert.deepEqual(JSON.parse(shipmentCsv.find(row=>row.orderId===bought.orderId).fulfilledSkus),['MUG-BLUE'])
  const {reviewerName,...firstLine}=input
  const green={...firstLine,sku:'MUG-GREEN',rating:1,body:'Private second-line review.'}
  assert.equal((await submit(green,{status:409})).error.code,'REVIEW_FULFILLMENT')
  await submit({...input,productId:'another-product'},{status:400})
  await submit({...input,sku:'NOT-BOUGHT'},{status:404})
  await submit({...input,rating:4.5},{status:400})

  const concurrent=await Promise.all([1,2].map(()=>h.request(`${account}/reviews`,{method:'POST',as:shopper,body:input})))
  assert.deepEqual(concurrent.map(response=>response.status).sort(),[201,409])
  const saved=await concurrent.find(response=>response.status===201).json()
  assert.equal(saved.status,'pending')
  assert.equal((await concurrent.find(response=>response.status===409).json()).error.code,'REVIEW_DUPLICATE')
  assert.equal((await submit(input,{status:409})).error.code,'REVIEW_DUPLICATE')
  assert.equal((await history())[0].status,'pending')
  const pending=await publicPage()
  assert.deepEqual(pending.aggregate,{ratingValue:3,reviewCount:1})
  assert.deepEqual(pending.reviews.map(review=>[review.id,review.verifiedPurchase]),[[baseline.id,false]])
  await h.api(moderation,undefined,{as:shopper,status:403})
  const {reviews:[review],total}=await h.api(moderation,undefined,{as:support})
  assert.equal(total,1)
  assert.equal(review.id,saved.id)
  assert.equal(review.body,input.body)
  assert.equal(review.reviewerEmail,undefined)
  const decision={id:review.id,revision:review.revision,status:'approved'}
  await h.api(moderation,decision,{as:other,status:403})
  await h.api(moderation,decision,{headers:{authorization:`Bearer ${token}`},status:403})
  await h.api(moderation,decision,{headers:{origin:'https://another-shop.example.test'},status:403})
  await h.api(moderation,decision,{as:support})
  await h.command('staff.configure',{actorId:operator.id,staffRole:'fulfillment'})
  await h.api(moderation,undefined,{as:support,status:403})
  await h.api(moderation,{...decision,status:'rejected'},{status:409})
  const approved=await publicPage()
  assert.deepEqual(approved.aggregate,{ratingValue:4,reviewCount:2})
  assert.deepEqual(approved.reviews.map(row=>[row.id,row.verifiedPurchase]),[[saved.id,true],[baseline.id,false]])
  assert.equal(approved.reviews[0].body,input.body)
  for(const privateValue of [email,bought.orderId,review.revision]) assert.ok(!JSON.stringify(approved).includes(privateValue))
  assert.equal(approved.reviews[0].revision,undefined)
  assert.equal((await history())[0].status,'approved')

  await dispatch('warehouse-second-box',[['MUG-GREEN','1']])
  assert.equal((await history()).find(line=>line.sku==='MUG-GREEN').status,'eligible')
  await submit(green,{status:201})
  const awaiting=await h.api(moderation)
  assert.equal(awaiting.reviews[0].reviewerName,'Shopper')

  destination=await installation()
  const destinationPublic=()=>destination.api('/api/stall/reviews?handle=studio-mug',undefined,{as:''})
  await destination.api('/api/stall/reviews?handle=studio-mug',undefined,{as:'',status:404})
  const business=await h.api('/api/stall/exports/records')
  const written=readCsv(await (await h.request('/api/stall/exports/reviews')).text())
  assert.equal(written.length,business.productReviews.reviews.length)
  assert.deepEqual(written.filter(row=>row.shown==='true').map(row=>row.body).sort(),approved.reviews.map(row=>row.body).sort(),'the leaving file says which reviews shoppers see')
  await restore(destination,await archive(h))
  assert.deepEqual((await destination.api('/api/stall/exports/records')).productReviews,business.productReviews)
  assert.deepEqual(await destinationPublic(),approved)
  assert.deepEqual(await destination.api(moderation),awaiting)
  await destination.api(account,undefined,{as:shopper,status:401})
  const restoredShopper=await destination.signIn(email)
  const restoredOrder=(await destination.api(account,undefined,{as:restoredShopper})).orders.find(order=>order.id===bought.orderId)
  assert.deepEqual(restoredOrder.reviewLines,await history())
  const replay=await destination.api(`${account}/reviews`,input,{as:restoredShopper,status:409})
  assert.equal(replay.error.code,'REVIEW_DUPLICATE')

  const {reviews:[published]}=await h.api(`${moderation}?status=approved`)
  await h.api(moderation,{id:saved.id,revision:published.revision,status:'rejected'})
  assert.deepEqual(await publicPage(),pending)
  assert.equal((await history())[0].status,'rejected')
  await h.command('customer.erase',{email,confirm:'ERASE'})
  assert.equal((await h.api(moderation)).total,0)
  assert.equal((await h.api(`${moderation}?status=rejected`)).total,0)
  assert.deepEqual(await publicPage(),pending)
 } finally { await Promise.all([h.close(),destination?.close()]) }
})
