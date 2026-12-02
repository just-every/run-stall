import test from 'node:test';
import assert from 'node:assert/strict';
import { archive, installation, restore } from './harness.mjs';
import { readCsv } from './csv-reader.mjs';
import { storedOrder } from './parcel-claim-fixture.mjs';

const claimsPath=orderId=>'/api/stall/orders/parcel-claims?orderId='+orderId;

test('parcel claims reject stale or unauthorized changes and close a completed refund once',async()=>{
 const h=await installation();
 let receiving;
 try {
  const staff=await h.signIn('parcel-support@example.test');
  const staffId=(await h.api('/auth/session',undefined,{as:staff})).operator.id;
  await h.command('staff.configure',{actorId:staffId,staffRole:'customer_support'});
  const ungranted=await h.signIn('parcel-ungranted@example.test');
  const agentGrant=await h.api('/api/stall/agent-token',{});
  const agent={as:'',headers:{authorization:'Bearer '+agentGrant.token}};
  const approvedBy=(await h.api('/auth/session')).operator.id;
  const original=await storedOrder(h,'original');
  const prepareRefund=revision=>h.command('refund.prepare',{orderId:original.id,revision,kind:'goodwill',amountCents:500,reason:'Parcel damage'});
  const first=await prepareRefund(original.revision);
  const completed=await h.command('refund.approve',{orderId:first.id,revision:first.revision});
  const order=await prepareRefund(completed.revision);
  const [refunded,draft]=order.refunds;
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
  const update={orderId:order.id,claimId:claim.id,revision:claim.revision,assigneeId:approvedBy,evidence:'= shipment photo, "packing slip"\nBoth reviewed.',carrierReference:'CARRIER-874',insuranceReference:'INS-432'};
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
  assert.deepEqual((await h.api('/api/stall/exports/records')).parcelClaims,[closed]);
  const csvPath='/api/stall/exports/parcel-claims';
  await h.api(csvPath,undefined,{...actor,status:403});
  const csv=await h.request(csvPath);
  assert.equal(csv.status,200);
  const [row]=readCsv(await csv.text());
  assert.deepEqual({...row,evidence:row.evidence.slice(1),dispatch:JSON.parse(row.dispatch),resolution:JSON.parse(row.resolution)},closed);
  assert.equal(row.evidence,"'"+update.evidence);
  const history=await h.api('/api/stall/orders/history?orderId='+order.id);
  assert.equal(history.events.filter(event=>event.action==='order.claim.closed').length,1);

  const openClaim=await h.command('order.claim.open',{...open,orderId:other.id,revision:other.revision,dispatchId:other.shipment.pierShipmentId},actor);
  receiving=await installation();
  await receiving.api(path,undefined,{status:404});
  await restore(receiving,await archive(h));
  const receivingOwner=(await receiving.api('/auth/session')).operator.id;
  const restored=await receiving.api(path);
  assert.deepEqual(restored.claims,[closed]);
  assert.deepEqual((await receiving.api(claimsPath(other.id))).claims,[openClaim]);
  assert.ok(!(staffId in restored.staff));
  assert.ok(receivingOwner in restored.staff);
  await receiving.api(path,undefined,{...actor,status:401});
  assert.deepEqual((await receiving.api('/api/stall/orders/history?orderId='+order.id)).events,history.events);
  assert.deepEqual((await receiving.api('/api/stall/orders')).orders.find(value=>value.id===order.id),{...before,trackingMailRestored:true});
  await receiving.command('order.claim.update',{...open,orderId:other.id,claimId:openClaim.id,revision:openClaim.revision},{status:400});
  const reassigned=await receiving.command('order.claim.update',{orderId:other.id,claimId:openClaim.id,revision:openClaim.revision,assigneeId:receivingOwner,evidence:openClaim.evidence});
  assert.equal(reassigned.assigneeId,receivingOwner);
  assert.equal(reassigned.openedBy,staffId);

  await h.command('staff.configure',{actorId:staffId,staffRole:'marketing'});
  await h.api(path,undefined,{...actor,status:403});
  await h.command('order.claim.close',close,{...actor,status:403});
  await h.command('customer.erase',{email:order.customerEmail,confirm:'ERASE'});
  assert.deepEqual((await h.api(path)).claims,[]);
  assert.deepEqual((await h.api('/api/stall/exports/records')).parcelClaims,[]);
  assert.deepEqual(readCsv(await (await h.request(csvPath)).text()),[]);
  const claimEvents=events=>events.filter(event=>event.action.startsWith('order.claim.'));
  assert.deepEqual(claimEvents((await h.api('/api/stall/orders/history?orderId='+order.id)).events),claimEvents(history.events));
  await h.command('order.claim.close',close,{status:404});
 } finally { await receiving?.close(); await h.close(); }
});

test('a lost parcel on a partial shipment can link a separately approved replacement',async()=>{
 const h=await installation();
 try {
  const owner=(await h.api('/auth/session')).operator.id;
  const original=await storedOrder(h,'partial',{status:'reserved',shipment:{
   id:'partial-shipment',reference:'TRACK-partial',status:'partial',preparedBy:'pier',
   dispatches:[{id:'first-dispatch',reference:'TRACK-first',tracking:[]}],
  }});
  const acrossCustomers=await storedOrder(h,'unrelated',{customerEmail:'unrelated@example.test'});
  const unapproved=await storedOrder(h,'unapproved');
  const replacementShipment={id:'replacement-shipment',reference:'TRACK-replacement',status:'shipped',preparedBy:owner,
   approval:{by:owner,version:1,at:'2026-10-20T13:00:00.000Z',revision:'reviewed'}};
  const replacement=await storedOrder(h,'replacement',{shipment:replacementShipment});
  const foreign=await storedOrder(h,'foreign',{customerEmail:acrossCustomers.customerEmail,shipment:{...replacementShipment,id:'foreign-shipment'}});
  const caseInput={orderId:original.id,revision:original.revision,kind:'lost',dispatchId:'first-dispatch',assigneeId:owner,
   evidence:'Carrier could not locate the parcel.',insuranceReference:'POLICY-500'};
  const claim=await h.command('order.claim.open',caseInput);
  const desk=await h.api(claimsPath(original.id));
  assert.deepEqual(desk.replacements.map(order=>order.id),[replacement.id]);
  const close={orderId:original.id,claimId:claim.id,revision:claim.revision,resolutionKind:'replacement',decision:'Replaced the lost parcel.'};
  for(const target of [original,unapproved,foreign]) {
   await h.command('order.claim.close',{...close,resolutionId:target.id},{status:409});
  }
  const closed=await h.command('order.claim.close',{...close,resolutionId:replacement.id});
  assert.equal(closed.resolution.id,replacement.id);
  assert.equal(closed.insuranceReference,caseInput.insuranceReference);
  const state=await h.api('/api/stall/state');
  assert.deepEqual(state.orders.find(order=>order.id===original.id).shipment,original.shipment);
  assert.deepEqual(state.orders.find(order=>order.id===replacement.id).shipment,replacement.shipment);
 } finally { await h.close(); }
});
