import test from 'node:test'
import assert from 'node:assert/strict'
import { deliverWebhook } from './network.mjs'
import { taxCommerceInstallation } from './tax-commerce.mjs'
import { taxEdge } from './tax-edge.mjs'
import { clothing } from './tax-edge-rules.mjs'
import { checkTaxedRefunds } from './tax-refund-truth.mjs'

const key='sk_live_'+'syntheticstall806'
const places={CA:['Los Angeles','90013'],PA:['Philadelphia','19103'],MA:['Boston','02108'],TX:['Austin','78702']}
const address=state=>({line1:'1 synthetic-stall-street',city:places[state][0],state,postal_code:places[state][1],country:'US'})
/** A live shop registered in three states. It is not registered in Texas. Its towel counts as clothing, which PA does not tax. */
const liveShop=async()=>{
 const tax=taxEdge({key,states:['CA','PA','MA']});tax.transactionTime=undefined
 const kit=await taxCommerceInstallation({key,tax,towelCode:clothing,shippingCents:500})
 return {...kit,minute:async(ahead=0)=>assert.equal((await (await kit.h.mf.getWorker()).scheduled({scheduledTime:new Date(Date.now()+ahead),cron:'* * * * *'})).outcome,'ok')}
}
const mug='MUG-BLUE',towel='TOWEL-NAT'

// Worked out by hand. A mug is $10, a towel $5, postage $5.
// CA adds four rates of 6, 0.25, 1 and 1 percent, each rounded: two mugs 120+5+20+20, one mug 60+3+10+10, a towel 30+1+5+5, postage 30+1+5+5.
// PA is 6 percent on mugs and postage. MA is 6.25 percent on goods. Texas is not collected.
const table=[
 {name:'two mugs to California',state:'CA',goods:{[mug]:2},tax:206,total:2706},
 {name:'a towel to California comes back',state:'CA',goods:{[towel]:1},tax:82,total:1082,refund:{kind:'lines',lines:[{sku:towel,quantity:1}]},back:541,taxBack:41},
 {name:'mug and towel to Pennsylvania, part refunded in Stripe itself',state:'PA',goods:{[mug]:1,[towel]:1},tax:90,total:2090,inStripe:500,back:500,taxBack:21},
 {name:'a towel to Pennsylvania, canceled',state:'PA',goods:{[towel]:1},tax:30,total:1030,cancel:true,back:1030,taxBack:30},
 {name:'two mugs to Massachusetts, one comes back',state:'MA',goods:{[mug]:2},tax:125,total:2625,refund:{kind:'lines',lines:[{sku:mug,quantity:1}]},back:1063,taxBack:63},
 {name:'mug and towel to Massachusetts, lost in the post',state:'MA',goods:{[mug]:1,[towel]:1},tax:94,total:2094,refund:{kind:'goodwill',cause:'lost_parcel',amountCents:2094},back:2094,taxBack:94},
 {name:'a mug to Texas, where the shop is not registered',state:'TX',goods:{[mug]:1},tax:0,total:1500},
 {name:'ten percent off two mugs to California',state:'CA',goods:{[mug]:2},code:'TEN',tax:190,total:2490},
 {name:'a mug to a tax-free buyer in California',state:'CA',goods:{[mug]:1},exempt:true,tax:0,total:1500},
 {name:'a mug to Massachusetts, postage given back',state:'MA',goods:{[mug]:1},tax:63,total:1563,refund:{kind:'shipping',amountCents:500},back:500,taxBack:0},
 {name:'a mug to California, a gift for being late',state:'CA',goods:{[mug]:1},tax:124,total:1624,refund:{kind:'goodwill',amountCents:300,taxUnchanged:true},back:300,taxBack:0},
 {name:'a mug to California, half the price back',state:'CA',goods:{[mug]:1},tax:124,total:1624,refund:{kind:'goodwill',amountCents:812,taxShare:true},back:812,taxBack:62},
]
const byState={CA:[726,103],PA:[120,51],MA:[282,157],TX:[0,0]}

