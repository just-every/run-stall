// Test-only stock-provider network boundary for journeys that run without a
// Pier checkout. The real Pier integration remains in commerce.test.mjs.
import assert from 'node:assert/strict';
export function volumeStock(skus=Array.from({length:200},(_,i)=>`MAKER-${i}`),{reserveAvailable=false}={}) {
 const items=skus.map((sku,i)=>({id:`item-${i}`,sku,name:sku,archived:false}));
 const orders=new Map(),payments=new Map(),available=new Map(),shipments=new Map();
 async function forward(request) {
  const url=new URL(request.url);
  assert.equal(url.origin,'https://stock.example.test');
  if(stock.silent) return Response.json({error:'silent'},{status:503});
  if(request.method==='GET'&&url.pathname==='/api/pier/state') return Response.json({items,locations:[{id:'shelf',kind:'bin'}],parties:[{id:'shop',kind:'customer'}],positions:items.map(item=>({itemId:item.id,locationId:'shelf',status:'sellable',available:available.get(item.sku)??'10000'})),orders:[...orders.values()],shipments:[...shipments.values()]});
  assert.equal(url.pathname,'/api/pier/commands');
  const {type,payload,commandId}=await request.json();
  if(type==='order.create') {
   if(!orders.has(commandId)) orders.set(commandId,{id:commandId,reference:commandId,customerId:payload.customerId,channel:payload.channel,createdAt:new Date().toISOString(),lines:payload.lines.map((line,i)=>{
    const sku=items.find(item=>item.id===line.itemId)?.sku;
    const reserved=reserveAvailable?String(Math.min(Number(line.quantity),Number(available.get(sku)??'10000'))):line.quantity;
    return {...line,id:`${commandId}-${i}`,reserved,cancelled:'0',dispatched:'0'};
   })});
   // Pier has the order, and its answer never arrives.
   if(stock.loseNext) { stock.loseNext=false;return new Response('',{status:503}); }
   return Response.json({result:orders.get(commandId)});
  }
  if(type==='dispatch.create') {
   if(!shipments.has(commandId)) {
    const order=orders.get(payload.orderId);
    const lines=payload.lines.map(({orderLineId,quantity})=>{
     const line=order.lines.find(line=>line.id===orderLineId);
     assert.ok(Number(line.reserved)>=Number(quantity)&&Number(quantity)>0);
     line.reserved=String(Number(line.reserved)-Number(quantity));
     line.dispatched=String(Number(line.dispatched)+Number(quantity));
     return {orderLineId,itemId:line.itemId,quantity};
    });
    shipments.set(commandId,{id:commandId,orderId:order.id,reference:payload.shipmentReference,createdAt:new Date().toISOString(),lines});
   }
   const result=shipments.get(commandId);
   assert.equal(result.orderId,payload.orderId);
   assert.equal(result.reference,payload.shipmentReference);
   assert.deepEqual(result.lines.map(({orderLineId,quantity})=>({orderLineId,quantity})),payload.lines);
   return Response.json({result});
  }
  assert.equal(type,'order.channelPayment');
  payments.set(commandId,payload.payment);
  return Response.json({result:orders.get(payload.orderId)});
 }
 const stock={items,orders,payments,shipments,forward,silent:false,loseNext:false,setAvailable:(sku,quantity)=>available.set(sku,quantity)};
 return stock;
}
