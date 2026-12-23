import test from 'node:test';
import assert from 'node:assert/strict';
import { archive, installation, restore } from './harness.mjs';
import { deliverWebhook, sendFile, stripeEdge } from './network.mjs';
import { volumeStock } from './volume-stock.mjs';
import { taxEdge } from './tax-edge.mjs';

const signing=crypto.randomUUID();
const stripeBindings={STRIPE_SECRET_KEY:crypto.randomUUID(),STRIPE_WEBHOOK_SECRET:signing};
const fileBytes=Buffer.from('Private design file\u0000\u0001');
const buyer='download-buyer@example.test';
const digital='PATTERN-PDF', physical='PATTERN-KIT';
const downloadPath=id=>'/api/stall/downloads/'+id;
const cookieFrom=(response,name)=>response.headers.getSetCookie().find(value=>value.startsWith(name+'='))?.split(';')[0];

async function upload(h,bytes=fileBytes) {
 const response=await sendFile(h,'/api/stall/digital-files?name=private-pattern.zip',bytes,'application/zip');
 assert.equal(response.status,200);
 return response.json();
}
function product(file,withKit) {
 return {sku:'PATTERN',name:'Pattern',description:'A studio pattern',unitCents:1250,active:true,details:{
  options:[{name:'Format',values:withKit?['Download','Kit']:['Download']}],
  variants:[{sku:digital,options:{Format:'Download'},digitalFile:file},...(withKit?[{sku:physical,options:{Format:'Kit'},unitCents:2450}]:[])]
 }};
}
async function publish(h,input) {
 const draft=await h.command('product.prepare',input);
 return h.command('product.approve',{sku:input.sku,revision:draft.revision});
}
async function checkout(h,edge,lines,total) {
 const response=await h.request('/api/stall/checkout',{method:'POST',as:'',body:{customerEmail:buyer,lines,idempotencyKey:crypto.randomUUID(),expectedTotalCents:total}});
 const result=await response.json();
 assert.equal(response.status,200,JSON.stringify(result));
 const cookie=cookieFrom(response,'stall_download_'+result.orderId);
 assert.ok(cookie,'the checkout browser gets an order-scoped receipt');
 const session=[...edge.sessions.values()].find(s=>s.client_reference_id===result.orderId);
 assert.ok(session);
 return {id:result.orderId,cookie,session};
}
async function pay(h,edge,order) {
 const event=await deliverWebhook(h,signing,edge.pay(order.session.id));
 assert.equal(event.response.status,200,JSON.stringify(event.value));
 return event;
}
async function links(h,order,opts={as:order.cookie}) {
 return (await h.api(downloadPath(order.id),undefined,opts)).downloads;
}
const findOrder=async(h,id)=>(await h.api('/api/stall/state')).orders.find(order=>order.id===id);