test('twelve live orders in four states charge, record, return and report the tax worked out by hand',async()=>{
 const kit=await liveShop(),{h,tax,stripe}=kit
 try {
  const buyer='synthetic-stall-exempt@example.test',native=await h.signIn(buyer)
  await h.api('/api/stall/tax/exemptions',{customerEmail:buyer,state:'CA',evidenceReference:'Certificate reviewed 2026-18',expiresOn:'2035-12-31'})
  await h.api('/api/stall/promotions',{code:'TEN',startsAt:'2000-01-01T00:00:00Z',endsAt:'2100-01-01T00:00:00Z',minimumBasketCents:1,maxUsesPerCustomer:10,maxTotalUses:20,maxShippingDiscountCents:99999,rule:{type:'product',targets:{variants:[mug]},valueType:'percentage',value:1000,method:'code'}})
  for(const row of table) {
   const lines=Object.entries(row.goods).map(([sku,quantity])=>({sku,quantity})),as=row.exempt?native:''
   const quoted=await kit.quote({destination:address(row.state),lines,as,...(row.exempt?{customerEmail:buyer}:{}),...(row.code?{promotionCode:row.code}:{})})
   assert.deepEqual([quoted.result.taxCents,quoted.result.totalCents,quoted.result.notCollecting??false],[row.tax,row.total,row.state==='TX'],row.name)
   const {order,session}=await kit.buy(quoted,{as})
   assert.equal(session.amount_total,row.total,row.name+': Stripe charges what was shown')
   row.id=order.id
   assert.deepEqual([order.totalCents,order.tax.taxCents,order.status,!!order.tax.transactionId,order.taxOpen],[row.total,row.tax,'reserved',true,undefined],row.name)
   if(row.refund)await kit.ship(order.id)
   if(row.inStripe){stripe.refundInStripe(session,row.inStripe);await kit.minute()}
  }
  assert.equal((await h.command('refund.prepare',{orderId:table[0].id,revision:(await kit.order(table[0].id)).revision,kind:'goodwill',amountCents:300,reason:'Late'},{status:400})).error.code,'TAX_GOODWILL')
  for(const row of table.filter(row=>row.back!==undefined)) {
   let order=await kit.order(row.id),caseId
   const change=async(type,more)=>{order=await h.command(type,{orderId:row.id,revision:order.revision,...more})}
   if(row.cancel) {
    await h.api('/api/stall/returns/requests',{orderId:row.id,kind:'cancellation'},{as:await h.signIn(order.customerEmail),status:201})
    const {id,revision}=(await h.api('/api/stall/returns')).cases[0];caseId=id
    await h.command('return.decide',{caseId,revision,decision:'accept',explanation:'Not packed yet'})
   }
   if(row.inStripe)await change('refund.record',{reason:'Refunded in Stripe'})
   else {await change('refund.prepare',{...(caseId?{caseId}:row.refund),reason:row.name});await change('refund.approve')}
   const refund=order.refunds.at(-1),gift=row.refund?.taxUnchanged
   assert.deepEqual([refund.status,refund.amountCents,refund.taxAllocation?.taxCents??0,!!refund.taxReversalId],['succeeded',row.back,row.taxBack,!gift],row.name)
  }
  await kit.minute()
  // What the simulated Stripe holds for each order: one sale, and what was taken back.
  const held=[...tax.transactions.values()],cents=t=>[t.shipping_cost,...t.line_items.data].reduce((n,part)=>n+part.amount_tax,0)
  for(const row of table) {
   const sales=held.filter(t=>t.reference==='stall-tax-sale-'+row.id),reversals=held.filter(t=>t.reversal?.original_transaction===sales[0].id)
   assert.deepEqual([sales.length,cents(sales[0]),reversals.reduce((n,t)=>n-cents(t),0)],[1,row.tax,row.taxBack??0],row.name)
  }
  const report=await h.api('/api/stall/tax/liability?from=2000-01-01&to=2100-01-01'),gift=table.find(row=>row.refund?.taxUnchanged)
  assert.deepEqual(report.transactions.filter(t=>t.kind==='adjustment').map(t=>[t.orderId,t.amountCents,t.taxCents]),[[gift.id,-gift.back,0]],'a gift changes no tax and is posted once')
  assert.equal(report.totals.amountCents,table.reduce((sum,row)=>sum+row.total-(row.back??0),0))
  assert.deepEqual(Object.fromEntries(report.states.map(row=>[row.state,[row.taxCollectedCents,0-row.refundTaxCents]])),byState)
  assert.deepEqual(new Set(report.months.map(row=>row.state)),new Set(Object.keys(byState)));assert.equal(report.openOrders,0)
  assert.equal(report.months.reduce((n,row)=>n+row.taxCents,0),report.totals.taxCents)
  const csv=await (await h.request('/api/stall/tax/liability.csv?from=2000-01-01&to=2100-01-01&level=month')).text()
  assert.match(csv,/"month","state","channel"/)
  // An order from the shop's time in Stripe's test mode is owed to nobody: the filing leaves it out and says so.
  const tried=table.find(row=>!row.back&&row.tax);await h.db.prepare("UPDATE st_orders SET value_json=json_set(value_json,'$.tax.live',json('false')) WHERE id=?").bind(tried.id).run()
  const filed=await h.api('/api/stall/tax/liability?from=2000-01-01&to=2100-01-01')
  assert.deepEqual([filed.testTransactions,report.totals.taxCollectedCents-filed.totals.taxCollectedCents],[1,tried.tax])
  // Tax belongs to the states. 13 mugs and 4 towels less $2 off and $46.59 of goods given back are income, and so is the postage kept.
  const {totals}=await h.api('/api/stall/analytics/report?from=2026-01-01&to=2030-12-31')
  assert.deepEqual([totals.grossSalesCents,totals.netSalesCents,totals.shippingCollectedCents,totals.taxCents,totals.netCollectedCents],[15000,10141,4130,817,15088])
  const receipt=h.messages.find(message=>message.subject==='Your order is confirmed'&&message.text.includes('27.06'));assert.match(receipt.text,/[Tt]ax.*2\.06/)
 }finally{await kit.close()}
})

