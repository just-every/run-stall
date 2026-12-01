import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { archive,installation,restore } from './harness.mjs';
import { publish,stripeEdge } from './network.mjs';
import { volumeStock } from './volume-stock.mjs';

const bindings={PIER_ORIGIN:'https://stock.example.test',PIER_SESSION:'synthetic-order-draft-edge',PIER_CUSTOMER_ID:'shop'};
const payload={
 customerEmail:'invoice-customer@example.test',name:'Ana Ruiz',
 address:{line1:'12 Cedar Lane',city:'Austin',state:'TX',postal_code:'78702',country:'US'},
 lines:[{sku:'MUG-BLUE',quantity:1}],expectedTotalCents:3075,paymentInstructions:'Pay by check to Cedar Shop. Use reference INV-12.',
};
const draftRef=draft=>({draftId:draft.id,revision:draft.revision});
const invoiceOptions=link=>({as:'',headers:{'x-stall-invoice-token':new URL(link.url).hash.slice(1)}});
const draftState=async(h,opts)=>(await h.api('/api/stall/state',undefined,opts)).orderDrafts;
const orders=async h=>(await h.api('/api/stall/orders?channel=manual')).orders;

test('ORDER-005: a shareable invoice follows the catalog draft revision and staff record one sale and reservation',async()=>{
 const stock=volumeStock(['MUG-BLUE']),edge=stripeEdge({forward:stock.forward});
 const h=await installation({bindings,outboundService:edge.handle});
 try {
  await publish(h,'MUG-BLUE','Blue ceramic mug',2450);
  await h.command('shipping.configure',{shippingCents:625});
  const member=await h.signIn('draft-member@example.test'),finance=await h.signIn('draft-finance@example.test');
  const {operator}=await h.api('/auth/session',undefined,{as:finance});
  await h.command('staff.configure',{actorId:operator.id,staffRole:'finance'});
  const grant=await h.api('/api/stall/agent-token',{});
  const agent={as:'',headers:{authorization:'Bearer '+grant.token}};
  await h.command('order.draft.save',payload,{as:'',status:401});
  for(const opts of [{as:member},agent])await h.command('order.draft.save',payload,{...opts,status:403});
  assert.equal(await draftState(h,agent),undefined);
  await h.command('order.draft.save',{...payload,expectedTotalCents:3000},{as:finance,status:409});

  const draft=await h.command('order.draft.save',payload,{as:finance});
  await h.command('order.draft.reserve',draftRef(draft),{as:finance,status:409});
  assert.equal((await draftState(h,{as:finance}))[0].invoiceState,'unshared');
  assert.equal(draft.totalCents,3075);
  const first=await h.command('order.draft.invoice',draftRef(draft),{as:finance});
  assert.ok(Math.abs(Date.parse(first.expiresAt)-Date.now()-7*86400000)<5000);
  const url=new URL(first.url);
  assert.equal(url.origin,h.origin);assert.equal(url.pathname,'/invoice');assert.equal(url.search,'');
  assert.equal((await draftState(h))[0].invoiceState,'shared');
  assert.deepEqual(await h.command('order.draft.invoice',draftRef(draft)),first);
  const response=await h.request('/api/stall/invoice',invoiceOptions(first));
  assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');
  assert.equal(response.headers.get('referrer-policy'),'no-referrer');
  assert.deepEqual(await response.json(),{lines:[{sku:'MUG-BLUE',name:'Blue ceramic mug',quantity:1,unitCents:2450}],shippingCents:625,totalCents:3075,paymentInstructions:payload.paymentInstructions,expiresAt:first.expiresAt});
  const foreign=invoiceOptions(first);
  await h.api('/api/stall/invoice',undefined,{...foreign,headers:{...foreign.headers,origin:'https://other-shop.example.test'},status:403});
  assert.equal((await draftState(h))[0].invoiceState,'opened');
  const forged={as:'',headers:{'x-stall-invoice-token':url.hash.slice(1,-1)+(url.hash.endsWith('0')?'1':'0')}};
  await h.api('/api/stall/invoice',undefined,{...forged,status:404});

  const edited=await h.command('order.draft.save',{...payload,...draftRef(draft),lines:[{sku:'MUG-BLUE',quantity:2}],expectedTotalCents:5525});
  assert.equal(edited.id,draft.id);assert.notEqual(edited.revision,draft.revision);
  assert.equal(edited.invoiceState,'unshared');
  const stale=await h.api('/api/stall/invoice',undefined,{...invoiceOptions(first),status:409});
  assert.equal(stale.error.code,'INVOICE_UPDATED');
  await h.command('order.draft.invoice',draftRef(draft),{status:409});
  await h.command('order.draft.record',{...draftRef(draft),method:'check',receivedOn:'2026-10-20',amountCents:3075},{status:409});
  const current=await h.command('order.draft.invoice',draftRef(edited));
  assert.equal((await h.api('/api/stall/invoice',undefined,invoiceOptions(current))).totalCents,5525);
  assert.equal((await h.api('/api/stall/invoice',undefined,{...invoiceOptions(first),status:409})).error.code,'INVOICE_UPDATED');
  assert.equal((await orders(h)).length,0);assert.equal(stock.orders.size,0);

  // Catalogue changes after sharing do not change the amount already invoiced.
  const product=(await h.api('/api/stall/state')).products.find(product=>product.id==='MUG-BLUE');
  const changed=await h.command('product.prepare',{...product.value,sku:product.id,revision:product.revision,unitCents:4000});
  await h.command('product.approve',{sku:product.id,revision:changed.revision});
  const receipt={...draftRef(edited),method:'check',receivedOn:'2026-10-20',amountCents:5525,reference:'SYNTHETIC-RECEIPT'};
  await h.command('order.draft.record',receipt,{as:member,status:403});
  await h.command('order.draft.record',receipt,{...agent,status:403});
  await h.command('order.draft.record',{...receipt,amountCents:5524},{status:400});
  edge.loseNextPierResponse('order.create');
  await h.command('order.draft.record',receipt,{as:finance,status:503});
  assert.equal((await orders(h)).length,1);assert.equal(stock.orders.size,1);
  assert.equal((await h.api('/api/stall/invoice',undefined,{...invoiceOptions(current),status:409})).error.code,'INVOICE_PAID');

  await h.command('order.draft.reserve',draftRef(edited),{as:member,status:403});
  await h.command('order.draft.reserve',draftRef(edited),{...agent,status:403});
  const [paid,...replays]=await Promise.all([
   h.command('order.draft.reserve',draftRef(edited),{as:finance}),
   h.command('order.draft.record',receipt),
   h.command('order.draft.record',receipt,{as:finance}),
  ]);
  for(const replayed of replays){
   assert.equal(replayed.id,paid.id);assert.equal(replayed.reservation.id,paid.reservation.id);
  }
  assert.equal(paid.draftId,draft.id);assert.equal(paid.lines[0].unitCents,2450);assert.equal(paid.totalCents,5525);
  assert.equal(paid.status,'reserved');assert.equal(paid.payment.source,'staff');
  await h.command('order.draft.record',{...receipt,reference:'DIFFERENT-RECEIPT'},{status:409});
  await h.command('order.draft.invoice',draftRef(edited),{status:409});
  await h.command('order.draft.save',{...payload,...draftRef(edited),expectedTotalCents:4625},{status:409});
  const [closed]=await draftState(h);
  assert.equal(closed.invoiceState,'paid');assert.equal(closed.orderId,paid.id);
  assert.deepEqual((await orders(h)).map(order=>order.id),[paid.id]);
  assert.equal(stock.orders.size,1);assert.equal([...stock.orders.values()][0].lines[0].reserved,'2');
  assert.equal(stock.payments.size,0);assert.equal(edge.calls.length,0);
  const history=await h.api('/api/stall/orders/history?orderId='+paid.id);
  assert.equal(history.references.draft,draft.id);
  assert.equal(history.events.filter(event=>event.action==='payment.staff-recorded').length,1);
  const exported=await h.api('/api/stall/exports/records');
  assert.deepEqual(exported.orderDrafts,[closed]);
  assert.equal(exported.orders[0].draftId,closed.id);
  const destination=await installation({bindings,outboundService:stock.forward});
  try {
   await restore(destination,await archive(h));
   assert.deepEqual(await draftState(destination),[{...closed,invoiceExpiresAt:null}]);
   assert.equal((await orders(destination))[0].draftId,closed.id);
   await destination.api('/api/stall/invoice',undefined,{...invoiceOptions(current),status:404});
  }finally{await destination.close()}
 }finally{await h.close()}
});