test('EXTEND-001: verified mixed checkout ships only the kit and protects, limits and revokes the file',async()=>{
 const stock=volumeStock([physical]),edge=stripeEdge({forward:stock.forward});
 let pierUnavailable=false;
 const h=await installation({bindings:{...stripeBindings,PIER_ORIGIN:'https://stock.example.test',PIER_SESSION:crypto.randomUUID(),PIER_CUSTOMER_ID:'shop'},outboundService:request=>
  pierUnavailable&&new URL(request.url).hostname==='stock.example.test'?Response.json({}, {status:503}):edge.handle(request)});
 try {
  const ownerFile=await upload(h);
  assert.equal((await sendFile(h,'/api/stall/digital-files?name=foreign.zip',fileBytes,'application/zip',{as:''})).status,401);
  assert.equal((await sendFile(h,'/api/stall/digital-files?name=foreign.zip',fileBytes,'application/zip',{origin:'https://other.example.test'})).status,403);
  await h.command('product.prepare',product({...ownerFile,id:crypto.randomUUID()},true),{status:409});
  const listing=await publish(h,product(ownerFile,true));
  const catalog=await h.api('/api/stall/catalogue',undefined,{as:''});
  const item=catalog.items.find(item=>item.sku===digital);
  assert.equal(item.digital,true);
  assert.equal(item.available,undefined);
  assert.equal(item.quantityLimit,1000);
  assert.ok(!JSON.stringify(catalog).includes(ownerFile.id));
  assert.ok(!(await h.request('/api/stall/digital-files/'+ownerFile.id,{as:''})).ok);
  assert.equal((await h.request('/api/stall/media/'+ownerFile.id,{as:''})).status,404);

  const general=(await h.api('/api/stall/state')).shipping.profiles.find(profile=>profile.id==='general');
  await h.command('shipping.profile.save',{id:'general',revision:general.revision,value:{name:'Parcel',services:[{code:'ground',name:'Ground',rate:{type:'flat',cents:300},surchargeCents:200}]}});
  const basket=[{sku:digital,quantity:2},{sku:physical,quantity:1}];
  pierUnavailable=true;
  await h.api('/api/stall/catalogue',undefined,{as:'',status:503});
  const digitalQuote=await h.api('/api/stall/shipping/quote',{lines:basket.slice(0,1)},{as:''});
  assert.equal(digitalQuote.services[0].kind,'digital');
  pierUnavailable=false;
  const quote=await h.api('/api/stall/shipping/quote',{lines:basket},{as:''});
  assert.deepEqual(quote.services.map(({name,cents})=>[name,cents]),[['Ground',500]]);
  const order=await checkout(h,edge,basket,5450),path=downloadPath(order.id);
  const unpaid=await h.api('/api/stall/checkout/confirm',{orderId:order.id},{as:order.cookie});
  assert.equal(unpaid.status,'awaiting_payment');
  assert.equal((await h.request(path,{as:order.cookie})).status,404);
  assert.equal((await h.request(path+'/1',{as:order.cookie})).status,404);
  assert.equal(stock.orders.size,0);

  const replacement=await upload(h,Buffer.from('Replacement version'));
  await publish(h,{...product(replacement,true),revision:listing.revision});
  const event=await pay(h,edge,order);
  assert.equal(event.value.status,'reserved');
  assert.equal((await deliverWebhook(h,signing,order.session,{id:event.id})).value.replayed,true);
  const confirmed=await h.api('/api/stall/checkout/confirm',{orderId:order.id},{as:order.cookie});
  assert.equal(confirmed.status,'paid');
  assert.ok(confirmed.summary.lines.some(line=>line.digital));
  assert.deepEqual([...stock.orders.values()][0].lines.map(({itemId,quantity})=>[itemId,quantity]),[['item-0','1']]);
  assert.deepEqual([...stock.payments.values()].map(payment=>payment.amount),['24.50']);

  const [link]=await links(h,order);
  assert.equal(link.fileName,ownerFile.name);
  assert.equal(link.remaining,3);
  assert.equal(link.state,'available');
  assert.ok(Date.parse(link.expiresAt)>Date.now());
  const own=await h.signIn(buyer),foreign=await h.signIn('foreign-buyer@example.test');
  assert.equal((await h.request(link.url,{as:''})).status,404);
  assert.equal((await h.request(link.url,{as:foreign})).status,404);
  assert.equal((await h.request(link.url,{as:order.cookie,headers:{origin:'https://foreign.example.test'}})).status,404);
  assert.equal((await links(h,order,{as:own}))[0].url,link.url);
  const guest=await h.api('/api/stall/account/guest-order-link',{orderId:order.id},{as:own});
  const guestAccess={as:'',headers:{'X-Stall-Order-Token':guest.token}};
  const downloaded=await h.request(link.url,guestAccess);
  assert.equal(downloaded.status,200);
  assert.match(downloaded.headers.get('content-disposition'),/^attachment; filename="private-pattern.zip"$/);
  assert.equal(downloaded.headers.get('cache-control'),'private, no-store');
  assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()),fileBytes);

  const results=await Promise.all([order.cookie,own,order.cookie].map(as=>h.request(link.url,{as})));
  assert.deepEqual(results.map(response=>response.status).sort(),[200,200,410]);
  await Promise.all(results.map(response=>response.arrayBuffer()));
  const [spent]=await links(h,order);
  assert.deepEqual([spent.state,spent.remaining,spent.url],['exhausted',0,undefined]);
  assert.equal((await h.request(link.url,{as:order.cookie})).status,410);
  await h.api('/api/stall/account/guest-order-link',{orderId:order.id},{as:own,method:'DELETE'});
  assert.equal((await h.request(link.url,guestAccess)).status,404);

  let merchantOrder=await findOrder(h,order.id);
  const slip=await h.request('/api/stall/packing-slip?orderId='+order.id);
  assert.equal(slip.status,200);
  const packing=await slip.text();
  assert.match(packing,/PATTERN-KIT/);
  assert.doesNotMatch(packing,/PATTERN-PDF/);
  merchantOrder=await h.command('shipment.prepare',{orderId:order.id,revision:merchantOrder.revision,reference:'USPS PATTERN-KIT'});
  merchantOrder=await h.command('shipment.approve',{orderId:order.id,revision:merchantOrder.revision});
  assert.equal(merchantOrder.status,'shipped');
  assert.deepEqual([...stock.shipments.values()][0].lines.map(({itemId,quantity})=>[itemId,quantity]),[['item-0','1']]);
  assert.equal((await findOrder(h,order.id)).shipment.dispatches.length,1);

  // Use a fresh mixed order to prove that a refund revokes a usable link
  // even while its kit is waiting to ship.
  const refunded=await checkout(h,edge,basket,5450);
  await pay(h,edge,refunded);
  const [active]=await links(h,refunded);
  assert.equal((await h.request(active.url,{as:order.cookie})).status,404);
  assert.deepEqual(Buffer.from(await (await h.request(active.url,{as:refunded.cookie})).arrayBuffer()),Buffer.from('Replacement version'));
  let refundOrder=await findOrder(h,refunded.id);
  await h.command('refund.prepare',{orderId:refunded.id,revision:refundOrder.revision,lines:[{sku:physical,quantity:1}],reason:'Kit still awaits shipment'},{status:409});
  refundOrder=await h.command('refund.prepare',{orderId:refunded.id,revision:refundOrder.revision,lines:[{sku:digital,quantity:1}],reason:'Refund the digital purchase'});
  assert.equal((await links(h,refunded))[0].state,'available');
  refundOrder=await h.command('refund.approve',{orderId:refunded.id,revision:refundOrder.revision});
  assert.equal(refundOrder.refunds.at(-1).status,'succeeded');
  assert.equal(refundOrder.refunds.at(-1).amountCents,1250);
  const [revoked]=await links(h,refunded);
  assert.deepEqual([revoked.state,revoked.remaining,revoked.url],['refunded',2,undefined]);
  await h.api(active.url,undefined,{as:refunded.cookie,status:410});

  const receiving=await installation();
  try {
   const live=await checkout(h,edge,[{sku:digital,quantity:1}],1250);
   await pay(h,edge,live);
   const [liveLink]=await links(h,live);
   assert.equal((await h.request(liveLink.url,{as:live.cookie})).status,200);
   await restore(receiving,await archive(h));
   const receivingBuyer=await receiving.signIn(buyer);
   assert.equal((await receiving.request(active.url,{as:refunded.cookie})).status,404);
   assert.equal((await links(receiving,order,{as:receivingBuyer}))[0].state,'exhausted');
   assert.equal((await links(receiving,refunded,{as:receivingBuyer}))[0].state,'refunded');
   assert.equal((await receiving.request(liveLink.url,{as:live.cookie})).status,404);
   const [restoredLink]=await links(receiving,live,{as:receivingBuyer});
   assert.equal(restoredLink.remaining,2);
   const restored=await receiving.request(restoredLink.url,{as:receivingBuyer});
   assert.equal(restored.status,200);
   assert.deepEqual(Buffer.from(await restored.arrayBuffer()),Buffer.from('Replacement version'));
  }finally{await receiving.close()}
 }finally{await h.close()}
});

