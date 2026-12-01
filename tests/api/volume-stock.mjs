// Test-only stock-provider network boundary for OPEN-001's uncapped volume
// journey. The real Pier integration remains in commerce.test.mjs's first test.
import assert from 'node:assert/strict';
export function volumeStock(skus=Array.from({length:200},(_,i)=>`MAKER-${i}`)) {
 const items=skus.map((sku,i)=>({id:`item-${i}`,sku,archived:false}));
 const orders=new Map(),payments=new Map(),available=new Map(),shipments=new Map();
 async function forward(request) {
  const url=new URL(request.url);
  assert.equal(url.origin,'https://stock.example.test');
  if(request.method==='GET'&&url.pathname==='/api/pier/state') return Response.json({items,locations:[{id:'shelf',kind:'bin'}],parties:[{id:'shop',kind:'customer'}],positions:items.map(item=>({itemId:item.id,locationId:'shelf',status:'sellable',available:available.get(item.sku)??'10000'})),orders:[...orders.values()],shipments:[...shipments.values()]});
  assert.equal(url.pathname,'/api/pier/commands');
  const {type,payload,commandId}=await request.json();
  if(type==='order.create') {
   if(!orders.has(commandId)) orders.set(commandId,{id:commandId,reference:commandId,customerId:payload.customerId,lines:payload.lines.map((line,i)=>({...line,id:`${commandId}-${i}`,reserved:line.quantity,cancelled:'0',dispatched:'0'}))});
   return Response.json({result:orders.get(commandId)});
  }
  if(type==='dispatch.create') {
   if(!shipments.has(commandId)) {
    const order=orders.get(payload.orderId);
    const lines=payload.lines.map(({orderLineId,quantity})=>{
     const line=order.lines.find(entry=>entry.id===orderLineId);
     assert.equal(quantity,line.reserved);
     assert.notEqual(line.reserved,'0','the dispatch must consume an open reservation');
     return {orderLineId,itemId:line.itemId,quantity};
    });
    for(const line of order.lines) {line.dispatched=line.reserved;line.reserved='0';}
    shipments.set(commandId,{id:commandId,orderId:order.id,reference:payload.shipmentReference,lines});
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
 return {items,orders,payments,shipments,forward,setAvailable:(sku,quantity)=>available.set(sku,quantity)};
}
