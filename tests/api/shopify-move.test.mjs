import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { performance } from 'node:perf_hooks'
import { installation } from './harness.mjs'
import { pierInstallation } from './pier.mjs'

const base='/api/stall/imports'
const pathFor=kind=>'/api/stall/customers/shopify/'+kind
const shop='alder-ampersand.example.com'
const read=kind=>readFile(new URL('../../fixtures/shopify-admin/'+kind+'_export_1.csv',import.meta.url),'utf8')
const triples=counts=>Object.fromEntries(Object.entries(counts).map(([kind,row])=>[kind,[row.input,row.carried,row.reportedNotCarried]]))
const allProductCounts={products:[500,497,3],variants:[501,498,3],images:[3,0,3],published:[474,0,474]}
const allCustomerCounts={customers:[2000,1997,3],addresses:[4,3,1],emailConsent:[2000,1997,3],smsConsent:[2000,1997,3],whatsappConsent:[1,0,1]}
const allOrderCounts={orders:[5000,4998,2],orderLines:[5050,5048,2],refundTotals:[1,1,0],fulfillments:[2,1,1]}

async function products(h,csv) {
 const input={csv,namespace:shop,sourceCurrency:'USD'}
 const review=await h.api(base+'/preview',input)
 const excludedRows=review.shopify.rows.filter(row=>row.reason).map(row=>row.row)
 let job=review.existingJob
 while (!job || job.state==='queued' || job.state==='applying') {
  const next=await h.api(base+'/apply',{...input,fingerprint:review.fingerprint,excludedRows})
  assert.ok(!job || next.checkpoint>job.checkpoint)
  job=next
 }
 assert.equal(job.state,'completed')
 const receipt=await h.api(base+'/preview',input)
 return {job,review,receipt:receipt.shopify}
}
async function people(h,kind,csv) {
 const input={csv,source:shop}
 const review=await h.api(pathFor(kind)+'/preview',input)
 return h.api(pathFor(kind)+'/apply',{...input,fingerprint:review.fingerprint,confirmed:true})
}
async function tally(h) {
 const {results}=await h.db.prepare(`SELECT (SELECT COUNT(*) FROM st_products) AS products,
  (SELECT SUM(COALESCE(json_array_length(json_extract(value_json,'$.details.variants')),1)) FROM st_products) AS variants,
  (SELECT COUNT(*) FROM st_customers) AS customers,(SELECT COUNT(*) FROM st_customer_addresses) AS addresses,
  (SELECT COUNT(*) FROM st_customer_consents WHERE channel='email') AS emailConsent,
  (SELECT COUNT(*) FROM st_customer_consents WHERE channel='sms') AS smsConsent,
  (SELECT COUNT(*) FROM st_customer_order_history) AS orders,
  (SELECT SUM(json_array_length(value_json,'$.lines')) FROM st_customer_order_history) AS orderLines,
  (SELECT SUM(json_array_length(value_json,'$.refunds')) FROM st_customer_order_history) AS refundTotals,
  (SELECT COUNT(*) FROM st_customer_order_history WHERE json_type(value_json,'$.shipment')='object') AS fulfillments,
  (SELECT COUNT(*) FROM oa_operators) AS operators,
  (SELECT COUNT(*) FROM st_orders) AS liveOrders,(SELECT COUNT(*) FROM st_audit) AS audit`).all()
 return results[0]
}