test('EXTEND-001: a native digital-only cart needs no Pier or delivery address and its paid link expires',async()=>{
 const edge=stripeEdge({forward:async request=>assert.fail('Unexpected stock request '+request.url)});
 const h=await installation({bindings:stripeBindings,outboundService:edge.handle});
 try {
  await publish(h,product(await upload(h),false));
  const lines=[{sku:digital,quantity:1}];
  const quote=await h.api('/api/stall/shipping/quote',{lines},{as:''});
  assert.deepEqual(quote.services.map(({kind,cents})=>[kind,cents]),[['digital',0]]);
  const saved=await h.request('/api/stall/cart',{method:'POST',as:'',body:{customerEmail:buyer,lines}});
  const {cart}=await saved.json(),cartCookie=cookieFrom(saved,'stall_cart');
  assert.ok(cartCookie);
  const review=await h.api('/api/stall/cart/review',{cartId:cart.id,revision:cart.revision},{as:cartCookie});
  assert.equal(review.review.totalCents,1250);
  const bought=await h.request('/api/stall/cart/checkout',{method:'POST',as:cartCookie,body:{cartId:cart.id,revision:cart.revision,reviewToken:review.reviewToken}});
  const result=await bought.json();
  assert.equal(bought.status,200,JSON.stringify(result));
  const order={id:result.orderId,cookie:cookieFrom(bought,'stall_download_'+result.orderId),session:[...edge.sessions.values()][0]};
  assert.ok(order.cookie);
  assert.equal(order.session.shipping_address_collection,null);
  assert.equal(order.session.total_details.amount_shipping,0);
  const erase=opts=>h.command('customer.erase',{email:buyer,confirm:'ERASE'},opts);
  await erase({status:409});
  const verified=await pay(h,edge,order);
  assert.equal(verified.value.status,'paid');
  const paid=await findOrder(h,order.id);
  assert.equal(paid.reservation,undefined);
  assert.equal(paid.shippingDetails,undefined);
  assert.equal((await h.api('/api/stall/operations')).outstanding.total,0);
  await h.command('shipment.prepare',{orderId:order.id,revision:paid.revision,reference:'No shipment'},{status:409});
  const [link]=await links(h,order);
  // Advance the recorded payment age without sleeping for seven days.
  const old=new Date(Date.now()-8*86400000).toISOString();
  await h.db.prepare("UPDATE st_orders SET value_json=json_set(value_json,'$.payment.paidAt',?) WHERE id=?").bind(old,order.id).run();
  const refused=await h.api(link.url,undefined,{as:order.cookie,status:410});
  assert.match(refused.error.message,/expired/);
  assert.equal((await links(h,order))[0].url,undefined);
  const fresh=await checkout(h,edge,lines,1250);
  await pay(h,edge,fresh);
  const [active]=await links(h,fresh);
  assert.equal(active.state,'available');
  // The owner gives the whole payment back in Stripe itself.
  edge.refundInStripe(fresh.session,1250);
  await (await h.mf.getWorker()).scheduled({scheduledTime:new Date(),cron:'* * * * *'});
  assert.equal((await links(h,fresh))[0].state,'refunded');
  assert.equal((await h.request(active.url,{as:fresh.cookie})).status,410);
  await erase();
  assert.equal((await h.request(active.url,{as:fresh.cookie})).status,404);
  assert.equal((await findOrder(h,fresh.id)).customerEmail,null);
 }finally{await h.close()}
});

