import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes,randomUUID } from 'node:crypto'
import { installation, archive, restore } from './harness.mjs'
import { pierInstallation } from './pier.mjs'
import { stripeEdge, purchase, deliverWebhook, sendFile, png } from './network.mjs'

// Only Stripe is simulated; Stall and Pier are real Workers with real databases.
test('RETURN-001: eligible-line requests, policy, human decisions, exchange reservation and progress for account and guest customers', async () => {
 const pier=await pierInstallation(),edge=stripeEdge({forward:pier.forward}),secret=randomBytes(32).toString('hex')
 const h=await installation({bindings:{...pier.bindings,STRIPE_SECRET_KEY:'synthetic-stall-1301',STRIPE_WEBHOOK_SECRET:secret},outboundService:edge.handle})
 let destination
 const order=async id=>(await h.api('/api/stall/state')).orders.find(o=>o.id===id)
 const paid=async(skus,quantities,email)=>{const bought=await purchase(h,edge,{skus,quantities,email});await deliverWebhook(h,secret,edge.pay(bought.session.id));return bought.orderId}
 const ship=async(id,daysAgo=0)=>{
  let o=await order(id);o=await h.command('shipment.prepare',{orderId:id,revision:o.revision,reference:'synthetic-stall-1310'})
  await h.command('shipment.approve',{orderId:id,revision:o.revision})
  await order(id)
  if(daysAgo)await h.db.prepare("UPDATE st_orders SET value_json=json_set(value_json,'$.shipment.dispatches[0].shippedAt',?) WHERE id=?").bind(new Date(Date.now()-daysAgo*86400000).toISOString(),id).run()
 }
 const request=(as,body,opts={})=>h.api('/api/stall/returns/requests',body,{as,...opts})
 const eligibility=(as,id,opts={})=>h.api('/api/stall/returns/eligibility?orderId='+id,undefined,{as,...opts})
 try {
  const ana='synthetic-stall-1302@example.test',member=await h.signIn(ana),other=await h.signIn('synthetic-stall-1303@example.test'),grant=await h.api('/api/stall/agent-token',{})
  await h.command('product.prepare',{sku:'WARE',name:'Stoneware',description:'Hand thrown',unitCents:2450,active:true,details:{options:[{name:'Size',values:['Small','Large']}],variants:[{sku:'MUG-BLUE',options:{Size:'Small'}},{sku:'TOWEL-NAT',options:{Size:'Large'},unitCents:1800}]}})
  await h.command('product.approve',{sku:'WARE',revision:(await h.api('/api/stall/state')).products.find(p=>p.id==='WARE').revision})
  const shipped=await paid(['MUG-BLUE'],[6],ana),unsent=await paid(['MUG-BLUE'],[1],ana),towels=await paid(['TOWEL-NAT'],[1],ana),old=await paid(['MUG-BLUE'],[1],ana)
  await ship(shipped);await ship(towels);await ship(old,60)
  const reservedOrders=(await pier.api('/api/pier/state')).orders.length
  // Nothing is requested before the owner publishes a policy; cancellation before shipment needs none.
  assert.equal((await h.api('/api/stall/return-policy',undefined,{as:''})).configured,false)
  assert.equal((await request(member,{orderId:shipped,kind:'return',lines:[{sku:'MUG-BLUE',quantity:1,reason:'defective'}]},{status:409})).error.code,'RETURN_POLICY_UNSET')
  const policy={windowDays:30,condition:'Unused and in the original packaging',feeCents:500,returnShipping:'The customer pays return postage',finalSaleSkus:['TOWEL-NAT'],exchanges:true}
  await h.command('return.policy.save',{...policy,revision:null},{as:member,status:403})
  await h.command('return.policy.save',{...policy,revision:null},{as:'',headers:{authorization:`Bearer ${grant.token}`},status:403})
  const saved=await h.command('return.policy.save',{...policy,revision:null})
  await h.command('return.policy.save',{...policy,revision:null},{status:409})
  const shown=await h.api('/api/stall/return-policy',undefined,{as:''})
  assert.deepEqual([shown.windowDays,shown.condition,shown.feeCents,shown.returnShipping,shown.finalSaleSkus,shown.exchanges],[30,policy.condition,500,policy.returnShipping,['TOWEL-NAT'],true])
  // Eligibility is per line, with each rule's reason; only the order's own customer sees it.
  const view=await eligibility(member,shipped)
  assert.deepEqual([view.lines[0].eligible,view.lines[0].remaining],[true,6]);assert.deepEqual(view.lines[0].exchangeOptions.map(o=>[o.sku,o.availableQuantity]),[['TOWEL-NAT',6]])
  await eligibility(other,shipped,{status:404});await eligibility('',shipped,{status:401})
  assert.match((await eligibility(member,towels)).lines[0].reasons[0],/Final sale/)
  assert.match((await eligibility(member,old)).lines[0].reasons[0],/30-day return window ended/)
  assert.equal((await eligibility(member,unsent)).cancellation.eligible,true);assert.equal(view.cancellation.eligible,false)
  for(const [id,line,pattern] of [[towels,'TOWEL-NAT',/Final sale/],[old,'MUG-BLUE',/return window ended/]]) assert.match((await request(member,{orderId:id,kind:'return',lines:[{sku:line,quantity:1,reason:'changed_mind'}]},{status:409})).error.message,pattern)
  assert.match((await request(member,{orderId:shipped,kind:'cancellation'},{status:409})).error.message,/Fulfillment has started/)
  const before=await order(shipped),writesBefore=edge.pierCalls.length
  const body={orderId:shipped,kind:'return',lines:[{sku:'MUG-BLUE',quantity:1,reason:'defective'}],note:'The handle cracked in the box'}
  await request(other,body,{status:404});await request('',body,{status:401})
  await request(member,{...body,customerEmail:'synthetic-stall-1304@example.test'},{status:400})
  await request(member,{...body,lines:[{sku:'MUG-BLUE',quantity:1,reason:'defective',toSku:'TOWEL-NAT'}]},{status:400})
  const first=await request(member,body,{status:201}),again=await request(member,body,{status:200})
  assert.equal(first.duplicate,false);assert.equal(again.duplicate,true);assert.equal(again.case.id,first.case.id)
  assert.equal(first.case.state,'requested');assert.match(first.case.progress[0].text,/A person reviews/)
  await request(member,{...body,lines:[{sku:'MUG-BLUE',quantity:6,reason:'defective'}]},{status:409})
  // Exchange: a replacement must be a stocked sibling variant, and only a person's acceptance sets it aside.
  const swap={orderId:shipped,kind:'exchange',lines:[{sku:'MUG-BLUE',quantity:1,reason:'wrong_size',toSku:'TOWEL-NAT'}]}
  await request(member,{...swap,lines:[{...swap.lines[0],toSku:'MUG-BLUE'}]},{status:409})
  // Photos are private evidence: bound to one order, read only by its customer and the owner.
  const upload=(as,id,bytes=png(500),type='image/png',headers={})=>sendFile(h,'/api/stall/returns/attachments?orderId='+id+'&name=crack.png',bytes,type,{as,headers})
  assert.equal((await upload(member,shipped,Buffer.from('not an image'),'image/png')).status,415);assert.equal((await upload(member,shipped,png(),'image/jpeg')).status,415)
  assert.equal((await upload(member,shipped,png(700001))).status,413);assert.equal((await upload('',shipped)).status,401);assert.equal((await upload(other,shipped)).status,404)
  const photo=await (await upload(member,shipped)).json()
  assert.deepEqual([photo.name,photo.size],['crack.png',508])
  await request(member,{...swap,attachments:[photo.id,'missing']},{status:404});await request(other,{...swap,attachments:[photo.id]},{status:404})
  const accepted=(await request(member,{...swap,attachments:[photo.id]},{status:201})).case
  assert.deepEqual(accepted.attachments.map(a=>a.id),[photo.id]);await request(member,{...swap,lines:[{...swap.lines[0],quantity:2}],attachments:[photo.id]},{status:404})
  const read=async(as,headers={})=>h.request('/api/stall/returns/attachments/'+photo.id,{as,headers})
  for(const [as,status] of [[member,200],[h.cookie,200],[other,404],['',401]]) assert.equal((await read(as)).status,status)
  const photoRead=await read(member);assert.equal(photoRead.headers.get('content-type'),'image/png');assert.equal(photoRead.headers.get('x-content-type-options'),'nosniff');assert.deepEqual(Buffer.from(await photoRead.arrayBuffer()),png(500))
  assert.equal((await read('',{authorization:`Bearer ${grant.token}`})).status,401)
  const doomed=(await request(member,{...swap,lines:[{...swap.lines[0],quantity:2,reason:'changed_mind'}]},{status:201})).case
  assert.equal((await pier.api('/api/pier/state')).orders.length,reservedOrders,'requests reserve no replacement stock')
  // A guest link opens one order only and reaches the same eligibility and request doors.
  const link=await h.api('/api/stall/account/guest-order-link',{orderId:shipped},{as:member}),guest={'x-stall-order-token':link.token}
  assert.equal((await eligibility('',shipped,{headers:guest})).lines[0].remaining,2);assert.equal((await read('',guest)).status,200);assert.equal((await read('',{'x-stall-order-token':(await h.api('/api/stall/account/guest-order-link',{orderId:old},{as:member})).token})).status,404)
  await eligibility('',old,{headers:guest,status:404})
  await request('',{...body,orderId:old},{headers:guest,status:404})
  assert.equal((await request('',body,{headers:guest,status:200})).case.id,first.case.id,'the same request from the private link is the same request')
  const guestCase=(await request('',{orderId:shipped,kind:'return',lines:[{sku:'MUG-BLUE',quantity:2,reason:'not_as_described'}]},{headers:guest,status:201})).case
  assert.deepEqual((await h.api('/api/stall/guest-order',undefined,{as:'',headers:guest})).returnCases.map(c=>c.id).sort(),[first.case.id,accepted.id,doomed.id,guestCase.id].sort())
  const cancelled=(await request(member,{orderId:unsent,kind:'cancellation'},{status:201})).case
  assert.deepEqual(await order(shipped),before);assert.equal(edge.pierCalls.length,writesBefore)
  // Staff see every case without a workflow rule; only a person who is owner or administrator decides.
  const queue=async()=>(await h.api('/api/stall/returns')).cases
  assert.deepEqual((await queue()).filter(c=>c.state==='requested').map(c=>c.id).sort(),[first.case.id,accepted.id,doomed.id,guestCase.id,cancelled.id].sort())
  await h.api('/api/stall/returns',undefined,{as:member,status:403})
  const revision=id=>queue().then(all=>all.find(c=>c.id===id).revision)
  const decide=async(id,decision,explanation,opts={})=>h.command('return.decide',{caseId:id,revision:opts.revision??await revision(id),decision,explanation},opts)
  await decide(first.case.id,'accept','Please return it',{as:member,status:403})
  await decide(first.case.id,'accept','Please return it',{as:'',headers:{authorization:`Bearer ${grant.token}`},status:403})
  await decide(first.case.id,'accept','',{status:400});await decide(first.case.id,'accept','Please return it',{revision:'stale',status:409})
  await decide(first.case.id,'accept','Cracked handle confirmed from your note; post it back within 14 days.')
  await decide(first.case.id,'refuse','Changed my mind',{status:409})
  await decide(guestCase.id,'refuse','The glaze shown matches the listing, so this is outside our policy.')
  // An answered request does not stand in the way of a later one for the same goods.
  const later=await request('',{orderId:shipped,kind:'return',lines:[{sku:'MUG-BLUE',quantity:2,reason:'defective'}],note:'Both leak'},{headers:guest,status:201})
  assert.notEqual(later.case.id,guestCase.id);await decide(later.case.id,'refuse','Please send a photo of the leak first.')
  await decide(cancelled.id,'accept','Not yet picked, so we will cancel it.')
  // The accepted exchange sets one replacement aside once; later stock loss refuses nothing already promised.
  const ordersBefore=(await pier.api('/api/pier/state')).orders.length
  // While the payment is back in Stripe and not recorded here, no replacement is set aside.
  const noted=value=>h.db.prepare("UPDATE st_orders SET value_json=json_patch(value_json,json(?)) WHERE id=?").bind(JSON.stringify({stripeRefunds:value}),shipped).run()
  await noted([{id:'re_elsewhere',amountCents:500,at:new Date().toISOString()}])
  assert.equal((await decide(accepted.id,'accept','Swapping for the large size.',{status:409})).error.code,'STRIPE_REFUND');await noted(null)
  const done=await decide(accepted.id,'accept','Swapping for the large size.')
  assert.equal(done.state,'accepted');assert.equal((await pier.api('/api/pier/state')).orders.length,ordersBefore+1)
  await decide(accepted.id,'accept','Again',{status:409});assert.equal((await pier.api('/api/pier/state')).orders.length,ordersBefore+1)
  await paid(['TOWEL-NAT'],[18],'synthetic-stall-1305@example.test')
  assert.deepEqual((await eligibility(member,shipped)).lines[0].exchangeOptions,[])
  await request(member,swap,{status:409})
  assert.equal((await decide(doomed.id,'accept','Out of stock now',{status:409})).error.code,'EXCHANGE_STOCK')
  await decide(doomed.id,'refuse','The large size sold out; please request a return instead.')
  // Customers read the explanation and progress. Money, order, shipment and stock records stay untouched by decisions.
  const mine=(await h.api('/api/stall/account',undefined,{as:member})).returnCases,byId=id=>mine.find(c=>c.id===id)
  assert.deepEqual([byId(first.case.id).state,byId(accepted.id).state,byId(doomed.id).state,byId(guestCase.id).state,byId(cancelled.id).state],['accepted','accepted','refused','refused','accepted'])
  assert.match(byId(first.case.id).decision,/Cracked handle/);assert.ok(byId(first.case.id).progress.at(-1).text.includes('refund is decided only after the goods are received'))
  assert.equal(byId(accepted.id).replacementReserved,true);assert.equal(byId(doomed.id).replacementReserved,false)
  assert.ok(!JSON.stringify(mine).includes('decidedBy'));assert.deepEqual((await h.api('/api/stall/account',undefined,{as:other})).returnCases,[])
  const final=await order(shipped);assert.deepEqual([final.refunds,final.status,final.payment],[before.refunds,before.status,before.payment]);assert.equal(edge.refunds.size,0)
  const exported=(await h.api('/api/stall/exports/records')).returns
  assert.deepEqual(exported.attachments.map(a=>[a.id,a.caseId,a.size]),[[photo.id,accepted.id,508]]);assert.ok(!JSON.stringify(exported).includes(png(500).toString('base64')))
  assert.equal(exported.cases.length,6);assert.equal(exported.policy.revision!==saved.revision,false)
  // Cases and decisions travel with the business; erasure removes them.
  const saved2=await archive(h);destination=await installation({bindings:{...pier.bindings,STRIPE_SECRET_KEY:'synthetic-stall-1301',STRIPE_WEBHOOK_SECRET:secret},outboundService:edge.handle});await restore(destination,saved2)
  assert.deepEqual((await destination.api('/api/stall/returns')).cases.map(c=>[c.id,c.state,c.decision]),(await queue()).map(c=>[c.id,c.state,c.decision]))
  // An accepted cancellation no longer ships. Its whole refund settles the order, so the customer can be erased.
  const canceled=await order(unsent),refund=body=>h.command('refund.prepare',{orderId:unsent,revision:canceled.revision,reason:'Canceled',...body},body.kind?{status:409}:{})
  assert.equal((await h.command('shipment.prepare',{orderId:unsent,revision:canceled.revision,reference:'synthetic-stall-1311'},{status:409})).error.code,'CANCELLATION_ACCEPTED')
  await refund({kind:'cancellation'})
  assert.equal((await h.command('customer.erase',{email:ana,confirm:'ERASE'},{status:409})).error.code,'PENDING_EFFECT')
  const prepared=await refund({caseId:cancelled.id});assert.equal(prepared.refunds[0].amountCents,canceled.totalCents)
  assert.equal((await h.command('refund.approve',{orderId:unsent,revision:prepared.revision})).refunds[0].status,'succeeded')
  await h.command('customer.erase',{email:ana,confirm:'ERASE'})
  assert.equal((await queue()).length,0);assert.equal((await h.db.prepare('SELECT count(*) AS n FROM st_return_events').first()).n,0);assert.equal((await h.db.prepare('SELECT count(*) AS n FROM st_return_files').first()).n,0)
 } finally { await destination?.close();await h.close();await pier.close() }
})

