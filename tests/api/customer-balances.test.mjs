import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { installation,archive,restore } from './harness.mjs';
import { publish } from './network.mjs';
import { volumeStock } from './volume-stock.mjs';
import { taxEdge } from './tax-edge.mjs';
import { readCsv } from './csv-reader.mjs';

test('PROMO-002: two $12 credit checkouts against $20 pay once and refund once',async()=>{
 const stock=volumeStock(['MUG-BLUE']);
 const h=await installation({bindings:{PIER_ORIGIN:'https://stock.example.test',PIER_SESSION:'test-stock-network-edge',PIER_CUSTOMER_ID:'shop'},outboundService:stock.forward});
 try {
  await publish(h,'MUG-BLUE','Blue ceramic mug',1200);
  await h.command('shipping.configure',{shippingCents:250});
  const code='SYNTHETIC-STALL-CREDIT-SHIP';
  const promotion=await h.api('/api/stall/promotions',{code,startsAt:new Date(Date.now()-3600000).toISOString(),endsAt:new Date(Date.now()+3600000).toISOString(),minimumBasketCents:0,maxUsesPerCustomer:3,maxTotalUses:3,maxShippingDiscountCents:750});
  const email='synthetic-stall-1511@example.test',buyer=await h.signIn(email),foreign=await h.signIn('synthetic-stall-1512@example.test');
  const base='/api/stall/cart',own='/api/stall/account/balances',receipt='/api/stall/checkout/confirm';
  const mine=()=>h.api(own,undefined,{as:buyer});
  await h.api('/api/stall/customer-balances',{commandId:randomUUID(),type:'issue',email,kind:'credit',amountCents:2000,currency:'usd',revision:(await mine()).revision,reason:'Goodwill for delayed delivery',confirmed:true});
  assert.deepEqual(await h.api(base+'/store-credit',undefined,{as:buyer}),{creditCents:2000});
  assert.deepEqual(await h.api(base+'/store-credit',undefined,{as:''}),{creditCents:0});
  assert.deepEqual(await h.api(base+'/store-credit',undefined,{as:foreign}),{creditCents:0});
  const input={lines:[{sku:'MUG-BLUE',quantity:1}],paymentMethod:'store_credit',promotionCode:code,shopper:{address:{name:'Trade Buyer',line1:'10 Main Street',city:'Portland',state:'OR',postal_code:'97201',country:'US'}}};
  await h.api(base,{...input,customerEmail:email},{as:'',status:403});
  await h.api(base,{...input,customerEmail:email},{as:foreign,status:403});
  await h.api('/api/stall/checkout',{...input,customerEmail:email,idempotencyKey:randomUUID()},{as:buyer,status:400});
  const carts=await Promise.all([h.api(base,input,{as:buyer}),h.api(base,input,{as:buyer})]);
  const reviewed=await Promise.all(carts.map(({cart})=>h.api(base+'/review',{cartId:cart.id,revision:cart.revision},{as:buyer})));
  const purchases=reviewed.map(({review,reviewToken,id,revision})=>{
   assert.equal(review.totalCents,1200);
   assert.equal(review.discountCents,250);
   assert.equal(review.payableCents,0);
   assert.deepEqual(review.storeCredit,{appliedCents:1200,remainingCents:800});
   return {cartId:id,revision,reviewToken};
  });
  await h.api(base+'/checkout',purchases[0],{as:foreign,status:404});
  const race=await Promise.all(purchases.map(async purchase=>{
   const result=await h.request(base+'/checkout',{as:buyer,method:'POST',body:purchase});
   return {status:result.status,body:await result.json(),purchase};
  }));
  assert.deepEqual(race.map(result=>result.status).sort(),[200,409],JSON.stringify(race));
  const winner=race.find(result=>result.status===200),loser=race.find(result=>result.status===409);
  assert.match(loser.body.error.code,/^CREDIT_(INSUFFICIENT|CHANGED)$/);
  const {orderId}=winner.body;
  assert.equal((await h.api(base+'/checkout',winner.purchase,{as:buyer})).orderId,orderId);
  assert.equal((await h.api(base+'?cartId='+loser.purchase.cartId,undefined,{as:buyer})).cart.locked,false);
  assert.equal((await mine()).creditCents,800);
  assert.equal((await h.api(receipt,{orderId},{as:buyer})).status,'paid');
  assert.deepEqual((await h.api(receipt,{orderId},{as:buyer})).summary.storeCredit,{appliedCents:1200,remainingCents:800});
  await h.api(receipt,{orderId},{as:'',status:401});
  await h.api(receipt,{orderId},{as:foreign,status:404});
  const {orders}=await h.api('/api/stall/state');
  assert.equal(orders.length,1);
  assert.equal(orders[0].payment.source,'store_credit');
  assert.equal(orders[0].status,'reserved');
  const history=await h.api('/api/stall/orders/history?orderId='+orderId);
  assert.equal(history.references.payment,undefined);
  assert.ok(history.events.some(event=>event.action==='payment.store-credit-confirmed'));
  const fulfiller=await h.signIn('synthetic-stall-1513@example.test');
  const {operator}=await h.api('/auth/session',undefined,{as:fulfiller});
  await h.command('staff.configure',{actorId:operator.id,staffRole:'fulfillment',refundLimitCents:0});
  await h.api('/api/stall/customer-balances?email='+email,undefined,{as:fulfiller,status:403});
  const staffView=(await h.api('/api/stall/state',undefined,{as:fulfiller})).orders[0];
  assert.deepEqual(staffView.payment,{source:'store_credit',paidAt:orders[0].payment.paidAt});
  const agent=await h.api('/api/stall/agent-token',{});
  const agentView=(await h.api('/api/stall/state',undefined,{as:'',headers:{authorization:'Bearer '+agent.token}})).orders[0];
  assert.deepEqual(agentView.payment,staffView.payment);
  assert.equal(stock.orders.size,1);
  assert.equal(stock.payments.size,0);
  const promo=(await h.api('/api/stall/promotions')).promotions.find(p=>p.id===promotion.id);
  assert.equal(promo.usedUses,1);
  assert.equal(promo.reservedUses,0);
  let order=await h.command('shipment.prepare',{orderId,revision:orders[0].revision,reference:'Store credit order'},{as:fulfiller});
  assert.deepEqual(order.payment,staffView.payment);
  order=await h.command('shipment.approve',{orderId,revision:order.revision});
  order=await h.command('refund.prepare',{orderId,revision:order.revision,lines:[{sku:'MUG-BLUE',quantity:1}],reason:'Refund the purchase to the original credit'});
  const approval={orderId,revision:order.revision,refundId:order.refunds.at(-1).id};
  await h.command('refund.approve',approval,{as:buyer,status:403});
  for(let attempt=0;attempt<2;attempt++) {
   const refunded=await h.command('refund.approve',approval);
   assert.equal(refunded.refunds.at(-1).status,'succeeded');
   assert.equal(refunded.refunds.at(-1).source,'store_credit');
   assert.equal(refunded.refunds.at(-1).label,'Refunded to store credit');
   const balance=await mine();
   assert.equal(balance.creditCents,2000);
   assert.deepEqual(Object.fromEntries(balance.ledger.map(entry=>[entry.action,entry.amountCents])),{issue:2000,redeem:-1200,refund:1200});
   assert.equal(balance.ledger.length,3);
  }
  assert.deepEqual((await h.api(receipt,{orderId},{as:buyer})).summary.storeCredit,{appliedCents:1200,remainingCents:800});
  const records=await h.api('/api/stall/exports/records');
  const [exported]=records.orders;
  assert.deepEqual(exported.payment,{source:'store_credit',paidAt:orders[0].payment.paidAt,remainingCreditCents:800});
  assert.equal(exported.refunds[0].source,'store_credit');
  assert.equal(exported.refunds[0].label,'Refunded to store credit');
  const ledger=records.customerBalances.ledger;
  const debit=ledger.find(entry=>entry.action==='redeem'),refund=ledger.find(entry=>entry.action==='refund');
  assert.equal(debit.command_id,'checkout:'+orderId);
  assert.equal(refund.command_id,'refund:'+approval.refundId);
  assert.equal(debit.account_id,refund.account_id);
  const [paymentRow]=readCsv(await (await h.request('/api/stall/exports/payments')).text());
  assert.deepEqual([paymentRow.orderId,paymentRow.source,paymentRow.amountCents,paymentRow.remainingCreditCents,paymentRow.intentId],[orderId,'store_credit','1200','800','']);
  const person=readCsv(await (await h.request('/api/stall/exports/customer-book')).text()).find(row=>row.goodwillCreditCents!=='0');
  assert.deepEqual([person.goodwillCreditCents,person.giftBalanceCents],['2000','0'],'credit a shop still owes leaves with the customer');
  const [refundRow]=readCsv(await (await h.request('/api/stall/exports/refunds')).text());
  assert.deepEqual([refundRow.id,refundRow.source,refundRow.amountCents,refundRow.label],[approval.refundId,'store_credit','1200','Refunded to store credit']);
  const destination=await installation();
  try {
   assert.deepEqual(await destination.api(base+'/store-credit',undefined,{as:buyer}),{creditCents:0});
   await restore(destination,await archive(h));
   const restored=await destination.api('/api/stall/exports/records');
   assert.deepEqual(restored.customerBalances,records.customerBalances);
   assert.deepEqual(restored.orders[0].payment,exported.payment);
   assert.deepEqual(restored.orders[0].refunds,exported.refunds);
   await destination.api(receipt,{orderId},{as:buyer,status:401});
   const restoredBuyer=await destination.signIn(email);
   assert.equal((await destination.api(own,undefined,{as:restoredBuyer})).creditCents,2000);
   assert.deepEqual((await destination.api(receipt,{orderId},{as:restoredBuyer})).summary.storeCredit,{appliedCents:1200,remainingCents:800});
   await destination.api(base+'/checkout',winner.purchase,{as:restoredBuyer,status:409});
  }finally{await destination.close()}
  // The losing cart can be reviewed again after the balance has been restored.
  assert.equal((await h.api(base+'/review',loser.purchase,{as:buyer})).review.totalCents,1200);
 }finally{await h.close()}
});