test('EXTEND-001: catalog CSV keeps private file references and identifies missing attachments on another installation',async()=>{
 const h=await installation(),receiving=await installation();
 try {
  const file=await upload(h);
  await publish(h,product(file,false));
  const exported=await h.request('/api/stall/imports/catalog.csv');
  assert.equal(exported.status,200);
  const csv=await exported.text();
  assert.ok(csv.includes(file.id));
  assert.ok(!csv.includes(fileBytes.toString('base64')));
  const preview=await h.api('/api/stall/imports/preview',{csv});
  assert.ok(preview.diagnostics.some(diagnostic=>diagnostic.code==='CATALOG_ASSETS'));
  await h.api('/api/stall/imports/apply',{csv,fingerprint:preview.fingerprint,reviewedAt:preview.reviewedAt});
  const saved=(await h.api('/api/stall/state')).products.find(product=>product.id==='PATTERN');
  assert.deepEqual(saved.value.details.variants[0].digitalFile,file);
  const missing=await receiving.api('/api/stall/imports/preview',{csv},{status:409});
  assert.equal(missing.error.code,'LISTING_FILE');
  assert.match(missing.error.message,/PATTERN.*private-pattern\.zip/);
  assert.deepEqual((await receiving.api('/api/stall/state')).products,[]);
 }finally{await Promise.all([h.close(),receiving.close()])}
});

