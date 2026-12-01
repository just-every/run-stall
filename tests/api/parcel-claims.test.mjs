import test from 'node:test';
import assert from 'node:assert/strict';
import { installation } from './harness.mjs';

const claimsPath=orderId=>'/api/stall/orders/parcel-claims?orderId='+orderId;

// Persist orders as they would appear after dispatch and refund reconciliation.
async function storedOrder(h,id,overrides={}) {
 const order={
  id, revision:id+'-revision', status:'shipped', createdAt:'2026-10-20T12:00:00.000Z',
  customerEmail:'parcel-buyer@example.test', currency:'usd', totalCents:2400,
  lines:[{sku:'MUG',name:'Ceramic mug',quantity:1,itemId:'mug',unitCents:2400}],
  requestDigest:id+'-digest', checkoutKey:id+'-checkout',
  pierOrigin:'https://warehouse.example.test', pierCustomerId:'shop',
  shipment:{id:id+'-shipment',pierShipmentId:id+'-dispatch',reference:'TRACK-'+id,status:'shipped',preparedBy:'pier'},
  refunds:[], ...overrides,
 };
 await h.db.prepare('INSERT INTO st_orders(id,value_json,revision) VALUES(?,?,?)').bind(id,JSON.stringify(order),order.revision).run();
 return order;
}

test('parcel claims reject stale or unauthorized changes and close a completed refund once',async()=>{
 const h=await installation();
 try {
  const staff=await h.signIn('parcel-support@example.test');
  const staffId=(await h.api('/auth/session',undefined,{as:staff})).operator.id;
  await h.command('staff.configure',{actorId:staffId,staffRole:'customer_support'});
  const ungranted=await h.signIn('parcel-ungranted@example.test');
  const agentGrant=await h.api('/api/stall/agent-token',{});
  const agent={as:'',headers:{authorization:'Bearer '+agentGrant.token}};
  const approvedBy=(await h.api('/auth/session')).operator.id;
  const approval={by:approvedBy,version:1,at:'2026-10-20T13:00:00.000Z',revision:'reviewed'};
  const refunded={id:'refund-completed',lines:[],amountCents:500,reason:'Parcel damage',status:'succeeded',preparedBy:approvedBy,approval};
  const draft={...refunded,id:'refund-draft',status:'draft',approval:undefined};
  const order=await storedOrder(h,'original',{refunds:[refunded,draft]});
  const other=await storedOrder(h,'different-order');
  const before=(await h.api('/api/stall/orders')).orders.find(value=>value.id===order.id);
  const path=claimsPath(order.id), actor={as:staff};
  const open={orderId:order.id,revision:order.revision,dispatchId:order.shipment.pierShipmentId,kind:'damaged',assigneeId:staffId,evidence:'Photograph showed a crushed carton.'};
  await h.api(path,undefined,{as:'',status:401});
  await h.api(path,undefined,{as:ungranted,status:403});
  await h.api(path,undefined,{...agent,status:403});
  await h.command('order.claim.open',{...open,revision:'stale'},{...actor,status:409});
  await h.command('order.claim.open',{...open,dispatchId:other.shipment.pierShipmentId},{...actor,status:409});
  const claim=await h.command('order.claim.open',open,actor);
  await h.command('order.claim.open',open,{...actor,status:409});
  assert.deepEqual(claim.dispatch,{id:order.shipment.pierShipmentId,reference:order.shipment.reference});
  const update={orderId:order.id,claimId:claim.id,revision:claim.revision,assigneeId:approvedBy,evidence:'Photo and packing slip reviewed.',carrierReference:'CARRIER-874',insuranceReference:'INS-432'};
  await h.command('order.claim.update',update,{as:ungranted,status:403});
  await h.command('order.claim.update',update,{...agent,status:403});
  const amended=await h.command('order.claim.update',update,actor);
  await h.command('order.claim.update',update,{...actor,status:409});
  await h.command('order.claim.update',{...update,orderId:other.id},{...actor,status:404});
  assert.equal(amended.assigneeId,approvedBy);
  assert.equal(amended.evidence,update.evidence);
  assert.equal(amended.carrierReference,'CARRIER-874');
  assert.equal(amended.insuranceReference,'INS-432');

  const close={orderId:order.id,claimId:claim.id,revision:amended.revision,resolutionKind:'refund',resolutionId:refunded.id,decision:'Approve the completed partial refund as the claim resolution.'};
  await h.command('order.claim.close',{...close,revision:claim.revision},{...actor,status:409});
  await h.command('order.claim.close',{...close,resolutionId:draft.id},{...actor,status:409});
  await h.command('order.claim.close',close,{as:ungranted,status:403});
  const [closed,retry]=await Promise.all([h.command('order.claim.close',close,actor),h.command('order.claim.close',close,actor)]);
  assert.deepEqual(retry,closed);
  assert.equal(closed.resolution.kind,'refund');
  assert.equal(closed.resolution.id,refunded.id);
  assert.equal(closed.resolution.by,staffId);
  assert.deepEqual(await h.command('order.claim.close',close,actor),closed);
  await h.command('order.claim.close',{...close,decision:'Changed decision'},{...actor,status:409});
  assert.deepEqual((await h.api(path,undefined,actor)).claims,[closed]);
  assert.deepEqual((await h.api('/api/stall/orders')).orders.find(value=>value.id===order.id),before);
  const history=await h.api('/api/stall/orders/history?orderId='+order.id);
  assert.equal(history.events.filter(event=>event.action==='order.claim.closed').length,1);
 } finally { await h.close(); }
});