test('Shopify admin CSV move reconciles a mid-sized shop, preserves visible facts and writes nothing on replay', {timeout:180_000}, async t=>{
 const h=await installation()
 t.after(()=>h.close())
 const buyer=await h.signIn('buyer-0001@example.com'), another=await h.signIn('buyer-0002@example.com')
 const initial=await tally(h), mail=h.messages.length
 const [productCsv,customerCsv,orderCsv]=await Promise.all(['products','customers','orders'].map(read))
 const start=performance.now()
 const [catalogue,customers,orders]=await Promise.all([
  products(h,productCsv), people(h,'customers',customerCsv), people(h,'orders',orderCsv),
 ])
 t.diagnostic('Reviewed and applied three original CSVs in '+Math.round(performance.now()-start)+' ms')
 assert.deepEqual(triples(catalogue.receipt.counts),allProductCounts)
 assert.deepEqual(triples(customers.counts),allCustomerCounts)
 assert.deepEqual(triples(orders.counts),allOrderCounts)
 for(const receipt of [catalogue.receipt,customers,orders])
  for(const row of receipt.rows.filter(row=>row.state==='excluded'||row.reason)) assert.ok(row.reason)
 assert.ok(catalogue.receipt.rows.find(row=>row.id==='stoneware-001').fields.some(field=>field.field==='media'))
 assert.ok(customers.findings.some(row=>row.fields.includes('note')&&/2,000/.test(row.reason)))
 assert.ok(orders.findings.some(row=>row.fields.includes('lineitem sku')&&/no SKU/.test(row.reason)))

 const stored=await tally(h)
 const {operators:_,liveOrders:__,audit:___,...business}=stored
 assert.deepEqual(business,Object.fromEntries(Object.entries({...allProductCounts,...allCustomerCounts,...allOrderCounts})
  .filter(([,counts])=>counts[1]>0).map(([kind,counts])=>[kind,counts[1]])))
 assert.equal(stored.operators,initial.operators)
 assert.equal(stored.liveOrders,0)
 assert.equal(h.messages.length,mail,'No message was queued or sent by move-in')

 const owner=await h.api('/api/stall/state')
 const tasse=owner.products.find(row=>row.id==='AA-0001').value, archived=owner.products.find(row=>row.id==='AA-0002').value
 assert.deepEqual({sku:tasse.sku,handle:tasse.details.handle,name:tasse.name,active:tasse.active,price:tasse.unitCents,
  variants:tasse.details.variants.map(({sku,options,unitCents,compareAtCents})=>[sku,options.Glaze,unitCents,compareAtCents]),
  seo:tasse.details.seo}, {sku:'AA-0001',handle:'stoneware-001',name:'Tasse “Éclipse” 月',active:false,price:2450,
  variants:[['AA-0001','Nuit',2450,3000],['AA-0001-SNOW','Neige',2600,3200]],
  seo:{title:'Tasse Éclipse',description:'Stoneware glazed in Québec'}})
 assert.equal(tasse.description,'Glacé, “bleu” & blanc.\n\n'+'Fait à la main à Québec. '.repeat(75)+'Atelier')
 assert.deepEqual(archived,{sku:'AA-0002',name:'Glazed stoneware 002',description:'Hand glazed & kiln fired.',
  unitCents:2450,active:false,archived:true,details:{handle:'stoneware-002',categories:['Home & Garden > Kitchen & Dining','Tableware'],
   tags:['stoneware','small-batch'],compareAtCents:3000,costCents:800,weightGrams:380}})
 assert.deepEqual(tasse.details.variants.map(({costCents,weightGrams})=>[costCents,weightGrams]),[[800,380],[825,390]])
 const publicCatalog=await h.api('/api/stall/discover?q=%C3%89clipse',undefined,{as:''})
 assert.equal(publicCatalog.total,0)

 const directory=await h.api('/api/stall/customers')
 const profile=directory.customers.find(row=>row.emails.includes('buyer-0001@example.com'))
 const address={name:'Zoë 林–Díaz',line1:'17 Imaginary Lane',line2:'Étage 2',city:'Montréal',state:'QC',postal_code:'H2Y 1C6',country:'CA'}
 assert.equal(profile.name,address.name)
 assert.deepEqual(profile.tags,['retail','returning'])
 assert.equal(profile.notes[0].text,'Gift wrap, “no receipt”.\nPrefers paper packing.')
 assert.deepEqual(profile.addresses[0].address,address)

 const account=await h.api('/api/stall/account',undefined,{as:buyer})
 assert.deepEqual(account.addresses[0].address,address)
 const consent=await h.api('/api/stall/account/consent',undefined,{as:buyer})
 assert.equal(consent.emailMarketing,true)
 assert.equal(consent.smsMarketing,true)
 assert.ok(consent.history.every(row=>row.proof.source==='Shopify Customers CSV'&&!('at' in row.proof)))
 const nonSubscriber=await h.api('/api/stall/account/consent',undefined,{as:another})
 assert.equal(nonSubscriber.emailMarketing,false)
 assert.equal(nonSubscriber.smsMarketing,false)

 const order=account.orders.find(row=>row.source.recordId==='7600000000001')
 const {id:orderId,...fields}=order
 assert.deepEqual(fields,{
  createdAt:'2026-11-01T05:30:00.000Z',status:'partially_refunded',totalCents:4375,currency:'usd',paid:true,
  lines:[{sku:'AA-0001',name:'Tasse “Éclipse” 月 - Nuit',quantity:1,unitCents:2450},{sku:'AA-0003',name:'Gift sleeve, “kraft”',quantity:2,unitCents:900}],
  shippingCents:425,taxCents:200,discountCents:500,shippingDetails:{name:address.name,address},
  refunds:[{id:'7600000000001:refund-total',status:'succeeded',amountCents:600,lines:[]}],
  shipment:{status:'shipped',dispatches:[{shippedAt:'2026-11-01T06:30:00.000Z',deliveryStatus:'fulfilled',tracking:[{}]}]},
  source:{system:'shopify:'+shop,recordId:'7600000000001',displayId:'#AA-1001',financialStatus:'partially_refunded',fulfillmentStatus:'fulfilled',paidAt:'2026-11-01T05:35:00.000Z'},imported:true,
 })
 assert.deepEqual((await h.api('/api/stall/account/orders/'+orderId,undefined,{as:buyer})).order,order)
 await h.api('/api/stall/account/orders/'+orderId,undefined,{as:another,status:404})
 const retired=(await h.api('/api/stall/account',undefined,{as:another})).orders.find(row=>row.source.recordId==='7600000000002')
 assert.equal(retired.status,'cancelled')
 assert.equal(retired.paid,false)
 assert.equal(retired.source.cancelledAt,'2026-11-01T06:30:00.000Z')
 assert.deepEqual(retired.lines,[{sku:'',name:'Retired piece — winter 2022',quantity:1,unitCents:2450}])
 assert.equal(retired.totalCents,3075)
 const ownerOrders=(await h.api('/api/stall/customers/history?customerId='+encodeURIComponent(profile.id))).orders
 assert.ok(ownerOrders.some(entry=>entry.order.id===orderId))
 assert.deepEqual(ownerOrders.find(entry=>entry.order.id===orderId).order,order)

 const replay=await Promise.all([products(h,productCsv),people(h,'customers',customerCsv),people(h,'orders',orderCsv)])
 assert.equal(replay[0].job.id,catalogue.job.id)
 assert.equal(replay[1].fingerprint,customers.fingerprint)
 assert.equal(replay[2].fingerprint,orders.fingerprint)
 const exact=await h.api(pathFor('customers')+'/apply',{csv:customerCsv,source:shop,fingerprint:customers.fingerprint,confirmed:true})
 assert.ok(Object.values(exact.counts).every(row=>row.created===0))
 assert.ok(Object.values(replay[1].counts).every(row=>row.created===0))
 assert.ok(Object.values(replay[2].counts).every(row=>row.created===0))
 assert.deepEqual(await tally(h),stored)
 assert.equal(h.messages.length,mail)
 const [customerPreview,orderPreview]=await Promise.all([customerCsv,orderCsv].map((csv,index)=>
  h.api(pathFor(index?'orders':'customers')+'/preview',{csv,source:shop},{as:'',status:401})))
 assert.ok(customerPreview.error&&orderPreview.error)
 await h.api(pathFor('customers')+'/preview',{csv:customerCsv,source:shop},{as:buyer,status:403})
 await h.api(pathFor('orders')+'/preview',{csv:orderCsv,source:shop},{headers:{origin:'https://foreign.example.com'},status:403})
 const before=await tally(h)
 const changed=await h.api(pathFor('customers')+'/apply',{csv:customerCsv.replace('Zoë','Zoe'),source:shop,fingerprint:customers.fingerprint,confirmed:true},{status:409})
 assert.equal(changed.error.code,'REVIEW_CHANGED')
 assert.deepEqual(await tally(h),before)
 await h.command('customer.erase',{email:'buyer-0001@example.com',confirm:'ERASE'})
 for (const [kind,csv,id] of [['customers',customerCsv,'8600000000001'],['orders',orderCsv,'7600000000001']]) {
  const afterErasure=await people(h,kind,csv)
  assert.ok(afterErasure.rows.filter(row=>row.id===id).every(row=>row.state==='excluded'&&/erased/.test(row.reason)))
  assert.ok(Object.values(afterErasure.counts).every(row=>row.created===0))
 }
 assert.equal((await h.api('/api/stall/account',undefined,{as:buyer})).orders.length,0)
 assert.equal((await h.api('/api/stall/account/consent',undefined,{as:buyer})).emailMarketing,false)
 assert.equal(h.messages.length,mail)
})