test('ORDER-005: invoice links expire and are unavailable after restore or customer erasure',async()=>{
 const stock=volumeStock(['MUG-BLUE']),h=await installation({bindings,outboundService:stock.forward});
 let destination;
 try {
  await publish(h,'MUG-BLUE','Blue ceramic mug',2450);
  await h.command('shipping.configure',{shippingCents:625});
  const draft=await h.command('order.draft.save',payload);
  const first=await h.command('order.draft.invoice',{...draftRef(draft),expiresInSeconds:1});
  await wait(Math.max(0,Date.parse(first.expiresAt)-Date.now()+10));
  assert.equal((await h.api('/api/stall/invoice',undefined,{...invoiceOptions(first),status:410})).error.code,'INVOICE_EXPIRED');
  assert.equal((await draftState(h))[0].invoiceState,'expired');
  const renewed=await h.command('order.draft.invoice',draftRef(draft));
  assert.notEqual(renewed.url,first.url);
  assert.equal((await h.api('/api/stall/invoice',undefined,invoiceOptions(renewed))).totalCents,3075);
  const [opened]=await draftState(h);
  assert.deepEqual((await h.api('/api/stall/exports/records')).orderDrafts,[opened]);

  destination=await installation({bindings,outboundService:stock.forward});
  await restore(destination,await archive(h));
  assert.deepEqual(await draftState(destination),[{...opened,invoiceState:'unshared',invoiceExpiresAt:null}]);
  await destination.api('/api/stall/invoice',undefined,{...invoiceOptions(renewed),status:404});

  await h.command('customer.erase',{email:payload.customerEmail,confirm:'ERASE'});
  assert.deepEqual(await draftState(h),[]);
  assert.deepEqual((await h.api('/api/stall/exports/records')).orderDrafts,[]);
  await h.api('/api/stall/invoice',undefined,{...invoiceOptions(renewed),status:404});
 }finally{await destination?.close();await h.close()}
});