/** Where the tax of an order and the goods held for its buyer meet. */
async function meetsStock({kit,destination,lines,pay,unpaid,later,orderNow}) {
 const {h,tax,stripe,pier,secret}=kit,network=stripe.handle,name='Taylor Maker'
 const free=async sku=>(await h.api('/api/stall/catalogue',undefined,{as:''})).items.find(item=>item.sku===sku).available
 const told=order=>h.messages.filter(message=>message.subject.startsWith('New order')&&message.text.includes(`Total: $${(order.totalCents/100).toFixed(2)}`)).map(message=>message.subject)
 const sales=order=>[...tax.transactions.values()].filter(t=>t.reference==='stall-tax-sale-'+order.id)

 // The shop knows the address: Stripe does not ask for it again. One that differs from the taxed address is refused before anyone pays.
 const pages=stripe.sessions.size,shopper={address:{name,...destination}}
 await assert.rejects(kit.buy(await kit.quote({destination,lines}),{pay:false,shopper:{address:{name,...destination,line1:'2 synthetic-stall-street'}}}),/TAX_DESTINATION_CHANGED/)
 assert.equal(stripe.sessions.size,pages)
 const known=await kit.buy(await kit.quote({destination,lines}),{shopper})
 assert.deepEqual([known.session.shipping_address_collection,known.session.amount_total,known.order.status,known.order.tax.taxCents,sales(known.order).length],[null,1624,'reserved',124,1])

 // Pier is silent while a taxed order is paid. The tax is recorded, the minute's job asks Pier again and records nothing twice.
 const silent=await unpaid()
 stripe.handle=request=>new URL(request.url).hostname==='api.stripe.com'?network(request):Response.json({},{status:503})
 assert.match(await pay(silent),/^PIER_/)
 let order=await orderNow(silent);assert.deepEqual([order.status,!!order.tax.transactionId],['paid',true])
 assert.match(h.messages.findLast(message=>message.subject.startsWith('New order')).text,/asks Pier again every minute/)
 stripe.handle=network;await kit.minute()
 order=await orderNow(silent);assert.deepEqual([order.status,sales(order).length],['reserved',1])

 // The payment message and the minute's job confirm one payment in the same moment. Neither fails, and it counts once.
 const both=await unpaid(),reserved=async()=>(await pier.api('/api/pier/state')).orders.length,inPier=await reserved();let asked=0,open
 const together=new Promise(resolve=>{open=resolve})
 stripe.handle=async request=>{if(request.method==='GET'&&request.url.endsWith('/checkout/sessions/'+both.session.id)){if(++asked===2)open();await together}return network(request)}
 stripe.pay(both.session.id,destination)
 const [message]=await Promise.all([deliverWebhook(h,secret,both.session),kit.minute()]);stripe.handle=network
 assert.ok(asked>=2);assert.equal(message.response.status,200,JSON.stringify(message.value))
 await later(both);await kit.minute(120000);order=await orderNow(both)
 assert.deepEqual([order.status,sales(order).length,await reserved()],['reserved',1,inPier+1])
 assert.equal(h.messages.filter(message=>message.subject==='Your order is confirmed'&&message.text.includes(order.id.slice(0,8))).length,1)

 // The tax settings change while Stripe is silent, so this quote can never be paid. Its goods are for sale again at once.
 const paymentEffects=()=>({
  creates:stripe.calls.filter(c=>c.method==='POST'&&c.path==='/v1/checkout/sessions').length,
  sessions:stripe.sessions.size,transactions:tax.transactions.size,
 })
 const beforeChange=paymentEffects()
 const before=await free(towel),stuck=await kit.quote({destination,lines:[{sku:towel,quantity:1}]})
 const payload={idempotencyKey:crypto.randomUUID(),customerEmail:stuck.input.customerEmail,lines:stuck.input.lines,shipping:stuck.input.shipping,expectedTotalCents:stuck.result.totalCents,taxQuoteId:stuck.result.quoteId}
 tax.fault='offline';await h.api('/api/stall/checkout',payload,{as:'',status:503});tax.fault=null
 assert.equal(Number(await free(towel)),Number(before)-1)
 const config=await h.api('/api/stall/tax/configuration'),{revision,...value}=config
 await h.api('/api/stall/tax/configuration',{revision,value:value.value??value})
 assert.equal((await h.api('/api/stall/checkout',payload,{as:'',status:409})).error.code,'TAX_CHANGED')
 assert.equal(await free(towel),before)
 // A lost refusal still needs a fresh quote after restart, even with a new checkout key.
 await h.restart()
 assert.equal((await h.api('/api/stall/checkout',payload,{as:'',status:409})).error.code,'TAX_CHANGED')
 assert.equal((await h.api('/api/stall/checkout',{...payload,idempotencyKey:crypto.randomUUID()},{as:'',status:409})).error.code,'TAX_QUOTE_REQUIRED')
 assert.deepEqual(paymentEffects(),beforeChange,'stale tax never opens a payment page or records a sale')
 assert.equal(await free(towel),before)

 // The towels sell elsewhere while a buyer pays, and Stripe's answer about the tax is lost. The minute's job records the tax once,
 // finds the shortage and tells the owner. The yes gives back what was paid, and Stripe takes back exactly the tax it holds.
 const sold=await kit.buy(await kit.quote({destination,lines:[{sku:towel,quantity:3}]}),{pay:false}),item=pier.items.find(entry=>entry.sku===towel)
 await pier.command('order.create',{customerId:pier.customer.id,warehouse:'Brisbane',lines:[{itemId:item.id,quantity:'20'}]})
 tax.fault='cut-sale';assert.ok(await pay(sold));assert.deepEqual((await orderNow(sold)).refunds,[])
 await later(sold);await kit.minute(120000);order=await orderNow(sold)
 // Three towels are $15 and take 90+4+15+15 cents of tax, postage $5 takes 41.
 const [draft]=order.refunds
 assert.deepEqual([order.status,draft?.status,draft?.amountCents,draft?.taxAllocation.taxCents,order.totalCents,order.tax.taxCents],['shortfall','draft',2165,165,2165,165])
 assert.deepEqual(told(order),['New order: $21.65','New order, not enough stock: $21.65'])
 assert.match(h.messages.find(message=>message.subject==='New order: $21.65').text,/Do not send it yet\. Stripe does not hold its sales tax\. The shop asks Stripe again by itself/)
 const paidBack=()=>[...stripe.refunds.values()].filter(refund=>refund.payment_intent===order.payment.intentId).reduce((n,refund)=>n+refund.amount,0)
 assert.equal(paidBack(),0,'no money moves by itself')
 order=await h.command('refund.approve',{orderId:order.id,revision:order.revision,refundId:draft.id});await kit.minute(240000)
 const back=[...tax.transactions.values()].filter(t=>t.reversal?.original_transaction===order.tax.transactionId),taxOf=t=>[t.shipping_cost,...t.line_items.data].reduce((n,part)=>n+part.amount_tax,0)
 assert.deepEqual([paidBack(),sales(order).map(taxOf),back.map(taxOf),order.taxOpen],[2165,[165],[-165],undefined])
}