test('store credit covers reviewed sales tax and refunds through the original tax transaction',async()=>{
 const stock=volumeStock(['MUG-BLUE']),tax=taxEdge();
 const h=await installation({bindings:{PIER_ORIGIN:'https://stock.example.test',PIER_SESSION:'test-stock-network-edge',PIER_CUSTOMER_ID:'shop',STRIPE_SECRET_KEY:'synthetic-stall-806'},outboundService:request=>new URL(request.url).hostname==='api.stripe.com'?tax.handle(request):stock.forward(request)});
 try {
  await publish(h,'MUG-BLUE','Blue ceramic mug',1200);
  const email='synthetic-stall-1521@example.test',as=await h.signIn(email),base='/api/stall/cart';
  await h.api('/api/stall/customer-balances',{commandId:randomUUID(),type:'issue',email,kind:'credit',amountCents:2000,currency:'usd',revision:'initial',reason:'Reviewed service credit',confirmed:true});
  const address={name:'Trade Buyer',line1:'10 Main Street',city:'Austin',state:'TX',postal_code:'78702',country:'US'};
  const configuration=await h.api('/api/stall/tax/configuration');
  await h.api('/api/stall/tax/configuration',{revision:configuration.revision,value:{shipFrom:{...address,line1:'1 Maker Lane'},categories:[{sku:'MUG-BLUE',taxCode:'txcd_99999999'}],thresholds:[]}});
  const mode=await h.api('/api/stall/tax/commerce?review=1');
  await h.api('/api/stall/tax/commerce',{revision:mode.revision,enabled:true,consent:mode.consent});
  const {shopperConsent}=await h.api('/api/stall/tax/mode');
  const lines=[{sku:'MUG-BLUE',quantity:1}],{services:[service]}=await h.api('/api/stall/shipping/quote',{lines,postalCode:address.postal_code},{as});
  const shipping={service:service.code,quote:service.quote,postalCode:address.postal_code};
  const quoted=await h.api('/api/stall/tax/quote',{id:randomUUID(),destination:address,customerEmail:email,lines,shipping,consent:shopperConsent},{as});
  assert.ok(quoted.taxCents>0);
  const {cart}=await h.api(base,{lines,paymentMethod:'store_credit',shopper:{address},shipping,taxQuoteId:quoted.quoteId,taxTotalCents:quoted.totalCents},{as});
  const reviewed=await h.api(base+'/review',{cartId:cart.id,revision:cart.revision},{as});
  const {orderId}=await h.api(base+'/checkout',{cartId:cart.id,revision:cart.revision,reviewToken:reviewed.reviewToken},{as});
  let order=(await h.api('/api/stall/state')).orders.find(order=>order.id===orderId);
  assert.equal(order.status,'reserved');
  assert.equal(order.tax.taxCents,quoted.taxCents);
  assert.ok(tax.transactions.has(order.tax.transactionId));
  assert.equal(order.payment.remainingCreditCents,2000-quoted.totalCents);
  order=await h.command('shipment.prepare',{orderId,revision:order.revision,reference:'Taxed store credit order'});
  order=await h.command('shipment.approve',{orderId,revision:order.revision});
  order=await h.command('refund.prepare',{orderId,revision:order.revision,lines,reason:'Return the taxed item price and sales tax'});
  const approval={orderId,revision:order.revision,refundId:order.refunds.at(-1).id};
  order=await h.command('refund.approve',approval);
  assert.equal(order.refunds.at(-1).amountCents,1200+quoted.taxCents-(order.tax.shippingTaxCents??0));
  assert.ok(tax.transactions.has(order.refunds.at(-1).taxReversalId));
  await h.command('refund.approve',approval);
  const balance=await h.api('/api/stall/account/balances',undefined,{as});
  assert.equal(balance.creditCents,2000-order.shippingCents-order.tax.shippingTaxCents);
  assert.equal(balance.ledger.filter(entry=>entry.action==='refund').length,1);
  assert.equal(tax.transactions.size,2);
 }finally{await h.close()}
});

