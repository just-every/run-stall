import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes,randomUUID } from 'node:crypto';
import { archive,installation,restore } from './harness.mjs';
import { deliverWebhook,publish,stripeEdge } from './network.mjs';
import { volumeStock } from './volume-stock.mjs';

test('issued gift cards pay across orders, reject a racing overspend and restore the right tender once',async()=>{
 const stock=volumeStock(['MUG-BLUE']),webhookSecret=randomBytes(32).toString('hex');
 const edge=stripeEdge({forward:stock.forward});
 const bindings={PIER_ORIGIN:'https://stock.example.test',PIER_SESSION:'pier_channel=fixture',PIER_CUSTOMER_ID:'shop',STRIPE_SECRET_KEY:'stripe-fixture',STRIPE_WEBHOOK_SECRET:webhookSecret};
 const h=await installation({bindings,outboundService:edge.handle});
 const cards='/api/stall/gift-cards',checkout='/api/stall/checkout';
 try {
  await publish(h,'MUG-BLUE','Blue ceramic mug',2000);
  await h.command('shipping.configure',{shippingCents:450});
  const member=await h.signIn('gift-card-shopper@example.test');
  const issue={commandId:randomUUID(),amountCents:6000,currency:'usd',reason:'Opening gift',confirmed:true};
  await h.api(cards,issue,{as:'',status:401});
  await h.api(cards,issue,{as:member,status:403});
  const agent=await h.api('/api/stall/agent-token',{});
  await h.api(cards,issue,{as:'',headers:{authorization:'Bearer '+agent.token},status:403});
  await h.api(cards,issue,{headers:{origin:'https://outside.example.test'},status:403});
  await h.api(cards,{...issue,currency:'cad'},{status:400});
  await h.api(cards,{...issue,amountCents:125.25},{status:400});
  const issued=await h.api(cards,issue);
  assert.ok(/^GC-(?:[A-F0-9]{8}-){3}[A-F0-9]{8}$/.test(issued.code));
  assert.ok((await h.api(cards,issue)).code===issued.code,'retry recovers the same issued code');
  assert.equal((await h.api(cards,{...issue,amountCents:6100},{status:409})).error.code,'COMMAND_REUSED');
  const list=()=>h.api(cards);
  const balance=async()=>(await list()).cards.find(card=>card.id===issued.id).balanceCents;
  assert.equal((await list()).cards.length,1);
  await h.api(cards,undefined,{as:member,status:403});
  assert.equal(await balance(),6000);

  const purchase={customerEmail:'first@example.test',lines:[{sku:'MUG-BLUE',quantity:1}],expectedTotalCents:2450,giftCardCode:issued.code.toLowerCase().replaceAll('-','')};
  const quote=(order,options={})=>h.api(cards+'/quote',order,{as:'',...options});
  const buy=(order,options={})=>h.api(checkout,order,{as:'',...options});
  const input=(order,review)=>({...order,expectedGiftCardCents:review.giftCardCents,idempotencyKey:randomUUID()});
  const sessionFor=orderId=>[...edge.sessions.values()].find(session=>session.client_reference_id===orderId);
  const confirm=orderId=>h.api(checkout+'/confirm',{orderId},{as:''});
  await quote(purchase,{headers:{origin:'https://outside.example.test'},status:403});
  await quote({...purchase,giftCardCode:'GC-'+randomBytes(16).toString('hex')},{status:400});
  await buy({...purchase,idempotencyKey:randomUUID()},{status:400});
  const firstReview=await quote(purchase);
  assert.deepEqual(firstReview,{giftCardCents:2450,payableCents:0,lastFour:issued.lastFour});
  assert.equal(await balance(),6000,'review never holds funds');
  const firstInput=input(purchase,firstReview),first=await buy(firstInput),firstSession=sessionFor(first.orderId);
  assert.equal(firstSession.amount_total,0);
  assert.equal((await confirm(first.orderId)).status,'awaiting_payment');
  const callback=await deliverWebhook(h,webhookSecret,edge.pay(firstSession.id));
  assert.equal(callback.response.status,200);
  assert.equal(callback.value.status,'reserved');
  assert.equal((await confirm(first.orderId)).summary.giftCardCents,2450);
  assert.equal((await buy(firstInput)).orderId,first.orderId);
  assert.equal(await balance(),3550);

  const secondPurchase={...purchase,customerEmail:'second@example.test'};
  const second=await buy(input(secondPurchase,await quote(secondPurchase)));
  edge.pay(sessionFor(second.orderId).id);
  assert.equal((await confirm(second.orderId)).status,'paid');
  assert.equal(await balance(),1100);

  const attempts=await Promise.all([3,4].map(async n=>{
   const order={...purchase,customerEmail:`racer-${n}@example.test`},review=await quote(order);
   assert.equal(review.giftCardCents,1100);
   assert.equal(review.payableCents,1350);
   return input(order,review);
  }));
  const submissions=await Promise.all(attempts.map(async order=>{
   const response=await h.request(checkout,{method:'POST',body:order,as:''});
   return {status:response.status,body:await response.json(),order};
  }));
  assert.deepEqual(submissions.map(result=>result.status).sort(),[200,409]);
  const lost=submissions.find(result=>result.status===409);
  assert.ok(['GIFT_CARD_CHANGED','GIFT_CARD_EMPTY'].includes(lost.body.error.code));
  const won=submissions.find(result=>result.status===200);
  assert.equal(edge.sessions.size,3,'only one racing checkout reached Stripe');
  assert.equal(await balance(),0);
  assert.equal((await list()).ledger.filter(entry=>entry.kind==='hold').length,3);

  // A checkout can still be paid until Stripe expires it, even when it is old.
  const orderId=won.body.orderId,session=sessionFor(orderId);
  await h.db.prepare("UPDATE st_orders SET value_json=json_set(value_json,'$.createdAt',?) WHERE id=?")
   .bind(new Date(Date.now()-26*3600000).toISOString(),orderId).run();
  const worker=await h.mf.getWorker();
  const sweep=async()=>assert.equal((await worker.scheduled({scheduledTime:new Date(),cron:'* * * * *'})).outcome,'ok');
  await sweep();
  assert.equal(await balance(),0);
  edge.expire(session.id);
  await sweep();await sweep();
  assert.equal(await balance(),1100);
  assert.equal((await list()).ledger.filter(entry=>entry.kind==='release').length,1);
  assert.equal((await buy(won.order,{status:409})).error.code,'CHECKOUT_EXPIRED');

  const mixedInput=input(secondPurchase,await quote(secondPurchase));
  edge.loseNextCheckoutResponse();
  await buy(mixedInput,{status:503});
  assert.equal(await balance(),0,'an unknown Stripe result keeps the hold');
  const mixed=await buy(mixedInput),mixedSession=sessionFor(mixed.orderId);
  assert.equal(mixedSession.amount_total,1350);
  assert.equal(mixedSession.total_details.amount_shipping,450);
  assert.equal((await deliverWebhook(h,webhookSecret,edge.pay(mixedSession.id))).response.status,200);
  const receipt=(await confirm(mixed.orderId)).summary;
  assert.deepEqual([receipt.totalCents,receipt.giftCardCents,receipt.payableCents],[2450,1100,1350]);
  let order=(await h.api('/api/stall/state')).orders.find(o=>o.id===mixed.orderId);
  order=await h.command('shipment.prepare',{orderId:order.id,revision:order.revision,reference:'Gift fulfillment'});
  order=await h.command('shipment.approve',{orderId:order.id,revision:order.revision});
  order=await h.command('refund.prepare',{orderId:order.id,revision:order.revision,kind:'goodwill',amountCents:2450,reason:'Full gift order refund'});
  assert.equal(order.refunds.at(-1).giftCardCents,1100);
  const approval={orderId:order.id,revision:order.revision};
  edge.loseNextRefundResponse();
  await h.command('refund.approve',approval,{status:503});
  assert.equal(await balance(),0,'the gift card credit waits for a confirmed mixed refund');
  await h.command('order.reconcile',{orderId:order.id});
  await h.command('refund.approve',approval);
  assert.equal(edge.refunds.size,1);
  assert.equal([...edge.refunds.values()][0].amount,1350);
  assert.equal(await balance(),1100);

  const exported=await h.api('/api/stall/exports/records');
  assert.equal(exported.giftCards.cards[0].balanceCents,1100);
  assert.equal(exported.giftCards.ledger.filter(entry=>entry.kind==='refund').length,1);
  assert.ok(!JSON.stringify(exported).includes(issued.code));
  assert.ok(!JSON.stringify(await list()).includes(issued.code));
  const other=await installation({bindings,outboundService:edge.handle});
  try {
   await publish(other,'MUG-BLUE','Blue ceramic mug',2000);
   await other.command('shipping.configure',{shippingCents:450});
   assert.equal((await other.api(cards+'/quote',purchase,{as:'',status:400})).error.code,'GIFT_CARD_INVALID');
  } finally {await other.close()}
  const restored=await installation({bindings,outboundService:edge.handle});
  try {
   const data=await archive(h);
   assert.ok(!JSON.stringify(data).includes(issued.code));
   await restore(restored,data);
   assert.equal((await restored.api(cards)).cards[0].balanceCents,1100);
   assert.equal((await restored.api(cards+'/quote',purchase,{as:''})).giftCardCents,1100);
  } finally {await restored.close()}

  let giftOnly=(await h.api('/api/stall/state')).orders.find(o=>o.id===first.orderId);
  giftOnly=await h.command('shipment.prepare',{orderId:giftOnly.id,revision:giftOnly.revision,reference:'Gift-only fulfillment'});
  giftOnly=await h.command('shipment.approve',{orderId:giftOnly.id,revision:giftOnly.revision});
  giftOnly=await h.command('refund.prepare',{orderId:giftOnly.id,revision:giftOnly.revision,lines:[{sku:'MUG-BLUE',quantity:1}],reason:'Gift-only refund'});
  giftOnly=await h.command('refund.approve',{orderId:giftOnly.id,revision:giftOnly.revision});
  assert.equal(giftOnly.refunds.at(-1).status,'succeeded');
  assert.equal(giftOnly.refunds.at(-1).giftCardCents,2000);
  assert.equal(await balance(),3100);
  assert.equal(edge.refunds.size,1,'a gift-only refund does not call the card processor');
 } finally {await h.close()}
});