test('RETURN-002: inspected quantities produce one reconciled refund on the shopper’s case',async()=>{
 const edge=stripeEdge(),h=await installation({bindings:{STRIPE_SECRET_KEY:'synthetic-stall-1401'},outboundService:edge.handle})
 let destination
 try {
  const email='synthetic-stall-1402@example.test',shopper=await h.signIn(email),other=await h.signIn('synthetic-stall-1403@example.test')
  const sku='MUG-BLUE',unitCents=2450,at=new Date().toISOString()
  // Start at the paid and dispatched boundary so this case needs no stock provider.
  async function shippedOrder(quantity=2,source='stripe') {
   const id=randomUUID(),revision=randomUUID()
   let payment={source:'staff',paidAt:at}
   if(source==='stripe') {
    const session={id:'cs_test_'+randomUUID().replaceAll('-',''),amount_total:quantity*unitCents}
    edge.sessions.set(session.id,session);edge.pay(session.id)
    payment={sessionId:session.id,intentId:session.payment_intent,paidAt:at}
   }
   const order={id,revision,customerEmail:email,createdAt:at,checkoutKey:randomUUID(),status:'shipped',currency:'usd',totalCents:quantity*unitCents,
    lines:[{sku,quantity,name:'Blue ceramic mug',unitCents,itemId:'mug'}],refunds:[],
    shipment:{status:'shipped',dispatches:[{shippedAt:at,tracking:[]}]},payment}
   await h.db.prepare('INSERT INTO st_orders(id,value_json,revision) VALUES(?,?,?)').bind(id,JSON.stringify(order),revision).run()
   return order
  }
  const order=await shippedOrder(3),foreignOrder=await shippedOrder()
  const cases=async()=>(await h.api('/api/stall/returns')).cases
  const staffCase=async id=>(await cases()).find(item=>item.id===id)
  await h.command('return.policy.save',{revision:null,windowDays:30,condition:'Unused',returnShipping:'Shop pays return postage'})
  const request=async (id,quantity)=>(await h.api('/api/stall/returns/requests',{orderId:id,kind:'return',lines:[{sku,quantity,reason:'changed_mind'}]},{as:shopper,status:201})).case
  const {id}=await request(order.id,2)
  const resellable={sku,quantity:1,condition:'resellable',disposition:'restock',approved:true}
  const damaged={sku,quantity:1,condition:'damaged',disposition:'quarantine',approved:false}
  const inspect={caseId:id,revision:(await staffCase(id)).revision,groups:[resellable,damaged]}
  assert.equal((await h.command('return.inspect',inspect,{status:409})).error.code,'RETURN_STATE')
  // The accepted request puts the customer's mail on the order, so the order has a new revision.
  const accept=async(item,bought)=>{
   await h.command('return.decide',{caseId:item.id,revision:item.revision,decision:'accept',explanation:'Please send the goods back for inspection.'})
   assert.notEqual((await staffCase(item.id)).orderRevision,bought.revision)
   bought.revision=(await staffCase(item.id)).orderRevision
  }
  const mails=()=>h.messages.filter(message=>/^Your (return|refund|order)/.test(message.subject)).map(message=>[message.to[0],message.subject,message.text])
  await accept(await staffCase(id),order)
  const day=new Intl.DateTimeFormat('en-US',{dateStyle:'long',timeZone:'America/Chicago'}).format(new Date()),help=bought=>`\n\nOrder: ${bought.id.slice(0,8)}\nSee it, or ask to cancel, return or exchange: ${h.origin}/order\nQuestions? Write to us: ${h.origin}/shop/contact`
  assert.deepEqual(mails(),[[email,'Your return is accepted',`The shop accepted your return on ${day}.\n\n2 × Blue ceramic mug\n\nYou paid for these items: $49.00\nSend the items back as the return policy describes. The shop decides about the refund once it has received and checked them.\nReturn shipping: Shop pays return postage\n\nThe shop says: Please send the goods back for inspection.${help(order)}`]])
  inspect.revision=(await staffCase(id)).revision
  const prepare={caseId:id,orderId:order.id,revision:order.revision,reason:'One received mug approved after inspection.'}
  assert.equal((await h.command('refund.prepare',prepare,{status:409})).error.code,'RETURN_INSPECTION')
  await h.command('return.inspect',inspect,{as:shopper,status:403})
  await h.command('return.inspect',{...inspect,revision:'stale'},{status:409})
  await h.command('return.inspect',{...inspect,groups:[resellable,{...damaged,quantity:2}]},{status:400})
  await h.command('return.inspect',{...inspect,groups:[resellable,{...damaged,disposition:'restock'}]},{status:400})
  const [first,repeat]=await Promise.all([h.command('return.inspect',inspect),h.command('return.inspect',{...inspect,groups:[damaged,resellable]})])
  assert.deepEqual(first,repeat)
  assert.deepEqual(first.inspection.groups,[damaged,resellable])
  assert.equal((await h.command('return.inspect',{...inspect,groups:[resellable,{...damaged,approved:true}]},{status:409})).error.code,'RETURN_RECORDED')
  const receipt=(await h.api('/api/stall/returns')).receipts.filter(r=>r.request_id===id)
  assert.deepEqual(receipt.map(r=>[r.id,r.lines,r.inspection.groups]),[[first.receiptId,[{sku,quantity:2}],[damaged,resellable]]])
  assert.deepEqual((await staffCase(id)).inspection,first.inspection)

  const link=await h.api('/api/stall/account/guest-order-link',{orderId:order.id},{as:shopper})
  const accountCase=async()=>(await h.api('/api/stall/account',undefined,{as:shopper})).returnCases.find(item=>item.id===id)
  const guestCase=async()=>(await h.api('/api/stall/guest-order',undefined,{as:'',headers:{'x-stall-order-token':link.token}})).returnCases.find(item=>item.id===id)
  const inspected=await accountCase()
  assert.equal(inspected.inspectedAt,first.inspection.at)
  assert.equal(inspected.refund,null)
  assert.ok(!('inspection' in inspected),'staff observations stay private')
  await h.command('refund.prepare',{...prepare,lines:[{sku,quantity:2}]},{status:400})
  await h.command('refund.prepare',{...prepare,orderId:foreignOrder.id,revision:foreignOrder.revision},{status:404})
  await h.command('refund.prepare',{...prepare,revision:'stale'},{status:409})
  const [draft,draftReplay]=await Promise.all([h.command('refund.prepare',prepare),h.command('refund.prepare',prepare)])
  assert.deepEqual(draft,draftReplay)
  assert.equal(draft.refunds.length,1)
  const refund=draft.refunds[0]
  assert.deepEqual([refund.returnCaseId,refund.status,refund.amountCents,refund.lines],[id,'draft',unitCents,[{sku,quantity:1}]])
  assert.equal(edge.refunds.size,0)
  assert.equal((await guestCase()).refund,null)
  await h.command('refund.prepare',{orderId:order.id,revision:draft.revision,lines:[{sku,quantity:2}],reason:'Separate draft'},{status:409})
  const approval={orderId:order.id,revision:draft.revision,refundId:refund.id}
  await h.command('refund.approve',approval,{as:shopper,status:403})
  edge.loseNextRefundResponse()
  await h.command('refund.approve',approval,{status:503})
  assert.equal((await accountCase()).refund,null,'an uncertain provider response is not confirmation')
  const pendingCase=await staffCase(id)
  assert.equal(pendingCase.linkedRefund.status,'pending')
  assert.equal((await h.command('refund.prepare',{...prepare,revision:pendingCase.orderRevision,retryRefundId:refund.id},{status:409})).error.code,'RETURN_REFUND_RETRY')
  const confirmed=await h.command('refund.approve',approval)
  assert.deepEqual(await h.command('refund.approve',approval),confirmed)
  assert.deepEqual(await h.command('refund.prepare',prepare),confirmed)
  assert.deepEqual(await h.command('return.inspect',inspect),first)
  assert.deepEqual(confirmed.refunds.map(r=>[r.id,r.status]),[[refund.id,'succeeded']])
  assert.deepEqual([...edge.refunds.values()].map(r=>r.amount),[unitCents])
  // One mail once the money went back, with the amount and the day. The reason is the staff's own note.
  assert.deepEqual(mails().slice(1),[[email,'Your refund',`$24.50 was refunded on ${day}.\n\n1 × Blue ceramic mug\n\nIt goes back to the way you paid. Your bank may take 5 to 10 days to show it.${help(order)}`]])
  assert.equal((await accountCase()).progress.at(-1).text,'Refunded: $24.50.')
  assert.equal(edge.calls.filter(call=>call.method==='POST'&&call.path==='/v1/refunds').length,1)
  const outcome={status:'succeeded',amountCents:unitCents,source:'stripe',lines:[{sku,quantity:1}]}
  assert.deepEqual((await accountCase()).refund,outcome)
  assert.deepEqual((await guestCase()).refund,outcome)
  const eligibility=await h.api('/api/stall/returns/eligibility?orderId='+order.id,undefined,{as:shopper})
  assert.equal(eligibility.lines[0].remaining,1,'the linked refund and its case count the same unit once')
  assert.deepEqual((await h.api('/api/stall/account',undefined,{as:other})).returnCases,[])
  assert.deepEqual(edge.pierCalls,[])

  const otherCase=await request(foreignOrder.id,1)
  await accept(await staffCase(otherCase.id),foreignOrder)
  const legacy=await h.api('/api/stall/returns',{requestId:otherCase.id,orderRevision:foreignOrder.revision,lines:[{sku,quantity:1}]},{status:201})
  const inspectedLegacy=await h.command('return.inspect',{caseId:otherCase.id,revision:(await staffCase(otherCase.id)).revision,groups:[damaged]})
  assert.equal(inspectedLegacy.receiptId,legacy.id)
  assert.equal((await h.command('refund.prepare',{...prepare,caseId:otherCase.id,orderId:foreignOrder.id,revision:foreignOrder.revision},{status:409})).error.code,'RETURN_INSPECTION')

  const retryOrder=await shippedOrder(1),retryCase=await request(retryOrder.id,1)
  await accept(await staffCase(retryCase.id),retryOrder)
  await h.command('return.inspect',{caseId:retryCase.id,revision:(await staffCase(retryCase.id)).revision,groups:[resellable]})
  const standalone=await h.command('refund.prepare',{orderId:retryOrder.id,revision:retryOrder.revision,lines:[{sku,quantity:1}],reason:'Standalone refund draft.'})
  const initial={...prepare,caseId:retryCase.id,orderId:retryOrder.id,revision:standalone.revision}
  assert.equal((await h.command('refund.prepare',{...initial,revision:retryOrder.revision},{status:409})).error.code,'CHANGED')
  const initialDraft=await h.command('refund.prepare',initial),failedId=initialDraft.refunds[0].id
  assert.deepEqual(initialDraft.refunds.map(r=>r.returnCaseId),[retryCase.id],'a case refund replaces an unapproved standalone draft')
  await h.command('refund.approve',{orderId:retryOrder.id,revision:standalone.revision,refundId:standalone.refunds[0].id},{status:409})
  edge.failNextRefund()
  const failed=await h.command('refund.approve',{orderId:retryOrder.id,revision:initialDraft.revision,refundId:failedId})
  assert.equal(failed.refunds[0].status,'failed')
  const shopperRetryCase=async()=>(await h.api('/api/stall/account',undefined,{as:shopper})).returnCases.find(item=>item.id===retryCase.id)
  assert.equal((await shopperRetryCase()).refund,null)
  assert.deepEqual(await h.command('refund.prepare',initial),failed,'replay of the original preparation does not retry a failure')
  const retry={...initial,revision:failed.revision,retryRefundId:failedId,reason:'Retry after confirmed failure.'}
  await h.command('refund.prepare',{orderId:retryOrder.id,revision:failed.revision,retryRefundId:failedId,lines:[{sku,quantity:1}],reason:retry.reason},{status:400})
  await h.command('refund.prepare',{...retry,retryRefundId:refund.id},{status:409})
  await h.command('refund.prepare',{...retry,revision:initialDraft.revision},{status:409})
  const [replacement,replacementReplay]=await Promise.all([h.command('refund.prepare',retry),h.command('refund.prepare',retry)])
  assert.deepEqual(replacement,replacementReplay)
  const replacementId=replacement.refunds[1].id
  const replacementApproval={orderId:retryOrder.id,revision:replacement.revision,refundId:replacementId}
  const resolved=await h.command('refund.approve',replacementApproval)
  assert.deepEqual(await h.command('refund.approve',replacementApproval),resolved)
  assert.deepEqual(await h.command('refund.prepare',retry),resolved)
  assert.deepEqual(resolved.refunds.map(r=>[r.id,r.returnCaseId,r.status,r.amountCents]),[
   [failedId,retryCase.id,'failed',unitCents],[replacementId,retryCase.id,'succeeded',unitCents],
  ])
  assert.equal((await staffCase(retryCase.id)).linkedRefund.id,replacementId)
  assert.deepEqual((await shopperRetryCase()).refund,outcome)
  assert.deepEqual([...edge.refunds.values()].filter(r=>r.payment_intent===retryOrder.payment.intentId).map(r=>[r.status,r.amount]),[
   ['failed',unitCents],['succeeded',unitCents],
  ])

  assert.equal((await h.api('/api/stall/returns')).receipts.length,3,'each case retains one receipt')
  const exported=await h.api('/api/stall/exports/records')
  assert.deepEqual(exported.returns.receipts.find(r=>r.id===first.receiptId).inspection,first.inspection)
  assert.equal(exported.orders.find(o=>o.id===order.id).refunds[0].returnCaseId,id)
  const csv=await h.request('/api/stall/exports/refunds')
  assert.equal(csv.status,200)
  const [header,...refundRows]=(await csv.text()).trim().split(/\r?\n/)
  assert.ok(header.includes('returnCaseId'))
  assert.ok(refundRows.find(row=>row.includes(refund.id))?.includes(id))
  destination=await installation()
  await destination.command('return.inspect',inspect,{status:404})
  await destination.command('refund.prepare',prepare,{status:404})
  await restore(destination,await archive(h))
  const restoredCases=(await destination.api('/api/stall/returns')).cases
  const restored=restoredCases.find(item=>item.id===id)
  assert.deepEqual(restored.inspection,first.inspection)
  assert.equal(restored.linkedRefund.id,refund.id)
  assert.equal(restoredCases.find(item=>item.id===retryCase.id).linkedRefund.id,replacementId)
  const restoredRecords=await destination.api('/api/stall/exports/records')
  assert.deepEqual(restoredRecords.returns.receipts,exported.returns.receipts)
  assert.deepEqual(restoredRecords.orders.find(o=>o.id===retryOrder.id).refunds,exported.orders.find(o=>o.id===retryOrder.id).refunds)
  await destination.api('/api/stall/guest-order',undefined,{as:'',headers:{'x-stall-order-token':link.token},status:404})
  const restoredShopper=await destination.signIn(email)
  const restoredAccount=await destination.api('/api/stall/account',undefined,{as:restoredShopper})
  assert.deepEqual(restoredAccount.returnCases.find(item=>item.id===id).refund,outcome)

  const manual=await shippedOrder(1,'staff')
  const manualCase=await request(manual.id,1)
  await accept(await staffCase(manualCase.id),manual)
  await h.command('return.inspect',{caseId:manualCase.id,revision:(await staffCase(manualCase.id)).revision,groups:[resellable]})
  const manualDraft=await h.command('refund.prepare',{...prepare,caseId:manualCase.id,orderId:manual.id,revision:manual.revision})
  const stripeCalls=edge.calls.length
  const manualRefund=await h.command('refund.approve',{orderId:manual.id,revision:manualDraft.revision,refundId:manualDraft.refunds[0].id})
  assert.equal(edge.calls.length,stripeCalls)
  assert.equal(manualRefund.refunds[0].label,'Refund recorded by staff; Stall moved no money')
  const manualOutcome=(await h.api('/api/stall/account',undefined,{as:shopper})).returnCases.find(item=>item.id===manualCase.id)
  assert.deepEqual(manualOutcome.refund,{...outcome,source:'staff'})
 }finally{await destination?.close();await h.close()}
})