test('reviewed native balance commands are exact, replay-safe and visible only to the independently proven mailbox',async()=>{
 const h=await installation(),base='/api/stall/customer-balances',own='/api/stall/account/balances';
 try {
  const email='synthetic-stall-1501@example.test',foreign='synthetic-stall-1502@example.test';
  const read=()=>h.api(base+'?email='+encodeURIComponent(email));
  const issue={commandId:randomUUID(),type:'issue',email:'  SYNTHETIC-STALL-1501@EXAMPLE.TEST  ',kind:'gift',amountCents:5007,currency:'usd',revision:(await read()).revision,reason:'synthetic-stall-1503',confirmed:true};
  await h.api(own,undefined,{as:'',status:401});
  await h.api(base,issue,{as:'',status:401});
  await h.api(base,issue,{headers:{origin:'https://synthetic-stall-1504.test'},status:403});
  const malformed=await h.mf.dispatchFetch(h.origin+base,{method:'POST',headers:{origin:h.origin,cookie:h.cookie,'content-type':'application/json'},body:'{'});
  assert.equal(malformed.status,400);
  for(const body of [[],null,{...issue,confirmed:false},{...issue,amountCents:5.5},{...issue,amountCents:-5},{...issue,currency:'cad'},{...issue,importedBalanceCents:999}])await h.api(base,body,{status:400});
  assert.equal((await read()).giftCents,0);
  const messages=h.messages.length;
  const results=await Promise.all([h.api(base,issue),h.api(base,issue)]);
  let current=await read();
  assert.equal(current.giftCents,5007);assert.equal(current.creditCents,0);assert.equal(current.ledger.length,1);
  assert.equal(results[0].receipt.entryId,results[1].receipt.entryId);
  assert.equal((await h.api(base,issue)).receipt.replayed,true);
  await h.api(base,{...issue,amountCents:5008},{status:409});
  await h.api(base,{...issue,commandId:randomUUID()},{status:409});
  const originalRevision=current.revision;
  current=await h.api(base,{...issue,email,commandId:randomUUID(),kind:'credit',revision:current.revision,amountCents:309});
  const adjustment={...issue,email,commandId:randomUUID(),type:'adjust',amountCents:-107,revision:originalRevision,reason:'synthetic-stall-1505'};
  await h.api(base,adjustment,{status:409});
  await h.api(base,{...adjustment,revision:current.revision,amountCents:107},{status:400});
  await h.api(base,{...adjustment,revision:current.revision,amountCents:-5008},{status:400});
  const approved={...adjustment,revision:current.revision};
  current=await h.api(base,approved);
  assert.equal(current.giftCents,4900);assert.equal(current.creditCents,309);
  assert.equal(current.ledger.length,3);assert.equal(current.ledger.find(entry=>entry.commandId===approved.commandId).amountCents,-107);
  assert.equal((await h.api(base,approved)).receipt.replayed,true);
  assert.equal((await read()).giftCents,4900);
  assert.equal(h.messages.length,messages,'balance changes never send outbound email');

  const other=await h.signIn(foreign);
  assert.equal((await h.api(own,undefined,{as:other})).giftCents,0);
  await h.api(base,issue,{as:other,status:403});
  await h.api(base+'?email='+email,undefined,{as:other,status:403});
  await h.api(own+'?email='+email,undefined,{as:other,status:400});
  await h.api(own,issue,{as:other,status:405});
  const grant=await h.api('/api/stall/agent-token',{}),headers={authorization:'Bearer '+grant.token};
  await h.api(base,{...issue,commandId:randomUUID(),revision:current.revision},{as:'',headers,status:403});
  await h.api(base+'?email='+email,undefined,{as:'',headers,status:403});
  await h.api(own,undefined,{as:'',headers,status:401});

  const unproven=await h.signIn('synthetic-stall-1506@example.test');
  await h.api('/auth/email',{email},{as:unproven});
  await h.api(own,undefined,{as:unproven,status:403});
  await h.api('/auth/magic-link',{email,returnTo:'/order'},{as:'',status:202});
  const message=h.messages.findLast(value=>JSON.stringify(value.to).includes(email));
  const link=new URL(message.text.match(/https?:\/\/[^\s<>]+\/auth\/confirm\?token=[^\s<>]+/)[0]);
  const confirmed=await h.request('/auth/confirm',{method:'POST',as:'',body:{token:link.searchParams.get('token')}});
  assert.equal(confirmed.status,303);
  const proven=confirmed.headers.getSetCookie().map(value=>value.split(';')[0]).join('; ');
  const mine=await h.api(own,undefined,{as:proven});
  assert.equal(mine.email,email);assert.equal(mine.giftCents,4900);assert.equal(mine.creditCents,309);
  assert.equal(mine.ledger.length,3);assert.ok(mine.ledger.some(entry=>entry.reason===approved.reason));
  assert.ok(mine.ledger.every(entry=>!('actor_id' in entry)&&!('request_hash' in entry)));
  await h.api(own,undefined,{as:unproven,status:403});
  await h.api(own,undefined,{as:proven,headers:{origin:'https://synthetic-stall-1507.test'},status:403});
  assert.deepEqual((await h.api(own,undefined,{as:other})).ledger,[]);

  // A metadata merge never transfers mailbox custody or balance value.
  const rows=[{email,name:'synthetic-stall-1508'},{email:foreign,name:'synthetic-stall-1508'}];
  const preview=await h.api('/api/stall/customers/import/preview',{rows});
  let directory=await h.api('/api/stall/customers/import/apply',{rows,fingerprint:preview.fingerprint});
  const source=directory.customers.find(customer=>customer.emails.includes(email)),target=directory.customers.find(customer=>customer.emails.includes(foreign));
  directory=await h.api('/api/stall/customers',{type:'merge',id:source.id,revision:source.revision,targetId:target.id,targetRevision:target.revision});
  assert.ok(directory.customers.some(customer=>customer.emails.includes(email)&&customer.emails.includes(foreign)));
  assert.equal((await h.api(own,undefined,{as:proven})).giftCents,4900);
  assert.deepEqual((await h.api(own,undefined,{as:other})).ledger,[]);
  const exported=await h.api('/api/stall/exports/records');
  assert.equal(exported.customerBalances.ledger.length,3);
  const transferred=await installation();
  try {
   await restore(transferred,await archive(h));
   await transferred.api(own,undefined,{as:proven,status:401});
   const destinationOwner=await transferred.signIn(email);
   const preserved=await transferred.api(own,undefined,{as:destinationOwner});
   assert.equal(preserved.giftCents,4900);assert.equal(preserved.creditCents,309);
   assert.deepEqual((await transferred.api(own,undefined,{as:await transferred.signIn(foreign)})).ledger,[]);
  }finally{await transferred.close()}
  await h.command('customer.erase',{email,confirm:'ERASE'});
  assert.equal((await h.api(own,undefined,{as:proven})).giftCents,0);
  await h.api(base,issue,{status:409});
  const erased=await h.api('/api/stall/exports/records');
  assert.equal(erased.customerBalances.ledger.length,3);
  assert.deepEqual(erased.customerBalances.details,[]);
  assert.ok(erased.customerBalances.accounts.every(account=>account.email!==email));
 } finally {await h.close()}
});
