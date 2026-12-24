import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes,randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { extractText } from 'unpdf';
import { installation,archive,restore } from './harness.mjs';
import { stripeEdge,deliverWebhook,publish,purchase } from './network.mjs';
import { volumeStock } from './volume-stock.mjs';
const state=h=>h.api('/api/stall/state');
const flat=cents=>({type:'flat',cents});
const quote=(h,lines,postalCode,opts={})=>h.api('/api/stall/shipping/quote',{lines:lines.map(([sku,quantity=1])=>({sku,quantity})),...(postalCode?{postalCode}:{})},{as:'',...opts});
const money=(result,code)=>result.services.find(service=>service.code===code)?.cents;

test('SHIP-005: staff review skipped orders, print one packing batch and recover a lost dispatch response once per order',async()=>{
 const stock=volumeStock(['MUG-BLUE']),edge=stripeEdge({forward:stock.forward}),secret=randomBytes(32).toString('hex');
 const bindings={PIER_ORIGIN:'https://stock.example.test',PIER_SESSION:'test-stock-network-edge',PIER_CUSTOMER_ID:'shop',STRIPE_SECRET_KEY:'test-network-edge',STRIPE_WEBHOOK_SECRET:secret};
 const h=await installation({bindings,outboundService:edge.handle});
 let anotherShop,restoredShop;
 try {
  await publish(h,'MUG-BLUE','Blue ceramic mug',2450);
  const buy=quantity=>purchase(h,edge,{skus:['MUG-BLUE'],quantities:[quantity]});
  const pay=bought=>deliverWebhook(h,secret,edge.pay(bought.session.id));
  const gift=await h.api('/api/stall/checkout',{customerEmail:'gift@example.test',lines:[{sku:'MUG-BLUE',quantity:2}],idempotencyKey:randomUUID(),
   shopper:{note:'Use paper & tape',giftMessage:'Thank you <3',giftReceipt:true}},{as:''});
  const first={...gift,session:[...edge.sessions.values()].find(session=>session.client_reference_id===gift.orderId)};
  const second=await buy(3),alreadyShipped=await buy(1),unpaid=await buy(1),noStock=await buy(1);
  for(const bought of [first,second,alreadyShipped]) assert.equal((await pay(bought)).response.status,200);
  edge.loseNextPierResponse('order.create');
  assert.equal((await pay(noStock)).response.status,503);

  await h.command('shipping.place',{kind:'pickup',value:{name:'Studio',address:'1 Main St, Austin TX',hours:'Sat 10–4',instructions:'Ring the bell'}});
  const pickup=await h.api('/api/stall/checkout',{customerEmail:'pickup@example.test',lines:[{sku:'MUG-BLUE',quantity:1}],shipping:{service:'pickup',postalCode:'78702'},idempotencyKey:randomUUID()},{as:''});
  const pickupSession=[...edge.sessions.values()].find(session=>session.client_reference_id===pickup.orderId);
  assert.equal((await pay({session:pickupSession})).response.status,200);

  const getOrder=async id=>(await state(h)).orders.find(order=>order.id===id);
  let shipment=await getOrder(alreadyShipped.orderId);
  shipment=await h.command('shipment.prepare',{orderId:shipment.id,revision:shipment.revision,reference:'ALREADY-SHIPPED'});
  await h.command('shipment.approve',{orderId:shipment.id,revision:shipment.revision});
  const warehouseReference='UPS <PACK-002>',prepared=await getOrder(second.orderId);
  await h.command('shipment.prepare',{orderId:prepared.id,revision:prepared.revision,reference:warehouseReference,tracking:{trackingCode:'1Z-TYPED'}});
  const selection=[first,unpaid,second,alreadyShipped,noStock,pickup].map(bought=>({orderId:bought.orderId}));
  const review=orders=>h.command('shipment.batch.review',{orders});
  const unfinished=await review(selection);
  assert.equal(unfinished.id,undefined,'a batch with missing references cannot be approved');
  assert.deepEqual(unfinished.eligible.map(order=>order.orderId),[first.orderId,second.orderId]);
  assert.deepEqual(unfinished.skipped.map(({orderId,code})=>[orderId,code]),[
   [unpaid.orderId,'PAYMENT_REQUIRED'],[alreadyShipped.orderId,'ALREADY_SHIPPED'],
   [noStock.orderId,'STOCK_NOT_RESERVED'],[pickup.orderId,'NO_SHIPPING'],
  ]);
  assert.deepEqual(unfinished.skipped.map(({reason})=>reason),[
   'Payment has not been recorded or verified.','Already fulfilled.','Stock is not fully reserved.','This order is for pickup or local delivery.',
  ]);

  selection[0].reference='USPS PACK-001';
  selection[2].reference=warehouseReference;
  const approve=(batch,opts)=>h.command('shipment.batch.approve',{id:batch.id,revision:batch.revision},opts);
  const stale=await review(selection);
  const beforeNote=await getOrder(second.orderId);
  await h.command('order.note.add',{orderId:beforeNote.id,revision:beforeNote.revision,text:'Check packing inserts'});
  await approve(stale,{status:409});
  assert.equal(stock.shipments.size,1,'a stale order stops approval of the whole batch');
  assert.equal((await getOrder(first.orderId)).shipment,undefined);

  const batch=await review(selection),document='/api/stall/packing-slip?batchId='+batch.id;
  const historyPath='/api/stall/packing-batches',detailPath=historyPath+'?id='+batch.id;
  const member=await h.signIn('staff-without-fulfillment@example.test');
  const agent=await h.api('/api/stall/agent-token',{});
  await approve(batch,{as:member,status:403});
  await approve(batch,{headers:{authorization:'Bearer '+agent.token},status:403});
  await approve({...batch,revision:randomUUID()},{status:409});
  assert.equal((await h.request(document,{as:''})).status,401);
  assert.equal((await h.request(document,{as:member})).status,403);
  await h.api(historyPath,undefined,{as:'',status:401});
  await h.api(detailPath,undefined,{as:member,status:403});
  await h.api(detailPath,undefined,{status:404});
  const operator=(await h.api('/auth/session',undefined,{as:member})).operator;
  await h.command('staff.configure',{actorId:operator.id,staffRole:'fulfillment'});
  anotherShop=await installation({bindings,outboundService:edge.handle});
  assert.equal((await anotherShop.request(document)).status,404);
  await anotherShop.api(detailPath,undefined,{status:404});
  assert.deepEqual((await anotherShop.api(historyPath)).batches,[]);
  const print=await h.request(document,{as:member});
  assert.equal(print.status,200);
  assert.equal(print.headers.get('cache-control'),'private, no-store');
  const html=await print.text();
  assert.match(html,/<h1>Batch pick list<\/h1>/);
  assert.match(html,/<td>MUG-BLUE<\/td><td>Blue ceramic mug<\/td><td>5<\/td>/);
  assert.equal([...html.matchAll(/<h2>Packing slip<\/h2>/g)].length,2);
  assert.ok(html.indexOf(first.orderId)<html.indexOf(second.orderId),'the slips follow the reviewed order');
  assert.ok(batch.skipped.every(order=>!html.includes(order.orderId)));
  assert.ok(html.includes('UPS &#60;PACK-002&#62;')&&!html.includes(warehouseReference));
  const [,giftSlip,regularSlip]=html.split('<h2>Packing slip</h2>');
  assert.match(giftSlip,/Order note: Use paper &#38; tape/);
  assert.match(giftSlip,/Gift message: Thank you &#60;3/);
  assert.doesNotMatch(giftSlip,/Unit price|\$24\.50/);
  assert.match(regularSlip,/\$24\.50/);
  const single=await (await h.request('/api/stall/packing-slip?orderId='+first.orderId)).text();
  assert.match(single,/Gift message: Thank you &#60;3/);
  assert.doesNotMatch(single,/Unit price|\$24\.50/);
  assert.equal(stock.shipments.size,1,'review and printing have no dispatch effect');

  const dispatches=()=>edge.pierCalls.filter(call=>call.type==='dispatch.create');
  const previous=dispatches().length;
  edge.loseNextPierResponse('dispatch.create');
  const attempt=await approve(batch,{as:member});
  assert.deepEqual(attempt.outcomes.map(({orderId,status})=>[orderId,status]),[[first.orderId,'pending'],[second.orderId,'shipped']]);
  assert.match(attempt.outcomes[0].reason,/Pier returned HTTP 503/);
  assert.equal(stock.shipments.size,3);
  const pending=await h.api(detailPath,undefined,{as:member});
  assert.equal(pending.approvedBy,operator.id);
  assert.deepEqual(pending.skipped,batch.skipped);
  assert.deepEqual(pending.outcomes,[{orderId:first.orderId,status:'pending'},{orderId:second.orderId,status:'shipped'}]);
  assert.deepEqual((await h.api(historyPath,undefined,{as:member})).batches,[{id:batch.id,approvedAt:pending.approvedAt,orderCount:2}]);
  assert.deepEqual((await h.api(historyPath+'?before='+batch.id)).batches,[]);
  const expected=[first,second].map(order=>({orderId:order.orderId,status:'shipped'}));
  assert.deepEqual((await approve(batch,{as:member})).outcomes,expected);
  assert.deepEqual((await approve(batch)).outcomes,expected);
  assert.equal(dispatches().length,previous+2,'recovery reads the original dispatch without sending another command');
  assert.deepEqual([...stock.shipments.values()].slice(1).map(shipment=>shipment.reference),['USPS PACK-001',warehouseReference]);
  assert.deepEqual([...stock.shipments.values()].slice(1).map(shipment=>shipment.lines[0].quantity),['2','3']);
  const after=await state(h);
  assert.equal(after.audit.filter(event=>event.subject===batch.id&&event.action==='shipment.batch.approved').length,1);
  assert.deepEqual(after.orders.find(order=>order.id===second.orderId).shipment.dispatches[0].tracking,[{trackingCode:'1Z-TYPED'}],'the number typed with the parcel is kept');
  for(const entry of batch.eligible) {
   const order=after.orders.find(order=>order.id===entry.orderId);
   assert.equal(order.shipment.approval.revision,entry.revision);
   assert.equal(order.shipment.approval.by,operator.id);
   assert.equal(order.shipment.preparedBy,after.actor.id);
   assert.equal(order.shipment.batchId,batch.id);
  }
  assert.equal(await (await h.request(document)).text(),html,'the combined document can be reprinted');

  const records=app=>app.api('/api/stall/exports/records');
  const exported=await records(h);
  const batchRecord=exported.shipping.batches.find(record=>record.id===batch.id);
  assert.deepEqual(batchRecord.eligible,batch.eligible);
  assert.deepEqual(batchRecord.skipped,batch.skipped);
  assert.equal(batchRecord.approval.by,operator.id);
  assert.ok(exported.orders.filter(order=>order.shipment?.batchId===batch.id).length===2);
  assert.match(await (await h.request('/api/stall/exports/shipments')).text(),new RegExp(batch.id));

  restoredShop=await installation();
  await restore(restoredShop,await archive(h));
  assert.deepEqual((await records(restoredShop)).shipping.batches,exported.shipping.batches);
  assert.deepEqual((await restoredShop.api(detailPath)).outcomes,expected);
  assert.equal(await (await restoredShop.request(document)).text(),html);
  assert.equal(dispatches().length,previous+2);
 } finally {
  await restoredShop?.close();
  await anotherShop?.close();
  await h.close();
 }
});

test('SHIP-007: staff ready and collect paid pickups with one notice and one stock dispatch',async()=>{
 const stock=volumeStock(['MUG']),edge=stripeEdge({forward:stock.forward}),secret=randomBytes(32).toString('hex');
 const h=await installation({bindings:{PIER_ORIGIN:'https://stock.example.test',PIER_SESSION:'test-stock-network-edge',PIER_CUSTOMER_ID:'shop',STRIPE_SECRET_KEY:'test-network-edge',STRIPE_WEBHOOK_SECRET:secret},outboundService:edge.handle});
 let destination;
 try {
  await publish(h,'MUG','Ceramic mug',1500);
  const place={name:'Studio',address:'1 Main St, New York NY',hours:'Sat 10–4',instructions:'Ring the bell'};
  const saved=await h.command('shipping.place',{kind:'pickup',value:place});
  const email='pickup@example.test';
  const receipts={},buy=async(service)=>{const response=await h.request('/api/stall/checkout',{method:'POST',as:'',body:{customerEmail:service==='pickup'?email:'shipping@example.test',lines:[{sku:'MUG',quantity:2}],...(service==='pickup'?{shopper:{address:{name:'Pat Collins',line1:'9 Elm St',city:'New York',state:'NY',postal_code:'10001',country:'US'}}}:{}),shipping:{service,postalCode:'10001'},idempotencyKey:randomUUID()}}),bought=await response.json();assert.equal(response.status,200,JSON.stringify(bought));receipts[bought.orderId]=response.headers.getSetCookie()[0].split(';')[0];return bought;};
  const orderId=(await buy('pickup')).orderId,shipId=(await buy('standard')).orderId;
  const order=async id=>(await state(h)).orders.find(entry=>entry.id===id);
  const current=async()=>({orderId,revision:(await order(orderId)).revision});
  const confirm=(as,id=orderId)=>h.api('/api/stall/checkout/confirm',{orderId:id},{as}),shopper=async()=>(await confirm(receipts[orderId])).summary.pickup;
  const notices=()=>h.messages.filter(message=>message.subject==='Your order is ready for pickup');
  const dispatchCalls=()=>edge.pierCalls.filter(call=>call.type==='dispatch.create');
  await h.command('pickup.ready',await current(),{status:409});
  await h.command('pickup.ready',{orderId:shipId,revision:(await order(shipId)).revision},{status:409});
  const session=[...edge.sessions.values()].find(entry=>entry.client_reference_id===orderId);
  const paid=edge.pay(session.id,null);
  assert.equal((await deliverWebhook(h,secret,paid)).value.status,'reserved');
  assert.deepEqual(await shopper(),{status:'preparing',...place});
  assert.deepEqual((await h.api('/api/stall/orders?customer=pat+collins')).orders.map(entry=>entry.id),[orderId],'the desk finds a pickup order by the name given at checkout');
  const reserved=(await order(orderId)).reservation;
  const stockLine=stock.orders.get(reserved.id).lines[0];
  const buyer=await h.signIn(email), other=await h.signIn('other@example.test');
  assert.equal((await h.api('/api/stall/account',undefined,{as:other})).orders.length,0);
  for(const as of ['',other,receipts[shipId]])assert.deepEqual(await confirm(as),{status:'paid'},'an order number alone does not show the order');
  assert.deepEqual((await confirm(buyer)).summary.pickup,{status:'preparing',...place});
  await h.command('return.policy.save',{revision:null,windowDays:30,condition:'Unused',feeCents:0,returnShipping:'Contact the shop',finalSaleSkus:[],exchanges:false});

  // Editing the pickup place does not rewrite the order or its notice.
  await h.command('shipping.place',{kind:'pickup',revision:saved.revision,value:{...place,name:'Other shop',address:'2 Main St'}});
  const ready=await current();
  await h.command('shipment.prepare',{...ready,reference:'Carrier reference'},{status:409});
  await h.command('pickup.collect',ready,{status:409});
  const staff=await h.signIn('pickup-staff@example.test');
  await h.command('pickup.ready',ready,{as:staff,status:403});
  const person=(await h.api('/auth/session',undefined,{as:staff})).operator;
  await h.command('staff.configure',{actorId:person.id,staffRole:'fulfillment'});
  await h.command('pickup.ready',ready,{as:'',status:401});
  const agent=await h.api('/api/stall/agent-token',{});
  await h.command('pickup.ready',ready,{as:'',headers:{authorization:'Bearer '+agent.token},status:403});
  stockLine.reserved='1';
  assert.equal((await h.command('pickup.ready',ready,{as:staff,status:409})).error.code,'PICKUP_STOCK');
  assert.equal(notices().length,0);
  assert.deepEqual(await shopper(),{status:'preparing',...place});
  stockLine.reserved='2';
  await Promise.all([h.command('pickup.ready',ready,{as:staff}),h.command('pickup.ready',ready,{as:staff})]);
  assert.equal((await h.command('pickup.ready',ready,{as:staff})).pickup.ready.notice,'sent');
  assert.equal(notices().length,1);
  assert.deepEqual(notices()[0].to,[email]);
  for(const detail of Object.values(place)) assert.ok(notices()[0].text.includes(detail));
  assert.equal(dispatchCalls().length,0);
  assert.deepEqual(stock.orders.get(reserved.id).lines.map(line=>[line.reserved,line.dispatched]),[['2','0']]);
  assert.deepEqual(await shopper(),{status:'ready',...place});

  const collect=await current();
  await h.command('pickup.collect',{...collect,revision:ready.revision},{as:staff,status:409});
  const cancellation=(await h.api('/api/stall/returns/requests',{orderId,kind:'cancellation'},{as:buyer,status:201})).case;
  stockLine.reserved='1';
  assert.equal((await h.command('pickup.collect',collect,{as:staff,status:409})).error.code,'PICKUP_STOCK');
  assert.equal((await order(orderId)).pickup.collection,undefined);
  assert.equal(dispatchCalls().length,0);
  stockLine.reserved='2';
  // Pier was not reached, so the goods are still on the counter when the customer's bank takes the payment back.
  const minute=async()=>assert.equal((await (await h.mf.getWorker()).scheduled({scheduledTime:new Date(),cron:'* * * * *'})).outcome,'ok');
  edge.dropNextPierRequest('dispatch.create');
  await h.command('pickup.collect',collect,{as:staff,status:503});
  const claim=edge.dispute(session);await minute();
  assert.equal((await h.command('pickup.collect',collect,{as:staff,status:409})).error.code,'STRIPE_DISPUTE');
  assert.equal(dispatchCalls().length,0);
  claim.status='won';await minute();
  edge.loseNextPierResponse('dispatch.create');
  await h.command('pickup.collect',collect,{as:staff,status:503});
  assert.equal(stock.shipments.size,1,'the first collection consumed the reservation even though its response was lost');
  assert.deepEqual(await shopper(),{status:'ready',...place},'the shopper sees collection after dispatch confirmation');
  const cancellationRevision=(await h.api('/api/stall/returns')).cases.find(entry=>entry.id===cancellation.id).revision;
  assert.equal((await h.command('return.decide',{caseId:cancellation.id,revision:cancellationRevision,decision:'accept',explanation:'Cancel as requested'},{status:409})).error.code,'FULFILLMENT_STARTED');
  assert.equal((await h.command('customer.erase',{email,confirm:'ERASE'},{status:409})).error.code,'PENDING_EFFECT');
  const collected=await h.command('pickup.collect',collect,{as:staff});
  assert.equal(collected.status,'picked_up');
  assert.equal(collected.shipment,undefined,'a pickup needs no carrier, shipment or tracking');
  assert.deepEqual(await h.command('pickup.collect',collect,{as:staff}),collected);
  assert.deepEqual(await h.command('pickup.ready',ready,{as:staff}),collected);
  assert.equal(notices().length,1);
  assert.deepEqual(dispatchCalls().map(call=>call.commandId),[`stall-pickup-${orderId}`],'recovery observes the original dispatch without another write');
  assert.equal(stock.shipments.size,1);
  assert.deepEqual(stock.orders.get(reserved.id).lines.map(line=>[line.reserved,line.dispatched]),[['0','2']]);
  assert.deepEqual(await shopper(),{status:'picked_up',...place});
  assert.deepEqual((await h.api('/api/stall/account',undefined,{as:buyer})).orders.find(entry=>entry.id===orderId).pickup,await shopper());
  const guest=await h.api('/api/stall/account/guest-order-link',{orderId},{as:buyer});
  assert.deepEqual((await h.api('/api/stall/guest-order',undefined,{as:'',headers:{'x-stall-order-token':guest.token}})).order.pickup,await shopper());
  const {events,references}=await h.api('/api/stall/orders/history?orderId='+orderId,undefined,{as:staff});
  assert.deepEqual(events.filter(event=>event.action==='pickup.ready'||event.action==='pickup.collected').map(event=>[event.action,event.actor]),[['pickup.ready',person.id],['pickup.collected',person.id]]);
  assert.equal(references.pickupDispatch,collected.pickup.collection.dispatchId);
  const eligibility=await h.api('/api/stall/returns/eligibility?orderId='+orderId,undefined,{as:buyer});
  assert.equal(eligibility.cancellation.eligible,false);
  assert.equal(eligibility.lines[0].eligible,true);
  assert.equal(Date.parse(eligibility.returnsOpen.endsAt)-Date.parse(collected.pickup.collection.completedAt),30*86400000);
  const returned=(await h.api('/api/stall/returns/requests',{orderId,kind:'return',lines:[{sku:'MUG',quantity:1,reason:'defective'}]},{as:buyer,status:201})).case;
  await h.api('/api/stall/returns',{requestId:returned.id,orderRevision:collected.revision,lines:[{sku:'MUG',quantity:1}]},{status:201});
  assert.ok((await h.api('/api/stall/account/privacy-requests',{kind:'erasure'},{as:buyer})).retainedFinancialOrderIds.includes(orderId));
  await deliverWebhook(h,secret,paid);
  assert.equal((await order(orderId)).status,'picked_up','a replayed payment leaves pickup complete');
  const businessOrder=async shop=>(await shop.api('/api/stall/exports/records')).orders.find(entry=>entry.id===orderId);
  const exported=await businessOrder(h);
  assert.deepEqual(exported.pickup.ready,collected.pickup.ready);
  assert.equal(exported.pickup.collection.dispatchId,collected.pickup.collection.dispatchId);
  assert.equal(exported.pickup.collection.completedAt,collected.pickup.collection.completedAt);
  const csv=await (await h.request('/api/stall/exports/orders')).text();
  assert.ok(csv.split('\r\n')[0].includes('"pickup"')&&csv.includes(exported.pickup.collection.dispatchId));
  destination=await installation();
  await destination.api('/api/stall/orders/history?orderId='+orderId,undefined,{status:404});
  await restore(destination,await archive(h));
  assert.deepEqual((await state(destination)).orders.find(entry=>entry.id===orderId).pickup,collected.pickup);
  assert.deepEqual((await businessOrder(destination)).pickup,exported.pickup);
  await destination.command('customer.erase',{email,confirm:'ERASE'});
  const erased=await businessOrder(destination);
  assert.equal(erased.customerEmail,null);
  assert.deepEqual(erased.pickup,exported.pickup);
  assert.equal((await h.api('/api/stall/account',undefined,{as:buyer})).orders.find(entry=>entry.id===orderId).pickup.status,'picked_up');
 } finally {await destination?.close();await h.close()}
});

test('SHIP-001: delivery ranges skip holidays at the cutoff and survive payment and later edits',async()=>{
 let onStockRead,destination;
 const stock=volumeStock(['TEE','DESK']),edge=stripeEdge({clock:()=>Date.parse('2026-05-22T18:00:00Z'),forward:async request=>{
  if(request.method==='GET')await onStockRead?.();
  return stock.forward(request);
 }}),secret=randomBytes(32).toString('hex');
 const setup={entry:fileURLToPath(new URL('./shipping-clock-worker.ts',import.meta.url)),bindings:{PIER_ORIGIN:'https://stock.example.test',PIER_SESSION:'test-stock-network-edge',PIER_CUSTOMER_ID:'shop',STRIPE_SECRET_KEY:'test-network-edge',STRIPE_WEBHOOK_SECRET:secret},outboundService:edge.handle};
 const h=await installation(setup);
 try {
  for(const [sku,name] of [['TEE','Linen tee'],['DESK','Oak desk']]) {
   const draft=await h.command('product.prepare',{sku,name,description:'',unitCents:2500,active:true});
   await h.command('product.approve',{sku,revision:draft.revision});
  }
  await h.command('shop.configure',{timeZone:'America/New_York'});
  const calendar={cutoff:'14:00',handlingDays:1,businessDays:[1,2,3,4,5],holidays:['2026-05-25']};
  const standard={code:'standard',name:'Domestic shipping',rate:flat(600),transit:{minDays:1,maxDays:2}};
  const save=(value,revision,opts)=>h.command('shipping.profile.save',{id:'general',value,revision},opts);
  const value={name:'General',calendar,services:[standard]};
  for(const invalid of [{...calendar,businessDays:[]},{...calendar,businessDays:[1,1]},{...calendar,holidays:['2026-02-30']},{...calendar,cutoff:'24:00'}])
   await save({...value,calendar:invalid},'unsaved',{status:400});
  await save({...value,services:[{...standard,transit:{minDays:3,maxDays:1}}]},'unsaved',{status:400});
  const member=await h.signIn('member@example.test');
  await save(value,'unsaved',{as:member,status:403});
  const original=await save(value,'unsaved');
  const time=at=>({as:'',headers:{'x-test-shipping-time':at}});
  const before=time('2026-05-22T17:59:59Z'),cutoff=time('2026-05-22T18:00:00Z'),after=time('2026-05-22T18:01:00Z');
  const beforeService=(await quote(h,[['TEE']],'10001',before)).services[0];
  const afterService=(await quote(h,[['TEE']],'10001',after)).services[0];
  assert.deepEqual(beforeService.estimate,{earliest:'2026-05-27',latest:'2026-05-28'});
  assert.deepEqual(afterService.estimate,{earliest:'2026-05-28',latest:'2026-05-29'});
  assert.equal((await quote(h,[['TEE']],'10001',cutoff)).services[0].quote,afterService.quote);
  assert.equal((await quote(h,[['TEE']],'10001',time('2026-05-25T15:00:00Z'))).services[0].quote,afterService.quote);
  assert.equal(beforeService.cents,afterService.cents);
  assert.notEqual(beforeService.quote,afterService.quote);

  const purchase=service=>({customerEmail:'buyer@example.test',lines:[{sku:'TEE',quantity:1}],shipping:{service:service.code,postalCode:'10001',quote:service.quote},expectedTotalCents:3100,idempotencyKey:randomUUID()});
  const stale=await h.api('/api/stall/checkout',purchase(beforeService),{...after,status:409});
  assert.equal(stale.error.code,'QUOTE_CHANGED');
  assert.equal(edge.sessions.size,0);

  const opened=await h.request('/api/stall/cart',{as:''}),cookie=opened.headers.getSetCookie().map(value=>value.split(';')[0]).join('; ');
  const cartBefore={...before,as:cookie},cartAfter={...after,as:cookie};
  const shopper={address:{name:'Buyer',line1:'1 Main St',city:'New York',state:'NY',postal_code:'10001',country:'US'}};
  const draft=purchase(beforeService);
  const {cart}=await h.api('/api/stall/cart',{customerEmail:draft.customerEmail,lines:draft.lines,shopper,shipping:draft.shipping},cartBefore);
  const cartRef={cartId:cart.id,revision:cart.revision};
  const reviewed=await h.api('/api/stall/cart/review',cartRef,cartBefore);
  assert.deepEqual(reviewed.review.shipping.estimate,beforeService.estimate);
  const staleCart=await h.api('/api/stall/cart/checkout',{...cartRef,reviewToken:reviewed.reviewToken},{...cartAfter,status:409});
  assert.equal(staleCart.error.code,'QUOTE_CHANGED');
  assert.deepEqual((await h.api('/api/stall/cart?cartId='+cart.id,undefined,cartAfter)).cart,cart);
  assert.equal(edge.sessions.size,0);

  // The first stock read is cart revalidation. On the second the reviewed
  // service disappears after the cart has locked and before an order exists.
  let stockReads=0,alternate;
  onStockRead=async()=>{
   if(++stockReads!==2)return;
   onStockRead=undefined;
   alternate=await save({...value,services:[{...standard,code:'ground'}]},original.revision);
  };
  const removed=await h.api('/api/stall/cart/checkout',{...cartRef,reviewToken:reviewed.reviewToken},{...cartBefore,status:409});
  assert.equal(removed.error.code,'QUOTE_CHANGED');
  assert.ok(alternate,'the service disappeared during order preparation');
  const reopened=(await h.api('/api/stall/cart?cartId='+cart.id,undefined,cartBefore)).cart;
  assert.notEqual(reopened.revision,cart.revision,'releasing the cart lock invalidates the previous review');
  assert.deepEqual({...reopened,revision:cart.revision},cart);
  await h.api('/api/stall/cart/checkout',{...cartRef,reviewToken:reviewed.reviewToken},{...cartBefore,status:409});
  assert.equal(edge.sessions.size,0);
  const oldDirect=await h.api('/api/stall/checkout',purchase(beforeService),{...before,status:409});
  assert.equal(oldDirect.error.code,'QUOTE_CHANGED');
  await save(value,alternate.revision);
  const freshBefore=(await quote(h,[['TEE']],'10001',before)).services[0];
  const freshAfter=(await quote(h,[['TEE']],'10001',after)).services[0];

  const orders=[];
  const address={line1:'1 Main St',line2:null,city:'New York',state:'NY',postal_code:'10001',country:'US'};
  for(const [service,at] of [[freshBefore,before],[freshAfter,after]]) {
   const input=purchase(service),{orderId}=await h.api('/api/stall/checkout',input,at);
   const session=[...edge.sessions.values()].find(entry=>entry.client_reference_id===orderId);
   const delivered=await deliverWebhook(h,secret,edge.pay(session.id,address));
   assert.equal(delivered.value.status,'reserved');
   orders.push({orderId,input,estimate:service.estimate});
  }

  const slow=await h.command('shipping.profile.save',{id:'slow',value:{name:'Slow',calendar,services:[{...standard,transit:{minDays:2,maxDays:4}}]}});
  const assignments=[{sku:'DESK',profile:'slow'}],review=await h.command('shipping.assign',{assignments});
  await h.command('shipping.assign',{assignments,fingerprint:review.fingerprint});
  assert.deepEqual((await quote(h,[['TEE'],['DESK']],'10001',before)).services[0].estimate,{earliest:'2026-05-28',latest:'2026-06-01'});
  await h.command('shipping.profile.save',{id:'slow',revision:slow.revision,value:{...slow.value,calendar:undefined}});
  assert.equal((await quote(h,[['TEE'],['DESK']],'10001',before)).services[0].estimate,undefined,'a partly configured basket carries no whole-order estimate');

  await h.command('shipping.configure',{shippingCents:700});
  assert.deepEqual((await quote(h,[['TEE']],'10001',before)).services[0].estimate,beforeService.estimate,'the simple rate editor preserves timing');
  const latest=(await state(h)).shipping.profiles.find(profile=>profile.id==='general');
  const updated=await save({...latest.value,calendar:{...calendar,handlingDays:3,holidays:[]},zones:[{name:'East',zipPrefixes:['1']}],services:[{...standard,transit:{minDays:4,maxDays:5}}]},latest.revision);
  const updatedQuote=await quote(h,[['TEE']],'10001',before);
  assert.notDeepEqual(updatedQuote.services[0].estimate,beforeService.estimate);
  assert.equal((await quote(h,[['TEE']],undefined,before)).estimateNeedsPostalCode,true);
  const recorded=(await state(h)).orders,exported=await h.api('/api/stall/exports/records');
  assert.deepEqual(exported.shipping.profiles.find(profile=>profile.id==='general'),updated);
  for(const {orderId,input,estimate} of orders) {
   assert.deepEqual(recorded.find(order=>order.id===orderId).shipping.estimate,estimate);
   assert.deepEqual(exported.orders.find(order=>order.id===orderId).shipping.estimate,estimate);
   assert.equal((await h.api('/api/stall/checkout',input,after)).orderId,orderId,'retry recovers the original purchase after calendar edits');
  }
  assert.equal(edge.sessions.size,2);
  destination=await installation(setup);
  const foreignOwner=await destination.request('/api/stall/exports/records',{as:h.cookie});
  assert.equal(foreignOwner.status,401);
  await restore(destination,await archive(h));
  const restored=await state(destination);
  assert.deepEqual(restored.shipping.profiles,exported.shipping.profiles);
  assert.equal(restored.timeZone,exported.timeZone);
  for(const {orderId,estimate} of orders) assert.deepEqual(restored.orders.find(order=>order.id===orderId).shipping.estimate,estimate);
  assert.deepEqual(await quote(destination,[['TEE']],'10001',before),updatedQuote);

  await save({...value,services:[standard,{...standard,code:'express',transit:{minDays:0,maxDays:1}}]},updated.revision);
  const customer=await h.signIn('headless-shopper@example.test'),origin='https://store.example.test';
  const {token}=await h.api('/api/stall/v1/admin/apps',{label:'Storefront',origin,scopes:['cart:write','checkout:write']});
  const headless=(path,body,at,opts={})=>h.api('/api/stall/v1'+path,body,{as:customer,...opts,headers:{...at.headers,origin,authorization:`Bearer ${token}`,...opts.headers}});
  const headlessCart=await headless('/carts',{lines:draft.lines},before,{headers:{'idempotency-key':randomUUID()}});
  const firstQuote=await headless(`/carts/${headlessCart.id}/quote`,{postalCode:'10001'},before);
  assert.deepEqual(firstQuote.services.map(service=>service.code),['standard','express']);
  assert.deepEqual(firstQuote.services[0].estimate,beforeService.estimate);
  const checkoutInput=service=>({cartId:headlessCart.id,expectedTotalCents:3100,shipping:purchase(service).shipping});
  const expiredKey={'idempotency-key':randomUUID()};
  assert.equal((await headless('/checkout',checkoutInput(firstQuote.services[0]),after,{headers:expiredKey,status:409})).error.code,'QUOTE_CHANGED');
  assert.equal((await headless(`/carts/${headlessCart.id}`,undefined,after)).locked,false);
  assert.equal(edge.sessions.size,2);
  const nextQuote=await headless(`/carts/${headlessCart.id}/quote`,{postalCode:'10001'},after);
  assert.equal((await headless('/checkout',checkoutInput(nextQuote.services[0]),after,{headers:expiredKey,status:409})).error.code,'IDEMPOTENCY');
  const freshKey={'idempotency-key':randomUUID()};
  const purchased=await headless('/checkout',checkoutInput(nextQuote.services[0]),after,{headers:freshKey});
  assert.equal((await headless('/checkout',checkoutInput(nextQuote.services[0]),after,{headers:freshKey})).orderId,purchased.orderId);
  assert.deepEqual((await state(h)).orders.find(order=>order.id===purchased.orderId).shipping.estimate,afterService.estimate);
  assert.equal(edge.sessions.size,3);
 } finally { if(destination)await destination.close(); await h.close(); }
});

test('SHIP-004: profiles price mixed baskets per service, refuse unserved lines before payment, and bulk reassignment invalidates open quotes while paid orders keep their profile revision and charge',async()=>{
 const stock=volumeStock(['TEE','DESK-A','DESK-B','STICKERS','CHAIR','MUG','BOOK']),edge=stripeEdge({forward:stock.forward}),secret=randomBytes(32).toString('hex');
 const h=await installation({bindings:{PIER_ORIGIN:'https://stock.example.test',PIER_SESSION:'test-stock-network-edge',PIER_CUSTOMER_ID:'shop',STRIPE_SECRET_KEY:'test-network-edge',STRIPE_WEBHOOK_SECRET:secret},outboundService:edge.handle});
 let destination;
 try {
  const put=async(sku,name,unitCents,weightGrams)=>{const draft=await h.command('product.prepare',{sku,name,description:'',unitCents,active:true,details:{weightGrams}});return h.command('product.approve',{sku,revision:draft.revision})};
  await put('TEE','Linen tee',2500,200);await put('DESK-A','Oak desk',30000,20000);await put('DESK-B','Pine desk',28000,18000);await put('STICKERS','Sticker pack',500,20);
  await put('CHAIR','Armchair',40000,9000);await put('MUG','Ceramic mug',1500,300);await put('BOOK','Hardcover book',4000,800);
  const profile=async(id,value,revision)=>h.command('shipping.profile.save',{id,value,...(revision?{revision}:{})});
  const saved={};
  saved.general=await profile('general',{name:'General',services:[{code:'ups-ground',name:'UPS Ground',rate:flat(600)},{code:'usps-priority',name:'USPS Priority',rate:flat(600)}]},'unsaved');
  saved.oversized=await profile('oversized',{name:'Oversized',shipFrom:'Warehouse',zones:[{name:'East coast',zipPrefixes:['0','1','2','3']}],services:[{code:'ups-ground',name:'UPS Ground',rate:flat(2500)}]});
  saved.stickers=await profile('stickers',{name:'Free-shipping stickers',services:[{code:'ups-ground',name:'UPS Ground',rate:{type:'free'}},{code:'usps-priority',name:'USPS Priority',rate:{type:'free'}}]});
  saved.furniture=await profile('furniture',{name:'Furniture',services:[]});
  const assign=async(rows,extra={})=>{const review=await h.command('shipping.assign',{assignments:rows.map(([sku,profile])=>({sku,profile})),...extra});return h.command('shipping.assign',{assignments:rows.map(([sku,profile])=>({sku,profile})),fingerprint:review.fingerprint})};
  await assign([['DESK-A','oversized'],['DESK-B','oversized'],['STICKERS','stickers'],['CHAIR','furniture']]);

  // One general and one oversized item to a US ZIP: a single UPS Ground option at exactly $31.00.
  let mixed=await quote(h,[['TEE'],['DESK-A']],'10001');
  assert.deepEqual(mixed.services.map(service=>[service.code,service.cents]),[['ups-ground',3100]]);
  assert.equal((await quote(h,[['TEE'],['DESK-A'],['STICKERS']],'10001')).services[0].cents,3100,'a free-shipping item leaves the charge unchanged');
  assert.deepEqual((await quote(h,[['TEE']],'10001')).services.map(service=>[service.code,service.cents]),[['ups-ground',600],['usps-priority',600]]);

  // A pickup place and a local-delivery area open the other two modes.
  await h.command('shipping.place',{kind:'pickup',value:{name:'Studio',address:'1 Main St, New York NY',hours:'Sat 10–4',instructions:'Ring the bell'}});
  await h.command('shipping.place',{kind:'delivery',value:{zipPrefixes:['100'],feeCents:1500,minimumCents:5000,instructions:'Delivered Saturday'}});
  const furniture=await quote(h,[['TEE'],['DESK-A'],['STICKERS'],['CHAIR']],'10001');
  assert.deepEqual(furniture.services.map(service=>service.kind).sort(),['delivery','pickup'],'shipped services disappear; pickup and local delivery remain');
  assert.ok(furniture.notes.some(note=>note.includes('Armchair')&&note.includes('picked up or delivered locally')),'the cause names the item');
  assert.equal(money(furniture,'pickup'),0);assert.equal(money(furniture,'local-delivery'),1500);
  assert.match(furniture.services.find(service=>service.kind==='pickup').detail,/1 Main St/);
  assert.ok((await quote(h,[['TEE']],'90210')).notes.some(note=>note.includes('outside the local delivery area')));
  assert.ok((await quote(h,[['MUG']],'10001')).notes.some(note=>note.includes('$')&&note.includes('local delivery')),'the amount still needed to qualify is stated');

  // The oversized profile does not serve this ZIP: the line is named, checkout refuses before any payment, the rest of the basket still quotes.
  const far=await quote(h,[['TEE'],['DESK-A']],'99501');
  assert.deepEqual(far.unserved.map(line=>line.name),['Oak desk']);assert.ok(far.notes.some(note=>note.includes('Oak desk')));
  assert.ok(!far.services.some(service=>service.kind==='ship'));
  const sessions=edge.sessions.size;
  const refused=await h.api('/api/stall/checkout',{customerEmail:'far@example.test',lines:[{sku:'TEE',quantity:1},{sku:'DESK-A',quantity:1}],shipping:{service:'ups-ground',postalCode:'99501'},idempotencyKey:randomUUID()},{as:'',status:409});
  assert.equal(refused.error.code,'SHIPPING_UNSERVED');assert.match(refused.error.message,/Oak desk/);assert.equal(edge.sessions.size,sessions,'nothing is created at the provider');
  assert.equal(money(await quote(h,[['TEE']],'99501'),'ups-ground'),600,'the remaining basket still ships there');
  await h.api('/api/stall/checkout',{customerEmail:'x@example.test',lines:[{sku:'TEE',quantity:1}],idempotencyKey:randomUUID()},{as:'',status:409});
  await h.api('/api/stall/checkout',{customerEmail:'x@example.test',lines:[{sku:'TEE',quantity:1}],shipping:{service:'ups-ground',postalCode:'1000'},idempotencyKey:randomUUID()},{as:'',status:400});

  // A paid order keeps the profile revisions and the quoted charge it was sold under.
  const open=mixed.services[0];
  const paidOrder=await h.api('/api/stall/checkout',{customerEmail:'buyer@example.test',lines:[{sku:'TEE',quantity:1},{sku:'DESK-A',quantity:1}],shipping:{service:'ups-ground',postalCode:'10001',quote:open.quote},expectedTotalCents:2500+30000+3100,idempotencyKey:randomUUID()},{as:''});
  const session=[...edge.sessions.values()].find(entry=>entry.client_reference_id===paidOrder.orderId);
  assert.equal(session.total_details.amount_shipping,3100);
  const delivered=await deliverWebhook(h,secret,edge.pay(session.id,{line1:'1 Main St',line2:null,city:'New York',state:'NY',postal_code:'10001',country:'US'}));assert.equal(delivered.value.status,'reserved');
  const original=(await state(h)).orders.find(entry=>entry.id===paidOrder.orderId);
  assert.equal(original.shippingCents,3100);assert.equal(original.shipping.service.code,'ups-ground');assert.equal(original.shipping.postalCode,'10001');
  assert.deepEqual(original.shipping.profiles.map(entry=>[entry.id,entry.revision]).sort(),[['general',saved.general.revision],['oversized',saved.oversized.revision]]);

  // Editing a profile invalidates open quotes.
  const edited=await profile('oversized',{...saved.oversized.value,services:[{code:'ups-ground',name:'UPS Ground',rate:flat(2600)}]},saved.oversized.revision);
  await h.api('/api/stall/checkout',{customerEmail:'late@example.test',lines:[{sku:'TEE',quantity:1},{sku:'DESK-A',quantity:1}],shipping:{service:'ups-ground',postalCode:'10001',quote:open.quote},idempotencyKey:randomUUID()},{as:'',status:409});
  mixed=await quote(h,[['TEE'],['DESK-A']],'10001');assert.equal(money(mixed,'ups-ground'),3200);assert.notEqual(mixed.services[0].quote,open.quote);
  await profile('oversized',edited.value,saved.oversized.revision).catch(()=>{});
  await h.command('shipping.profile.save',{id:'oversized',value:edited.value,revision:saved.oversized.revision},{status:409});
  saved.oversized=edited;

  // Bulk reassignment through the grid door and the catalog CSV: reviewed first, applied only with the reviewed fingerprint.
  const before=await quote(h,[['TEE'],['DESK-A'],['DESK-B']],'10001');assert.equal(money(before,'ups-ground'),3200);
  const grid=await h.command('shipping.assign',{assignments:[{sku:'DESK-A',profile:'general'}]});
  assert.deepEqual(grid.changes.map(change=>[change.sku,change.from,change.to]),[['DESK-A','oversized','general']]);
  assert.equal((await state(h)).shipping.assignments['DESK-A'],'oversized','a review changes nothing');
  await h.command('shipping.assign',{assignments:[{sku:'DESK-A',profile:'general'}],fingerprint:'0'.repeat(64)},{status:409});
  await h.command('shipping.assign',{assignments:[{sku:'DESK-A',profile:'general'}],fingerprint:grid.fingerprint});
  await h.api('/api/stall/checkout',{customerEmail:'late@example.test',lines:[{sku:'TEE',quantity:1},{sku:'DESK-A',quantity:1}],shipping:{service:'ups-ground',postalCode:'10001',quote:mixed.services[0].quote},idempotencyKey:randomUUID()},{as:'',status:409});
  assert.equal(money(await quote(h,[['TEE'],['DESK-A']],'10001'),'ups-ground'),600,'the new quote changes');
  const csv='SKU,Shipping Profile\nDESK-B,general\nCHAIR,furniture\n';
  const csvReview=await h.command('shipping.assign',{csv});
  assert.deepEqual(csvReview.changes.map(change=>change.sku),['DESK-B']);assert.equal(csvReview.unchanged,1);
  await h.command('shipping.assign',{csv:'SKU,Profile\nDESK-B,general\n'},{status:400});
  await h.command('shipping.assign',{csv:'SKU,Shipping Profile\nNOPE,general\n'},{status:400});
  await h.command('shipping.assign',{csv:'SKU,Shipping Profile\nDESK-B,missing\n'},{status:400});
  await h.command('shipping.assign',{csv,fingerprint:csvReview.fingerprint});
  assert.equal(money(await quote(h,[['TEE'],['DESK-A'],['DESK-B']],'10001'),'ups-ground'),600);
  const after=(await state(h)).orders.find(entry=>entry.id===paidOrder.orderId);
  assert.equal(after.shippingCents,3100);assert.deepEqual(after.shipping.profiles,original.shipping.profiles,'the paid order still shows its original profile revisions');

  // Weight, price, handling and surcharge rates; profiles in use cannot be removed; roles and strict fields.
  await profile('media',{name:'Media mail',services:[{code:'media',name:'Media mail',rate:{type:'weight',tiers:[{upToGrams:500,cents:400},{upToGrams:2000,cents:900}]},handlingCents:100,surchargeCents:50}]});
  await profile('books',{name:'Books',services:[{code:'media',name:'Media mail',rate:{type:'price',tiers:[{upToCents:5000,cents:500},{upToCents:20000,cents:0}]}}]});
  await assign([['MUG','media'],['BOOK','books']]);
  assert.equal(money(await quote(h,[['MUG',3]],'10001'),'media'),900+100+150,'900 g falls in the second weight band, plus handling and 3 surcharges');
  assert.equal(money(await quote(h,[['MUG',1]],'10001'),'media'),400+100+50);
  assert.equal(money(await quote(h,[['BOOK',1]],'10001'),'media'),500);assert.equal(money(await quote(h,[['BOOK',5]],'10001'),'media'),0);assert.equal(money(await quote(h,[['BOOK',6]],'10001'),'media'),undefined,'above the last price band the service is not offered');
  assert.equal(money(await quote(h,[['MUG',1],['BOOK',1]],'10001'),'media'),550+500,'each profile prices its own items in the shared service');
  assert.equal((await quote(h,[['MUG',1],['TEE',1]],'10001')).services.filter(service=>service.kind==='ship').length,0,'a service only one profile offers is not offered');
  const live=(await state(h)).shipping.profiles.find(entry=>entry.id==='media');
  await h.command('shipping.profile.delete',{id:'media',revision:live.revision},{status:409});
  const member=await h.signIn('shipping-member@example.test');
  await h.command('shipping.profile.save',{id:'extra',value:{name:'Extra',services:[{code:'x',name:'X',rate:flat(100)}]}},{as:member,status:403});
  for(const bad of [{name:'Bad',services:[{code:'pickup',name:'X',rate:flat(1)}]},{name:'Bad',services:[{code:'a',name:'A',rate:flat(1)},{code:'a',name:'B',rate:flat(1)}]},{name:'Bad',services:[{code:'a',name:'A',rate:{type:'weight',tiers:[{upToGrams:500,cents:1},{upToGrams:400,cents:2}]}}]},{name:'Bad',zones:[{name:'Z',zipPrefixes:['abc']}],services:[{code:'a',name:'A',rate:flat(1)}]},{name:'Bad',services:[],pickup:false,delivery:false},{name:'Bad',services:[{code:'a',name:'A',rate:flat(1),secret:1}]},{name:'general',services:[{code:'a',name:'A',rate:flat(1)}]}])
   await h.command('shipping.profile.save',{id:'bad',value:bad},{status:bad.name==='general'?409:400});
  await h.command('shipping.profile.delete',{id:'general',revision:saved.general.revision},{status:409});

  // A pickup order is paid without collecting a shipping address; a shop may hold 99 custom profiles and no more.
  const pick=await h.api('/api/stall/checkout',{customerEmail:'pickup@example.test',lines:[{sku:'TEE',quantity:1}],shipping:{service:'pickup',postalCode:'10001'},idempotencyKey:randomUUID()},{as:''});
  const pickSession=[...edge.sessions.values()].find(entry=>entry.client_reference_id===pick.orderId);assert.equal(pickSession.shipping_address_collection,null,'pickup collects no shipping address');assert.deepEqual(session.shipping_address_collection,{allowed_countries:['US']});
  const pickup=(await state(h)).orders.find(entry=>entry.id===pick.orderId);
  assert.equal(pickup.shippingCents,0);assert.equal(pickup.shipping.service.kind,'pickup');assert.equal(pickup.shipping.place.name,'Studio');
  for(let i=0;i<99-5;i++) await profile(`custom-${i}`,{name:`Custom ${i}`,services:[{code:'x',name:'X',rate:flat(100)}]});
  assert.equal((await state(h)).shipping.profiles.length,100);
  await h.command('shipping.profile.save',{id:'one-too-many',value:{name:'One too many',services:[{code:'x',name:'X',rate:flat(100)}]}},{status:409});

  // Profiles, places and assignments travel in the archive and the business export.
  const records=await h.api('/api/stall/exports/records');
  assert.ok(records.shipping.profiles.length>=100&&records.shipping.assignments.STICKERS==='stickers'&&records.shipping.places.pickup.value.name==='Studio');
  destination=await installation({bindings:{PIER_ORIGIN:'https://stock.example.test',PIER_SESSION:'test-stock-network-edge',PIER_CUSTOMER_ID:'shop',STRIPE_SECRET_KEY:'test-network-edge',STRIPE_WEBHOOK_SECRET:secret},outboundService:edge.handle});
  await restore(destination,await archive(h));
  const restored=(await state(destination)).shipping;
  assert.equal(restored.profiles.length,100);assert.equal(restored.assignments.STICKERS,'stickers');assert.equal(restored.places.delivery.value.feeCents,1500);
  assert.equal(money(await quote(destination,[['TEE'],['STICKERS']],'10001'),'ups-ground'),600);
 }finally{if(destination)await destination.close();await h.close()}
});

test('SHIP-001: an Australian shop sells to Australia and New Zealand in its own currency at each country’s rate, with GST in its prices',async()=>{
 const stock=volumeStock(['WOOL-KELP']),currency='aud',edge=stripeEdge({forward:stock.forward,livemode:true,currency,countries:['AU','NZ']}),secret=randomBytes(32).toString('hex');
 const setup={market:{currency,shipsTo:['AU','NZ'],includedTax:{name:'GST',percent:10,number:'ABN 12 345 678 901'}},bindings:{PIER_ORIGIN:'https://stock.example.test',PIER_SESSION:'test-stock-network-edge',PIER_CUSTOMER_ID:'shop',STRIPE_SECRET_KEY:'test-network-edge',STRIPE_WEBHOOK_SECRET:secret},outboundService:edge.handle};
 const h=await installation(setup);let copy;
 try {
  await publish(h,'WOOL-KELP','Hand-dyed wool',3200);
  // One flat charge can differ by country, through the same command an agent's shipping tool runs.
  const rates=(au,nz)=>({shippingRates:[{country:'NZ',shippingCents:nz},{country:'AU',shippingCents:au}]});
  assert.match((await h.command('shipping.configure',{shippingRates:[{country:'AU',shippingCents:900}]},{status:400})).error.message,/AU, NZ/);
  await h.command('shipping.configure',rates(900,1800));
  await h.command('shipping.configure',rates(950,1900));
  for(const [country,cents] of [['AU',950],['NZ',1900]]) {
   const {services:[only,...rest]}=await h.api('/api/stall/shipping/quote',{lines:[{sku:'WOOL-KELP',quantity:1}],country},{as:''});
   assert.deepEqual([only.code,only.cents,rest.length],['standard',cents,0]);
  }
  assert.equal((await state(h)).shippingCents,null);
  await h.command('shipping.configure',{shippingCents:700});
  assert.equal((await state(h)).shippingCents,700,'one charge everywhere is the simple case again');
  const promotion={code:'WOOL10',startsAt:new Date(Date.now()-60000).toISOString(),endsAt:new Date(Date.now()+86400000).toISOString(),minimumBasketCents:0,maxUsesPerCustomer:1,maxTotalUses:10,maxShippingDiscountCents:10000,rule:{method:'code',type:'order',valueType:'percentage',value:1000}};
  await h.api('/api/stall/promotions',promotion);
  const offer=await h.api('/api/stall/promotions/quote',{lines:[{sku:'WOOL-KELP',quantity:1}],customerEmail:'buyer@example.test',promotionCode:'WOOL10',shipping:{country:'NZ',postalCode:'7010'}},{as:''});
  assert.deepEqual([offer.applicable,offer.currency,offer.totalCents],[true,currency,3580]);
  const [general]=(await state(h)).shipping.profiles,service=(code,country,rate)=>({code,name:code,countries:[country],rate});
  const profile=services=>({id:'general',revision:general.revision,value:{name:'General',services}});
  await h.command('shipping.profile.save',profile([service('us-post','US',flat(100))]),{status:400});
  const zoned=profile([service('au-post','AU',flat(995))]);
  assert.match((await h.command('shipping.profile.save',{...zoned,value:{...zoned.value,zones:[{name:'Metro',zipPrefixes:['30000']}]}},{status:400})).error.message,/one to four digits/);
  await h.command('shipping.profile.save',profile([service('au-post','AU',flat(995)),service('nz-post','NZ',flat(1995))]));
  await h.api('/api/stall/promotions',{...promotion,code:'TASFREE',rule:{method:'code',type:'free_shipping',zones:['7']}});
  for(const [country,postalCode,applicable] of [['AU','7250',true],['NZ','7010',false]]) assert.equal((await h.api('/api/stall/promotions/quote',{lines:[{sku:'WOOL-KELP',quantity:1}],customerEmail:'buyer@example.test',promotionCode:'TASFREE',shipping:{country,postalCode}},{as:''})).applicable,applicable,'a postcode zone means the shop’s own country');

  const tas={name:'Maeve Example',line1:'14 Example Street',city:'Launceston',state:'TAS',postal_code:'7250',country:'AU'};
  const nz={name:'Aroha Example',line1:'3 Example Road',city:'Nelson',state:'',postal_code:'7010',country:'NZ'};
  const texas={name:'Test Customer',line1:'1 Maker Lane',city:'Austin',state:'TX',postal_code:'78702',country:'US'};
  const lines=[{sku:'WOOL-KELP',quantity:2}],place=({country,postal_code})=>({country,postalCode:postal_code});
  const offered=async to=>(await h.api('/api/stall/shipping/quote',{lines,...place(to)},{as:''})).services;
  const [post]=await offered(tas),[abroad]=await offered(nz);
  assert.deepEqual([post.code,post.cents,abroad.code,abroad.cents],['au-post',995,'nz-post',1995]);
  const checkout=(address,shipping,{reviewed={},...options}={})=>h.api('/api/stall/checkout',{customerEmail:'buyer@example.test',lines,idempotencyKey:randomUUID(),shipping,shopper:{address},...reviewed},{as:'',...options});
  await checkout(texas,place(texas),{status:400});
  assert.equal((await checkout(nz,place(tas),{status:400})).error.code,'DESTINATION_UNAVAILABLE','a New Zealand parcel cannot take the Australian rate');

  const order=async id=>(await state(h)).orders.find(entry=>entry.id===id),paid=[];
  for(const [address,service,total] of [[tas,post,7395],[nz,abroad,8395]]) {
   const {orderId}=await checkout(address,{...place(address),service:service.code,quote:service.quote});
   const session=[...edge.sessions.values()].find(entry=>entry.client_reference_id===orderId);
   assert.deepEqual([session.amount_total,session.currency,edge.sentAddress.get(session.id).country],[total,currency,address.country]);
   const {name,...collected}=address;
   assert.equal((await deliverWebhook(h,secret,edge.pay(session.id,{...collected,state:collected.state||null}))).response.status,200);
   paid.push(await order(orderId));
  }
  for(const value of paid) {
   assert.deepEqual([value.status,value.currency],['reserved',currency]);
   assert.deepEqual(value.reservation.lines.map(line=>[line.quantity,line.price]),[['2',undefined]],'Pier holds the goods without a wrongly labelled price');
  }
  assert.equal(stock.payments.size,0);
  assert.match(h.messages.find(message=>message.text?.includes('payment is confirmed')).text,/Total: A\$73\.95/);

  // GST is inside the price at home and absent from an export. Stripe's own fee is noted without disturbing the order.
  const confirmed=total=>h.messages.find(message=>message.text?.includes('payment is confirmed')&&message.text.includes(total)).text;
  assert.match(confirmed('A$73.95'),/Includes GST: A\$6\.72\n.*ABN 12 345 678 901/);
  assert.match(confirmed('A$83.95'),/No GST charged on this delivery/);
  const shopTotals=async()=>(await h.api('/api/stall/analytics/report?from=2020-01-01&to=2099-12-31')).totals;
  assert.deepEqual([(await shopTotals()).taxCents,(await shopTotals()).feesCents],[672,null],'a fee Stripe has not named is not zero');
  assert.equal((await (await h.mf.getWorker()).scheduled({scheduledTime:new Date(),cron:'* * * * *'})).outcome,'ok');
  const noted=await Promise.all(paid.map(({id})=>order(id)));
  assert.deepEqual(noted.map(({payment,revision})=>[payment.feeCents,revision]),[[156,paid[0].revision],[173,paid[1].revision]]);
  assert.equal((await shopTotals()).feesCents,329);
  const signedIn=await h.signIn('buyer@example.test'),receiptText=async({id})=>(await extractText(new Uint8Array(await (await h.request(`/api/stall/account/orders/${id}/receipt.pdf`,{as:signedIn})).arrayBuffer()),{mergePages:true})).text;
  const [invoice,exported]=await Promise.all(paid.map(receiptText));
  assert.match(invoice,/Tax invoice.*ABN 12 345 678 901/s);assert.match(invoice,/GST included in the total\s*A\$6\.72/);
  assert.match(exported,/Payment receipt/);

  // Goods, postage and the discount add up to the total the buyer reads.
  const [discounted]=await offered(tas),{orderId:reducedId}=await checkout(tas,{...place(tas),service:discounted.code,quote:discounted.quote},{reviewed:{promotionCode:'WOOL10',expectedTotalCents:6755}});
  const reduced=[...edge.sessions.values()].find(entry=>entry.client_reference_id===reducedId),{name:_,...home}=tas;
  await deliverWebhook(h,secret,edge.pay(reduced.id,home));
  assert.match(confirmed('A$67.55'),/— A\$64\.00\n\nShipping: A\$9\.95\nDiscount: -A\$6\.40\nTotal: A\$67\.55\nIncludes GST: A\$6\.14/);

  // The discount of an earlier currency is no part of this budget, so the promotion ends where the shop's currency changed.
  const again=()=>h.api('/api/stall/promotions/quote',{lines,customerEmail:'second@example.test',promotionCode:'WOOL10',shipping:{country:'AU',postalCode:'7250'}},{as:''});
  const listed=async()=>(await h.api('/api/stall/promotions')).promotions.map(({otherCurrencyUses})=>otherCurrencyUses);
  const sellIn=code=>h.db.prepare("UPDATE st_orders SET value_json=json_set(value_json,'$.currency',?) WHERE id=?").bind(code,reducedId).run();
  assert.deepEqual([(await again()).applicable,await listed()],[true,[0,0]]);
  await sellIn('usd');
  const ended=await again();
  assert.deepEqual([ended.applicable,ended.reason,(await listed()).sort()],[false,'CURRENCY',[0,1]]);
  await sellIn(currency);

  const sale=(address,total)=>({idempotencyKey:randomUUID(),customerEmail:'staff-sale@example.test',name:address.name,address,lines,expectedTotalCents:total,amountCents:total,method:'cash',receivedOn:new Date(Date.now()-86400000).toISOString().slice(0,10)});
  await h.command('order.manual',sale(texas,8395),{status:400});
  const recorded=await h.command('order.manual',sale(nz,8395));
  assert.deepEqual([recorded.status,recorded.currency,recorded.shipping.country],['reserved',currency,'NZ']);

  // An order moves in from the old shop only in this shop's currency; one that names none is in US dollars.
  const movedFrom={system:'Shopify',recordId:'#1042',placedAt:'2026-08-30T10:00:00+10:00',currency:'AUD',shippingCents:1500},old={customerEmail:'moved@example.test',name:nz.name,address:nz,lines:[{sku:'WOOL-KELP',quantity:1,unitCents:2900}],expectedTotalCents:4400,movedFrom};
  for(const other of ['USD',undefined]) assert.equal((await h.command('order.manual',{...old,movedFrom:{...movedFrom,currency:other}},{status:400})).error.code,'CURRENCY_MISMATCH');
  const moved=await h.command('order.manual',old);
  assert.deepEqual([moved.status,moved.currency,moved.totalCents,moved.shipping.country],['reserved',currency,4400,'NZ']);
  assert.equal(moved.movedFrom.taxCents,null,'tax nobody named is not known, and never zero');
  const past={recordId:'#0999',email:'moved@example.test',createdAt:'2026-07-01T10:00:00+10:00',currency:'AUD',status:'shipped',paid:true,lines:[{sku:'OLD',name:'Old wool',quantity:1,unitCents:2000}],totalCents:2000,address:tas},preview=(row,options)=>h.api('/api/stall/customers/history/preview',{source:'Shopify',rows:[row]},options);
  assert.equal((await preview({...past,currency:'NZD'},{status:400})).error.code,'CURRENCY_MISMATCH');
  await h.api('/api/stall/customers/history/apply',{source:'Shopify',rows:[past],confirmed:true,fingerprint:(await preview(past)).fingerprint});
  const history=JSON.parse((await h.db.prepare('SELECT value_json FROM st_customer_order_history').first()).value_json);
  assert.deepEqual([history.currency,history.taxCents],[currency,null]);

  // A state written in full is the same place as its code.
  assert.equal((await h.command('order.manual',sale({...tas,state:'Tasmania'},7395))).shippingDetails.address.state,'TAS');

  // An order from before the shop chose this market stays in US dollars. It is named beside each total, never added to one.
  const analytics='/api/stall/analytics/report?from=2020-01-01&to=2030-12-31',buyer=async()=>(await h.api('/api/stall/customers')).customers.find(({emails})=>emails.includes('moved@example.test'));
  const [report,customer]=[await h.api(analytics),await buyer()];
  const earlier={...recorded,id:randomUUID(),revision:randomUUID(),checkoutKey:randomUUID(),currency:'usd',customerEmail:'moved@example.test'};
  await h.db.prepare('INSERT INTO st_orders VALUES(?,?,?)').bind(earlier.id,JSON.stringify(earlier),earlier.revision).run();
  const others=[{orderId:earlier.id,currency:'USD',totalCents:8395}],reportNow=await h.api(analytics),customerNow=await buyer();
  assert.ok(!('otherCurrencyOrders' in report)&&!('otherCurrencyOrders' in customer));
  assert.deepEqual([reportNow.totals,reportNow.otherCurrencyOrders],[report.totals,others]);
  assert.deepEqual([customerNow.paidCents,customerNow.refundedCents,customerNow.otherCurrencyOrders],[customer.paidCents,customer.refundedCents,others]);
  assert.match(await (await h.request('/api/stall/analytics/report.csv?from=2020-01-01&to=2030-12-31')).text(),new RegExp('other_currency_order.*'+earlier.id));
  // A draft priced before the change is refused until it is priced again.
  const draft=await h.command('order.draft.save',{customerEmail:'staff-sale@example.test',name:nz.name,address:nz,lines,expectedTotalCents:8395,paymentInstructions:'Pay by transfer'});
  await h.db.prepare("UPDATE st_order_drafts SET value_json=json_remove(value_json,'$.currency')").run();
  for(const [type,more] of [['order.draft.invoice',{}],['order.draft.record',{amountCents:8395,method:'cash',receivedOn:'2026-01-05'}]])
   assert.equal((await h.command(type,{draftId:draft.id,revision:draft.revision,...more},{status:409})).error.code,'CURRENCY_MISMATCH',type);

  const batch=await h.command('shipment.batch.review',{orders:paid.map(({id},index)=>({orderId:id,reference:`AUPOST-${index}`}))});
  await h.command('shipment.batch.approve',{id:batch.id,revision:batch.revision});
  let value=await order(paid[1].id);
  assert.equal(value.shipment.status,'shipped');
  value=await h.command('refund.prepare',{orderId:value.id,revision:value.revision,kind:'goodwill',amountCents:500,reason:'One skein arrived late'});
  value=await h.command('refund.approve',{orderId:value.id,refundId:value.refunds[0].id,revision:value.revision});
  assert.equal(value.refunds[0].status,'succeeded');

  // The owner refunds two payments in Stripe itself: part of a sent order, and all of one that was never sent.
  const minute=async()=>assert.equal((await (await h.mf.getWorker()).scheduled({scheduledTime:new Date(),cron:'* * * * *'})).outcome,'ok');
  const sessionOf=id=>[...edge.sessions.values()].find(entry=>entry.client_reference_id===id);
  edge.refundInStripe(sessionOf(paid[0].id),1000);edge.refundInStripe(reduced,6755);await minute();
  let [sent,unsent]=await Promise.all([paid[0].id,reducedId].map(order));
  assert.deepEqual([sent,unsent].map(entry=>entry.stripeRefunds.map(refund=>refund.amountCents)),[[1000],[6755]]);
  await minute();assert.equal((await order(sent.id)).revision,sent.revision,'one refund is noted once');
  assert.equal((await h.command('refund.prepare',{orderId:sent.id,revision:sent.revision,kind:'goodwill',amountCents:100,reason:'Again'},{status:409})).error.code,'STRIPE_REFUND');
  assert.deepEqual((await h.command('shipment.batch.review',{orders:[{orderId:unsent.id,reference:'AUPOST-9'}]})).skipped.map(entry=>entry.code),['STRIPE_REFUND']);
  const reports=await h.api('/api/stall/agent-token',{reports:true});
  const tool=async name=>(await h.api('/mcp',{jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:{}}},{as:'',headers:{accept:'application/json, text/event-stream',authorization:`Bearer ${reports.token}`}})).result.structuredContent;
  const steps=async()=>(await tool('stall.work.list')).steps.filter(step=>[sent.id,unsent.id].includes(step.orderId)).map(step=>[step.do,step.by,step.amountCents]).sort((a,b)=>a[2]-b[2]);
  assert.deepEqual(await steps(),[['settle_refund','person',1000],['settle_refund','person',6755]]);
  [sent,unsent]=await Promise.all([sent,unsent].map(({id,revision})=>h.command('refund.record',{orderId:id,revision,reason:'Refunded from my phone'})));
  assert.deepEqual([sent,unsent].map(entry=>[entry.stripeRefunds,...entry.refunds.map(refund=>[refund.kind,refund.status,refund.amountCents])]),[[undefined,['goodwill','succeeded',1000]],[undefined,['cancellation','succeeded',6755]]]);
  assert.deepEqual(await steps(),[],'the unsent order is closed and nothing is left to do');
  assert.equal((await h.command('refund.record',{orderId:sent.id,revision:sent.revision,reason:'Twice'},{status:409})).error.code,'STRIPE_REFUND');
  // The carrier lost it: the rest goes back under that name. The only GST left is A$6.72 in the A$73.95 the staff recorded.
  sent=await h.command('refund.prepare',{orderId:sent.id,revision:sent.revision,kind:'goodwill',cause:'lost_parcel',amountCents:6395,reason:'Never arrived'});
  const drafted=await archive(h),approval={orderId:sent.id,revision:sent.revision};
  sent=await h.command('refund.approve',{orderId:sent.id,revision:sent.revision});
  assert.deepEqual([sent.refunds.at(-1).status,sent.refunds.at(-1).cause],['succeeded','lost_parcel']);
  const kept=(await tool('stall.sales.reconcile')).currencies.find(entry=>entry.currency==='AUD');
  assert.deepEqual([kept.successfulRefundsCents,kept.taxCents],[500+1000+6755+6395,672]);
  // A shop restored from before that approval finds the same refund in Stripe and takes it over instead of paying it again.
  copy=await installation(setup);await restore(copy,drafted);
  const paidBack=edge.refunds.size,settled=await copy.command('refund.approve',approval);
  assert.deepEqual([settled.refunds.map(refund=>[refund.status,refund.amountCents]),edge.refunds.size],[[['succeeded',1000],['succeeded',6395]],paidBack]);

  // A bank takes a payment back. Nothing leaves while it decides. A lost one is recorded like a refund, without a mail that promises money.
  const [post2]=await offered(tas),{orderId:disputed}=await checkout(tas,{...place(tas),service:post2.code,quote:post2.quote});
  await deliverWebhook(h,secret,edge.pay(sessionOf(disputed).id,home));
  const claim=edge.dispute(sessionOf(disputed)),mails=h.messages.length;await minute();
  const held=await order(disputed),refused=async(type,more)=>(await h.command(type,{orderId:disputed,revision:held.revision,...more},{status:409})).error.code;
  assert.deepEqual([held.stripeRefunds[0].pending,await refused('shipment.prepare',{reference:'AUPOST-10'}),await refused('refund.record',{reason:'Too early'})],[true,'STRIPE_DISPUTE','STRIPE_DISPUTE']);
  claim.status='won';await minute();
  assert.equal((await order(disputed)).stripeRefunds,undefined,'the goods may leave again');
  claim.status='lost';await minute();
  const over=await h.command('refund.record',{orderId:disputed,revision:(await order(disputed)).revision,reason:'The bank decided for the customer'});
  assert.deepEqual([over.refunds.map(refund=>[refund.kind,refund.amountCents]),h.messages.length],[[['cancellation',7395]],mails]);
  await h.api('/api/stall/customer-balances',{commandId:randomUUID(),type:'issue',email:'buyer@example.test',kind:'credit',amountCents:500,currency:'usd',revision:'initial',reason:'Test',confirmed:true},{status:409});
 }finally{await copy?.close();await h.close()}
});