test('a live sale never passes without tax or records it twice when Stripe Tax fails, an answer is lost, a calculation expires or the address changes',async()=>{
 const kit=await liveShop(),{h,tax,stripe,secret}=kit,destination=address('CA'),lines=[{sku:mug,quantity:1}]
 const setup=()=>h.api('/api/stall/tax/setup'),orderNow=sale=>kit.order(sale.started.orderId),held=()=>tax.transactions.size
 const pay=async(sale,to=destination)=>{stripe.pay(sale.session.id,to);return (await deliverWebhook(h,secret,sale.session)).value.error?.code}
 const unpaid=async()=>kit.buy(await kit.quote({destination,lines}),{pay:false})
 /** An hour, or a day and more, has passed since the last request to record this order's tax. */
 const later=async(sale,hours=1)=>{const at=new Date(Date.now()-hours*3600000).toISOString();await h.db.prepare("UPDATE st_tax_transactions SET attempted_at=?,result_json=json_set(result_json,'$.keyAt',?) WHERE order_id=? AND provider_id IS NULL").bind(at,at,sale.started.orderId).run()}
 try {
  // No answer, or an address Stripe cannot place: no quote, no payment page, and the owner reads why.
  tax.fault='offline'
  const quoting=(to,status)=>kit.quote({destination:to,lines},status).then(({result})=>result)
  assert.equal((await quoting(destination,503)).error.code,'TAX_UNAVAILABLE')
  assert.deepEqual([(await setup()).quoteFailures.code,stripe.sessions.size],['TAX_UNAVAILABLE',0])
  tax.fault=null
  assert.equal((await quoting({...destination,line1:'synthetic-stall-nowhere'},400)).error.code,'TAX_ADDRESS')
  // A headless storefront has no tax quote: it is refused before any payment, and the cart stays usable.
  const customer=await h.signIn('headless-shopper@example.test'),origin='https://store.example.test',{token}=await h.api('/api/stall/v1/admin/apps',{label:'Storefront',origin,scopes:['cart:write','checkout:write']})
  const headless=(path,body,status)=>h.api('/api/stall/v1'+path,body,{as:customer,...(status?{status}:{}),headers:{origin,authorization:`Bearer ${token}`,...(body?{'idempotency-key':crypto.randomUUID()}:{})}})
  const cart=await headless('/carts',{lines}),delivery=(await headless(`/carts/${cart.id}/quote`,{postalCode:destination.postal_code})).services[0]
  const refused=await headless('/checkout',{cartId:cart.id,expectedTotalCents:1500,shipping:{service:delivery.code,postalCode:destination.postal_code,quote:delivery.quote}},409)
  assert.deepEqual([refused.error.code,(await headless('/carts/'+cart.id)).locked,stripe.sessions.size],['TAX_QUOTE_REQUIRED',false,0])
  // A quote opens no payment page after an hour: a registration that starts at Stripe meanwhile changes nothing in Stall.
  const old=await kit.quote({destination,lines});await h.db.prepare("UPDATE st_tax_quotes SET result_json=json_set(result_json,'$.quotedAt',unixepoch()-3601) WHERE id=?").bind(old.result.quoteId).run()
  await assert.rejects(kit.buy(old),/TAX_CHANGED/);assert.equal(stripe.sessions.size,0)
  const first=await unpaid();assert.equal((await setup()).quoteFailures,null)

  // The answer about the recorded tax breaks off. The minute's job finishes it, and a message that comes twice adds nothing.
  tax.fault='cut-sale';assert.ok(await pay(first))
  assert.deepEqual([(await orderNow(first)).status,!!(await orderNow(first)).taxOpen,held(),(await setup()).open.length],['paid',true,1,1])
  await later(first);await kit.minute(120000)
  let order=await orderNow(first)
  assert.deepEqual([order.status,order.taxOpen,order.tax.transactionId,held()],['reserved',undefined,'tax_1',1])
  assert.equal((await deliverWebhook(h,secret,first.session)).response.status,200);assert.equal(held(),1)

  // Lost for more than a day, Stripe refuses the reference it already has. The owner enters the original ID; a wrong one changes nothing.
  const lost=await unpaid();tax.fault='cut-sale';await pay(lost);await later(lost,30);await kit.minute(1800000)
  order=await orderNow(lost);assert.deepEqual([order.taxOpen.code,held()],['TAX_RECOVERY',2]);assert.match(order.taxOpen.message,new RegExp('stall-tax-sale-'+order.id))
  // Until then it cannot be canceled either, and the customer is not told that it was.
  await later(lost,30);assert.equal((await h.command('order.cancel',{orderId:order.id,revision:order.revision,reason:'Not packed yet'},{status:409})).error.code,'TAX_RECOVERY')
  assert.deepEqual((await h.api('/api/stall/returns')).cases,[])
  assert.equal((await h.api('/api/stall/tax/recover',{orderId:order.id,transactionId:'tax_1'},{status:502})).error.code,'TAX_MISMATCH')
  assert.equal((await h.api('/api/stall/tax/recover',{orderId:order.id,transactionId:'tax_2'})).tax.transactionId,'tax_2')

  // A refund's share is taken back once, also when that answer is lost.
  await kit.ship(order.id);tax.fault='cut-reversal'
  await kit.refund(order.id,lines).catch(()=>{});order=await kit.order(order.id)
  assert.deepEqual([order.refunds[0].status,order.refunds[0].taxReversalId,order.taxOpen.refundId],['succeeded',undefined,order.refunds[0].id])
  await later(lost);await kit.minute(120000);order=await kit.order(order.id)
  assert.deepEqual([order.refunds[0].taxReversalId,order.taxOpen,held()],['tax_3',undefined,3])

  // The calculation expires before the payment: the same tax is worked out again and recorded.
  const slow=await unpaid(),past=Math.floor(Date.now()/1000)-60;order=await orderNow(slow)
  tax.calculations.get(order.tax.calculationId).calculation.expires_at=past
  await h.db.prepare("UPDATE st_orders SET value_json=json_set(value_json,'$.tax.expiresAt',?) WHERE id=?").bind(past,order.id).run()
  assert.equal(await pay(slow),undefined);assert.notEqual((await orderNow(slow)).tax.calculationId,order.tax.calculationId);assert.equal(held(),4)

  // At Stripe the buyer writes the street differently: same tax, same order. Another tax: nothing is sent and all of it goes back.
  const retyped=await unpaid();assert.equal(await pay(retyped,{...destination,line1:'1 Synthetic Stall St'}),undefined);assert.equal(held(),5)
  for(const inStripe of [false,true]) {
   const moved=await unpaid();assert.equal(await pay(moved,{...destination,line1:'2 synthetic-stall-street'}),'TAX_DESTINATION_CHANGED')
   order=await orderNow(moved);assert.deepEqual([order.status,order.reservation,order.taxOpen.code],['paid',undefined,'TAX_DESTINATION_CHANGED'])
   const change=async(type,more)=>{order=await h.command(type,{orderId:order.id,revision:order.revision,reason:'Another address',...more})}
   if(inStripe)for(const part of [600,order.totalCents-600]){stripe.refundInStripe(moved.session,part);await kit.minute();order=await orderNow(moved);await change('refund.record')}
   else {await change('refund.prepare',{kind:'address_change'});await change('refund.approve')}
   assert.deepEqual([order.refunds.at(-1).kind,order.refunds.reduce((n,r)=>n+r.amountCents,0),held()],['address_change',order.totalCents,5])
  }
  assert.equal((await setup()).open.length,0)
  await meetsStock({kit,destination,lines,pay,unpaid,later,orderNow})
  await checkTaxedRefunds({kit,destination})

  // The owner's yes was for live payments. After a change to the other kind of key nothing is sold without tax.
  await h.db.prepare("UPDATE st_tax_commerce SET consent='Enable test-mode taxed sales.'").run()
  assert.deepEqual([(await setup()).taxedSales.state,(await quoting(destination,503)).error.code],['review','TAX_CONFIGURATION'])
  await h.api('/api/stall/checkout',{...first.payload,idempotencyKey:crypto.randomUUID(),taxQuoteId:undefined},{as:'',status:503})
 }finally{await kit.close()}
})