test('EXTEND-001: taxed digital checkout uses the reviewed billing address without collecting shipping',async()=>{
 const key=crypto.randomUUID(),tax=taxEdge({key,addressSource:'billing'}),stripe=stripeEdge();
 const h=await installation({bindings:{...stripeBindings,STRIPE_SECRET_KEY:key},outboundService:request=>{
  const path=new URL(request.url).pathname;
  return path.startsWith('/v1/tax/')||path==='/v1/account'?tax.handle(request):stripe.handle(request);
 }});
 try {
  await publish(h,product(await upload(h),false));
  const destination={line1:'1 Maker Lane',city:'Austin',state:'TX',postal_code:'78702',country:'US'};
  const config=await h.api('/api/stall/tax/configuration');
  await h.api('/api/stall/tax/configuration',{revision:config.revision,value:{shipFrom:destination,categories:[{sku:digital,taxCode:'txcd_99999999'}],thresholds:[]}});
  const mode=await h.api('/api/stall/tax/commerce?review=1');
  await h.api('/api/stall/tax/commerce',{revision:mode.revision,enabled:true,consent:mode.consent});
  const consent=(await h.api('/api/stall/tax/mode',undefined,{as:''})).shopperConsent;
  const lines=[{sku:digital,quantity:1}];
  const quote=async()=>h.api('/api/stall/tax/quote',{id:crypto.randomUUID(),destination,customerEmail:buyer,lines,consent},{as:''});
  async function buy(quoted,billing) {
   const response=await h.request('/api/stall/checkout',{method:'POST',as:'',body:{idempotencyKey:crypto.randomUUID(),customerEmail:buyer,lines,taxQuoteId:quoted.quoteId,expectedTotalCents:quoted.totalCents}});
   const result=await response.json();
   assert.equal(response.status,200,JSON.stringify(result));
   const cookie=cookieFrom(response,'stall_download_'+result.orderId);
   const session=[...stripe.sessions.values()].find(s=>s.client_reference_id===result.orderId);
   assert.equal(session.billing_address_collection,'required');
   assert.equal(session.shipping_address_collection,null);
   stripe.pay(session.id,billing);
   session.customer_details={address:billing};
   session.collected_information=null;
   return {id:result.orderId,cookie,session};
  }
  const firstQuote=await quote();
  assert.ok(firstQuote.taxCents>0);
  assert.equal([...tax.calculations.values()][0].calculation.customer_details.address_source,'billing');
  const wrong=await buy(firstQuote,{...destination,line1:'2 synthetic-stall-street'});
  const rejected=await deliverWebhook(h,signing,wrong.session);
  assert.equal(rejected.value.error.code,'TAX_DESTINATION_CHANGED');
  await h.api(downloadPath(wrong.id),undefined,{as:wrong.cookie,status:409});
  let mismatch=await findOrder(h,wrong.id);
  const blocked=await h.command('refund.prepare',{orderId:wrong.id,revision:mismatch.revision,lines,reason:'Wrong address'},{status:409});
  assert.equal(blocked.error.code,'TAX_RECOVERY');
  const outstanding=(await h.api('/api/stall/operations')).outstanding;
  assert.equal(outstanding.counts.reservation,0);
  assert.equal(outstanding.counts.digitalTax,1);
  mismatch=await h.command('refund.prepare',{orderId:wrong.id,revision:mismatch.revision,kind:'address_change',reason:'Wrong address'});
  await h.command('refund.approve',{orderId:wrong.id,revision:mismatch.revision});
  assert.equal((await h.api('/api/stall/operations')).outstanding.total,0);

  const order=await buy(await quote(),destination);
  const verified=await deliverWebhook(h,signing,order.session);
  assert.equal(verified.response.status,200,JSON.stringify(verified.value));
  assert.ok((await findOrder(h,order.id)).tax.transactionId);
  const [link]=await links(h,order);
  assert.equal(link.state,'available');
  assert.deepEqual(Buffer.from(await (await h.request(link.url,{as:order.cookie})).arrayBuffer()),fileBytes);
  await h.command('customer.erase',{email:buyer,confirm:'ERASE'});
  assert.equal((await h.request(link.url,{as:order.cookie})).status,404);
  assert.equal((await findOrder(h,order.id)).taxBillingAddress,undefined);
 }finally{await h.close()}
});