test('Shopify admin product staging stays reversible and the storefront uses normally approved Pier stock', {timeout:30_000}, async t=>{
 const pier=await pierInstallation()
 t.after(()=>pier.close())
 const h=await installation({bindings:pier.bindings,outboundService:pier.forward})
 t.after(()=>h.close())
 const csv='Title,URL handle,Description,Status,SKU,Price,Published on online store\n'+
  'Tasse Éclipse,shopify-mug,<p>Lune &amp; argile.</p>,active,MUG-BLUE,24.50,true\n'+
  'Archived napkin,old-napkin,Retired,archived,TOWEL-NAT,18.00,false\n'
 const {job}=await products(h,csv)
 const staged=(await h.api('/api/stall/state')).products.find(row=>row.id==='MUG-BLUE')
 const draft=await h.command('product.prepare',{...staged.value,active:true,revision:staged.revision})
 await h.command('product.approve',{sku:staged.id,revision:draft.revision})
 const result=await h.api('/api/stall/discover?q=%C3%89clipse',undefined,{as:''})
 assert.equal(result.total,1)
 assert.deepEqual(result.order,['MUG-BLUE'])
 const listing=(await h.api('/api/stall/catalogue',undefined,{as:''})).items[0]
 assert.equal(listing.name,'Tasse Éclipse')
 assert.equal(listing.description,'Lune & argile.')
 assert.equal(listing.unitCents,2450)
 let undo
 do { undo=await h.api(base+'/'+job.id+'/undo',{}) } while(undo.state==='undoing')
 assert.equal(undo.state,'undone')
 assert.deepEqual((await h.api('/api/stall/state')).products.map(row=>row.id),['MUG-BLUE'])
})
