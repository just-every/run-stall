import assert from 'node:assert/strict';
import { createHmac,randomUUID } from 'node:crypto';
import zlib from 'node:zlib';
// Only Stripe is simulated. Pier requests are forwarded to the real fixture Worker.
export function stripeEdge({forward,livemode=false,currency='usd',countries=['US'],clock=Date.now}={}) {
 const sessions=new Map(),refunds=new Map(),disputes=new Map(),writes=new Map(),sentAddress=new Map();
 let nextTest=false,loseCheckoutResponse=false,loseRefundResponse=false,losePierType=null,dropPierType=null,refuseCheckout=false,failRefund=false,refuseRefund=null;
 const pierCalls=[];
 const calls=[];
 async function handle(request) {
  const url=new URL(request.url);
  if(url.hostname!=='api.stripe.com') {
   const command=url.pathname==='/api/pier/commands'&&request.method==='POST'?await request.clone().json():null;
   if(command&&command.type===dropPierType) {dropPierType=null;return Response.json({error:'not reached'},{status:503});}
   if(command) pierCalls.push({type:command.type,commandId:command.commandId});
   if(forward) {
    const response=await forward(request);
    if(command?.type===losePierType&&response.ok) {losePierType=null;return Response.json({error:'response lost'},{status:503});}
    return response;
   }
   const headers=Object.fromEntries([...request.headers].filter(([name])=>!['connection','transfer-encoding','content-length','host','expect'].includes(name)));
   const response=await fetch(request.url,{method:request.method,headers,...(['GET','HEAD'].includes(request.method)?{}:{body:await request.arrayBuffer()})});
   if(command?.type===losePierType&&response.ok) {losePierType=null;return Response.json({error:'response lost'},{status:503});}
   return new Response(await response.arrayBuffer(),{status:response.status,headers:Object.fromEntries(response.headers)});
  }
  assert.match(request.headers.get('authorization'),/^Bearer /);
  calls.push({path:url.pathname,method:request.method,query:url.search});
  for(const session of sessions.values()) if(session.status==='open'&&session.expires_at<=clock()/1000) expire(session.id);
  if(request.method==='GET') {
   if(url.pathname==='/v1/balance') return Response.json({object:'balance',available:[],pending:[]});
   if(url.pathname.startsWith('/v1/payment_intents/')) {
    // What Stripe kept of the payment is on its balance transaction, once booked: here 1.7% and 30 cents.
    const id=url.pathname.split('/').at(-1),paid=[...sessions.values()].find(value=>value.payment_intent===id);
    assert.ok(paid);
    if(!url.search) return Response.json({id,object:'payment_intent',status:paid.payment_status==='paid'?'succeeded':paid.bank??'processing'});
    assert.equal(url.searchParams.get('expand[]'),'latest_charge.balance_transaction');
    return Response.json({id,object:'payment_intent',latest_charge:{object:'charge',balance_transaction:{object:'balance_transaction',currency,fee:Math.round(paid.amount_total*0.017)+30}}});
   }
   if(['/v1/checkout/sessions','/v1/refunds','/v1/disputes'].includes(url.pathname)) {
    let values=[...{'/v1/refunds':refunds,'/v1/disputes':disputes,'/v1/checkout/sessions':sessions}[url.pathname].values()].reverse();
    if(url.searchParams.has('payment_intent'))values=values.filter(value=>value.payment_intent===url.searchParams.get('payment_intent'));
    if(url.searchParams.has('created[gte]'))values=values.filter(value=>value.created>=Number(url.searchParams.get('created[gte]')));
    if(url.searchParams.has('starting_after')){const at=values.findIndex(value=>value.id===url.searchParams.get('starting_after'));assert.ok(at>=0);values=values.slice(at+1);}
    const limit=Number(url.searchParams.get('limit')??10);
    return Response.json({object:'list',has_more:values.length>limit,data:values.slice(0,limit)});
   }
   const id=decodeURIComponent(url.pathname.split('/').at(-1));
   const value=sessions.get(id)??refunds.get(id);
   return value?Response.json(value):Response.json({error:'missing'},{status:404});
  }
  const key=request.headers.get('idempotency-key'),form=new URLSearchParams(await request.text());
  assert.ok(![...form.keys()].some(k=>/application_fee|transfer_data|on_behalf_of/.test(k)),'Stall must not add an author fee or route money to an author account');
  assert.ok(key);
  if(writes.has(key)) { const saved=writes.get(key);assert.equal(saved.body,form.toString());return Response.json(saved.value); }
  let value;
  const closing=/^\/v1\/checkout\/sessions\/([^/]+)\/expire$/.exec(url.pathname)?.[1];
  if(closing) {
   // Stripe closes only a page that is still open.
   if(sessions.get(closing)?.status!=='open') return Response.json({error:{type:'invalid_request_error'}},{status:400});
   writes.set(key,{body:form.toString(),value:expire(closing)});
   return Response.json(sessions.get(closing));
  }
  if(url.pathname==='/v1/checkout/sessions'&&refuseCheckout) {refuseCheckout=false;return Response.json({error:{type:'invalid_request_error'}},{status:400});}
  if(url.pathname==='/v1/checkout/sessions') {
   assert.equal(form.get('mode'),'payment');
   // A free pickup collects no shipping address; every shipped order collects one in the shop's market.
   assert.ok(countries.includes(form.get('shipping_address_collection[allowed_countries][0]'))||!form.has('shipping_options[0][shipping_rate_data][fixed_amount][amount]'));
   assert.ok(![...form.keys()].some(k=>/card|payment_method_data/.test(k)));
   const known=form.get('payment_intent_data[shipping][address][line1]');
   assert.ok(!known||form.get('payment_intent_data[shipping][name]')&&!form.has('shipping_address_collection[allowed_countries][0]'),'an address the shop already has is not asked for again');
   assert.ok(!form.has('custom_text[shipping_address][message]')||form.has('shipping_address_collection[allowed_countries][0]'),'words beside the address go only on a page that asks for one');
   const now=clock()/1000,expires=Number(form.get('expires_at')??now+86400);
   assert.ok(expires>=now+1800&&expires<=now+86401,'Stripe keeps a payment page open between 30 minutes and 24 hours');
   let total=0;
   for(let i=0;form.has(`line_items[${i}][quantity]`);i++) {
    assert.equal(form.get(`line_items[${i}][price_data][currency]`),currency);
    total+=Number(form.get(`line_items[${i}][quantity]`))*Number(form.get(`line_items[${i}][price_data][unit_amount]`));
   }
   total+=Number(form.get('shipping_options[0][shipping_rate_data][fixed_amount][amount]')??0);
   const sessionLive=livemode&&!nextTest;nextTest=false;const id=(sessionLive?'cs_live_':'cs_test_')+randomUUID().replaceAll('-','');
   value={id,created:Math.floor(now),expires_at:Math.floor(expires),object:'checkout.session',livemode:sessionLive,mode:'payment',billing_address_collection:form.get('billing_address_collection'),shipping_address_collection:form.has('shipping_address_collection[allowed_countries][0]')?{allowed_countries:[form.get('shipping_address_collection[allowed_countries][0]')]}:null,client_reference_id:form.get('client_reference_id'),metadata:{stall_order_id:form.get('metadata[stall_order_id]')},amount_total:total,total_details:{amount_shipping:Number(form.get('shipping_options[0][shipping_rate_data][fixed_amount][amount]')??0)},currency,status:'open',payment_status:'unpaid',payment_intent:null,url:'https://checkout.stripe.com/c/pay/'+id};
   sessions.set(id,value);
   if(known) sentAddress.set(id,Object.fromEntries(['line1','city','state','postal_code','country'].map(name=>[name,form.get(`payment_intent_data[shipping][address][${name}]`)])));
  } else if(url.pathname==='/v1/refunds') {
   if(refuseRefund) {const code=refuseRefund;refuseRefund=null;return Response.json({error:{type:'invalid_request_error',code}},{status:400});}
   const intent=form.get('payment_intent'),amount=Number(form.get('amount'));
   const paid=[...sessions.values()].find(s=>s.payment_intent===intent);
   assert.ok(paid);
   const existing=[...refunds.values()].filter(r=>r.payment_intent===intent&&r.status!=='failed').reduce((n,r)=>n+r.amount,0);
   assert.ok(existing+amount<=paid.amount_total);
   const id='re_'+randomUUID().replaceAll('-','');
   value={id,created:Math.floor(Date.now()/1000),object:'refund',payment_intent:intent,amount,currency,metadata:{stall_order_id:form.get('metadata[stall_order_id]'),stall_refund_id:form.get('metadata[stall_refund_id]')},status:failRefund?'failed':'succeeded'};
   failRefund=false;
   refunds.set(id,value);
  } else assert.fail('Unexpected Stripe API request '+url.pathname);
  writes.set(key,{body:form.toString(),value});
  if(url.pathname==='/v1/checkout/sessions'&&loseCheckoutResponse) {loseCheckoutResponse=false;return Response.json({error:'response lost'},{status:503});}
  if(url.pathname==='/v1/refunds'&&loseRefundResponse) {loseRefundResponse=false;return Response.json({error:'response lost'},{status:503});}
  return Response.json(value);
 }
 function pay(id,address={line1:'1 Maker Lane',line2:null,city:'Austin',state:'TX',postal_code:'78702',country:'US'}) {
  const s=sessions.get(id);assert.ok(s);
  Object.assign(s,{status:'complete',payment_status:'paid',payment_intent:'pi_'+randomUUID().replaceAll('-',''),collected_information:sentAddress.has(id)?null:{shipping_details:{name:'Test Customer',address}}});
  return s;
 }
 /** The buyer finished with a bank debit, whose money arrives days later or not at all. */
 function payByBank(id) {return Object.assign(pay(id),{payment_status:'unpaid',bank:'processing'});}
 function expire(id) {
  const s=sessions.get(id);assert.ok(s);
  return Object.assign(s,{status:'expired',url:null});
 }
 /** The owner opens the payment in Stripe and refunds it there, so Stripe holds no word of this shop. */
 function refundInStripe({payment_intent,currency},amount) {
  const id='re_'+randomUUID().replaceAll('-','');
  refunds.set(id,{id,created:Math.floor(Date.now()/1000),object:'refund',payment_intent,amount,currency,metadata:{},status:'succeeded'});
  return id;
 }
 /** The buyer's bank sends a refund back days after Stripe reported it as paid. */
 function failRefundLater(id,failure_reason='expired_or_canceled_card') {
  const refund=refunds.get(id);assert.equal(refund?.status,'succeeded');
  refunds.set(id,{...refund,status:'failed',failure_reason,failure_balance_transaction:'txn_'+randomUUID().replaceAll('-','')});
 }
 /** The customer's bank takes the payment back. Its owner answers in Stripe, and the bank decides: `won` or `lost`. */
 function dispute({payment_intent,currency,amount_total},status='needs_response') {
  const id='du_'+randomUUID().replaceAll('-','');
  disputes.set(id,{id,created:Math.floor(Date.now()/1000),object:'dispute',payment_intent,amount:amount_total,currency,status});
  return disputes.get(id);
 }
 return {refundInStripe,failRefundLater,dispute,refuseNextRefund(code){refuseRefund=code;},handle,sessions,sentAddress,refunds,calls,pierCalls,pay,payByBank,expire,testNextCheckout(){nextTest=true},loseNextPierResponse(type){losePierType=type;},dropNextPierRequest(type){dropPierType=type;},loseNextCheckoutResponse(){loseCheckoutResponse=true;},refuseNextCheckout(){refuseCheckout=true;},loseNextRefundResponse(){loseRefundResponse=true;},failNextRefund(){failRefund=true;}};
}
export async function deliverWebhook(h,secret,session,{id='evt_'+randomUUID().replaceAll('-',''),timestamp=Math.floor(Date.now()/1000),type='checkout.session.completed',signatureBody,bodySuffix=''}={}) {
 const event={id,object:'event',type,data:{object:session}},body=JSON.stringify(event)+bodySuffix;
 const signature=createHmac('sha256',secret).update(`${timestamp}.${signatureBody??body}`).digest('hex');
 const response=await h.mf.dispatchFetch(h.origin+'/api/stall/webhook',{method:'POST',headers:{'content-type':'application/json','stripe-signature':`t=${timestamp},v1=${signature}`},body});
 return {response,value:await response.json(),id};
}
export async function publish(h,sku,name,unitCents) {
 let value=await h.command('product.prepare',{sku,name,description:'Made in Australia',unitCents,active:true});
 return h.command('product.approve',{sku,revision:value.revision});
}
export async function purchase(h,edge,{skus=['MUG-BLUE','TOWEL-NAT'],email='customer@example.test',quantities=[1,1],key=randomUUID(),expectedTotalCents,address}={}) {
 const value=await h.api('/api/stall/checkout',{customerEmail:email,lines:skus.map((sku,i)=>({sku,quantity:quantities[i]})),idempotencyKey:key,...(expectedTotalCents!==undefined?{expectedTotalCents}:{})},{as:'',...(address?{headers:{'cf-connecting-ip':address}}:{})});
 const session=[...edge.sessions.values()].find(s=>s.client_reference_id===value.orderId);
 assert.ok(session);
 return {...value,session,key};
}
/** Send raw bytes to a door that takes a file body (the harness's request helper sends JSON). */
export function sendFile(h,path,bytes,type,{as=h.cookie,origin=h.origin,method='POST',headers={}}={}) {
 return h.mf.dispatchFetch(h.origin+path,{method,redirect:'manual',headers:{host:new URL(h.origin).host,'content-type':type,...(origin?{origin}:{}),...(as?{cookie:as}:{}),...headers},body:bytes});
}
export const png=(size=64,fill=1)=>Buffer.concat([Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]),Buffer.alloc(size,fill)]);
export const pdf=(size=64)=>Buffer.concat([Buffer.from('%PDF-1.4\n'),Buffer.alloc(size,32)]);
/** A valid solid-colour PNG, for journeys whose screenshots should show real pictures. */
export function solidPng(width,height,[red,green,blue]) {
 const chunk=(type,data)=>{const body=Buffer.concat([Buffer.from(type),data]),length=Buffer.alloc(4),crc=Buffer.alloc(4);length.writeUInt32BE(data.length);crc.writeUInt32BE(zlib.crc32(body));return Buffer.concat([length,body,crc])};
 const header=Buffer.alloc(13);header.writeUInt32BE(width,0);header.writeUInt32BE(height,4);header[8]=8;header[9]=2;
 const row=Buffer.concat([Buffer.from([0]),Buffer.from(Array.from({length:width},()=>[red,green,blue]).flat())]);
 return Buffer.concat([Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]),chunk('IHDR',header),chunk('IDAT',zlib.deflateSync(Buffer.concat(Array.from({length:height},()=>row)))),chunk('IEND',Buffer.alloc(0))]);
}
