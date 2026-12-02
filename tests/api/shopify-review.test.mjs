import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, readFile, writeFile, symlink, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { installation } from './harness.mjs'

const people = '/api/stall/customers/shopify/'
const catalog = '/api/stall/imports'
const mailbox = 'buyer@example.test'
const shop = 'review.myshopify.com'
const headers = 'Name,Id,Email,Created at,Financial Status,Fulfillment Status,Currency,Total,Refunded Amount,Lineitem name,Lineitem sku,Lineitem quantity,Lineitem price'
const order = (id, status, total, refund, email = mailbox) =>
 '#100,' + [id,email,'2024-01-01 12:00:00 +0000',status,'unfulfilled','USD',total,refund,'Cup','CUP',1,total].join(',')
const productHeader = 'Title,URL handle,Description,Status,SKU,Price,Published on online store'
const listing = 'Cup,cup,Ceramic,active,CUP,12.34,true'
const productCsv = productHeader + '\n' + listing

async function openShop(t) {
 const h = await installation()
 t.after(() => h.close())
 return h
}
async function importPeople(h, kind, csv) {
 const input = {csv,source:shop}
 const {fingerprint} = await h.api(people + kind + '/preview',input)
 return h.api(people + kind + '/apply',{...input,fingerprint,confirmed:true})
}

test('Shopify refunds reconcile with the financial status and the original cents', async t => {
 const h = await openShop(t)
 const csv = [headers, ...[
  ['1','refunded','10.00','0.00'], ['2','refunded','10.00','3.00'],
  ['3','partially_refunded','10.00',''], ['4','partially_refunded','10.00','10.00'],
  ['5','refunded','10.00','10.00'], ['6','partially_refunded','10.00','0.01'],
 ].map(([id,...rest]) => order(id,...rest).replace('#100','#'+id))].join('\n')
 const receipt = await importPeople(h,'orders',csv)
 assert.deepEqual(receipt.rows.filter(r=>r.kind==='orders').map(r=>r.state),
  ['excluded','excluded','excluded','excluded','created','created'])
 const history = (await h.api('/api/stall/customers/history')).orders
 assert.equal(history.reduce((n,r)=>n+r.order.totalCents,0),2000)
 assert.equal(history.reduce((n,r)=>n+r.order.refunds[0].amountCents,0),1001)
})

test('two order IDs sharing a display name retain their lines, refunds and separate mailboxes', async t => {
 const h = await openShop(t)
 const csv = [headers,order('501','refunded','1.10','1.10'),order('502','paid','7.20','0.00','second@example.test')].join('\n')
 const receipt = await importPeople(h,'orders',csv)
 assert.deepEqual(receipt.rows.filter(r=>r.kind==='orders').map(r=>[r.id,r.state]),[['501','created'],['502','created']])
 const orders=(await h.api('/api/stall/customers/history')).orders
 assert.deepEqual(orders.map(r=>[r.order.source.recordId,r.email,r.order.totalCents]).sort(),[['501',mailbox,110],['502','second@example.test',720]])
})

test('Shopify withdrawals retain native channel suppression across another consent import', async t => {
 const h = await openShop(t)
 const as = await h.signIn(mailbox)
 const csv = 'First Name,Last Name,Email,Accepts Email Marketing,Accepts SMS Marketing\nBuyer,One,'+mailbox+',no,no'
 await importPeople(h,'customers',csv)
 await h.api('/api/stall/customers/consent/import',{rows:['email','sms'].map(channel=>({
  email:mailbox,channel,status:'subscribed',proof:{source:'old ledger',reference:'42',at:'2018-01-01T00:00:00Z'},
 }))})
 const state = await h.api('/api/stall/account/consent',undefined,{as})
 assert.deepEqual([state.emailMarketing,state.smsMarketing],[false,false])
})

test('Shopify import applies the CUSTOMER-002 dated-proof rule to affirmative choices', async t => {
 const h = await openShop(t)
 const as = await h.signIn(mailbox)
 const csv = 'First Name,Last Name,Email,Accepts Email Marketing,Accepts SMS Marketing\nBuyer,One,'+mailbox+',yes,yes'
 await importPeople(h,'customers',csv)
 const state = await h.api('/api/stall/account/consent',undefined,{as})
 assert.deepEqual([state.emailMarketing,state.smsMarketing],[false,false])
})

test('Shopify pricing requires the store currency before applying unitless product prices', async t => {
 const h = await openShop(t)
 const input = {csv:productCsv,namespace:shop}
 const {fingerprint} = await h.api(catalog+'/preview',input)
 for (const sourceCurrency of ['CAD',undefined]) {
  const response = await h.request(catalog+'/apply',{method:'POST',body:{...input,fingerprint,sourceCurrency}})
  assert.equal(response.status,409)
 }
 assert.deepEqual((await h.api('/api/stall/state')).products,[])
 const job = await h.api(catalog+'/apply',{...input,fingerprint,sourceCurrency:'USD'})
 assert.equal(job.state,'completed')
 assert.equal((await h.api('/api/stall/state')).products[0].value.unitCents,1234)
})

test('every product header sharing an ambiguous handle gets a separate disposition', async t => {
 const h = await openShop(t)
 const csv = [productCsv,'Blue cup,cup,Stoneware,draft,BLUE,25.00,false'].join('\n')
 const {shopify} = await h.api(catalog+'/preview',{csv,namespace:shop})
 assert.deepEqual(shopify.rows.map(r=>[r.row,Boolean(r.reason)]),[[2,true],[3,true]])
 assert.deepEqual([shopify.counts.products.input,shopify.counts.products.reportedNotCarried],[2,2])
})

test('replay counts a removed imported product as missing and preserves native changes', async t => {
 const h = await openShop(t)
 const input = {csv:productCsv,namespace:shop}
 const {fingerprint} = await h.api(catalog+'/preview',input)
 await h.api(catalog+'/apply',{...input,fingerprint,sourceCurrency:'USD'})
 await h.db.prepare("DELETE FROM st_products WHERE id='CUP'").run()
 const receipt = (await h.api(catalog+'/preview',input)).shopify
 assert.deepEqual([receipt.counts.products.carried,receipt.counts.products.reportedNotCarried],[0,1])
 assert.ok(receipt.rows[0].reason)
 assert.deepEqual((await h.api('/api/stall/state')).products,[])
})

async function cli(t) {
 const dir = await mkdtemp(join(tmpdir(),'shopify-cli-'))
 t.after(()=>rm(dir,{recursive:true,force:true}))
 const csv = join(dir,'customers.csv'), session = join(dir,'session.json'), output = join(dir,'receipt.json')
 const server = createServer((req,res)=>{
  res.writeHead(200,{'content-type':'application/json'})
  res.end(JSON.stringify({fingerprint:'review',counts:{},rows:[]}))
 })
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
 t.after(()=>new Promise(resolve=>server.close(resolve)))
 const origin = 'http://127.0.0.1:'+server.address().port
 await writeFile(csv,'fixture data')
 await writeFile(session,JSON.stringify({origin,cookie:'fixture'}),{mode:0o600})
 const run = (extra=[])=>promisify(execFile)(process.execPath,['scripts/move-shopify.mjs','--source',shop,'--origin',origin,
  '--customers',csv,'--session-file',session,'--output',output,...extra])
 return {csv,session,output,run}
}

test('Shopify CLI errors keep malformed private input out of stderr', async t => {
 const {session,run} = await cli(t)
 await writeFile(session,'PRIVATE_FIXTURE_TEXT')
 await assert.rejects(run(),err=>Boolean(err.code) && !err.stderr.includes('PRIVATE'))
})

test('Shopify CLI writes a private receipt without following file aliases', async t => {
 const {csv,output,run} = await cli(t)
 await symlink(csv,output)
 try { await run() } catch (error) { assert.equal(error.code,1) }
 assert.equal(await readFile(csv,'utf8'),'fixture data')
 await rm(output)
 await writeFile(output,'old receipt',{mode:0o644})
 await run()
 assert.equal((await stat(output)).mode & 0o777,0o600)
 assert.equal(JSON.parse(await readFile(output,'utf8')).mode,'preview')
})

test('Shopify CLI refuses a null approval file instead of completing a preview', async t => {
 const {output,run} = await cli(t)
 const review = output+'.review'
 await writeFile(review,'null')
 await assert.rejects(run(['--apply-reviewed',review]))
 await assert.rejects(stat(output),{code:'ENOENT'})
})

test('Shopify import reserves every variant SKU against purchased lines',async t=>{
 const h = await openShop(t)
 const csv = productHeader+',Option1 name,Option1 value\n'+listing+',Color,Red\n,cup,,,OTHER,12.34,,,Blue'
 await h.db.prepare('INSERT INTO st_orders(id,value_json,revision) VALUES(?,?,?)')
  .bind('existing',JSON.stringify({lines:[{sku:'OTHER'}]}),'1').run()
 const {shopify} = await h.api(catalog+'/preview',{csv,namespace:shop})
 assert.deepEqual([shopify.counts.variants.input,shopify.counts.variants.reportedNotCarried],[2,2])
})

test('resuming a Shopify batch preserves a handle claimed by a new native listing',async t=>{
 const h = await openShop(t)
 const csv=[productHeader,...Array.from({length:11},(_,i)=>`Cup ${i},cup-${i},Ceramic,draft,MUG${i},1.00,false`)].join('\n')
 const input={csv,namespace:shop,sourceCurrency:'USD'}
 const {fingerprint}=await h.api(catalog+'/preview',input)
 const first=await h.api(catalog+'/apply',{...input,fingerprint})
 assert.equal(first.checkpoint,10)
 await h.api(catalog+'/apply',{...input,fingerprint,sourceCurrency:'CAD'},{status:409})
 await h.api(catalog+'/apply',{...input,fingerprint,sourceCurrency:undefined},{status:409})
 await h.db.prepare('INSERT INTO st_products(id,value_json,revision) VALUES(?,?,?)')
  .bind('Cup.10',JSON.stringify({sku:'Cup.10',name:'Another listing',unitCents:700,active:false}),'1').run()
 const response=await h.request(catalog+'/apply',{method:'POST',body:{...input,fingerprint}})
 assert.ok(response.status===409 || (await response.json()).state!=='completed')
 assert.equal(await h.db.prepare("SELECT id FROM st_products WHERE id='MUG10'").first(),null)
})

test('Shopify CLI transport errors keep private header contents out of stderr', async t => {
 const {session,run} = await cli(t)
 const data = JSON.parse(await readFile(session,'utf8'))
 await writeFile(session,JSON.stringify({...data,cookie:'PRIVATE\nFIXTURE'}))
 await assert.rejects(run(),error=>Boolean(error.code) && !error.stderr.includes('PRIVATE'))
})

test('Shopify approval fingerprints are installation-bound and customer imports require a native administrator', async t => {
 const h=await openShop(t), other=await openShop(t)
 const csv='First Name,Last Name,Email,Accepts Email Marketing\nBuyer,One,'+mailbox+',no'
 const input={csv,source:shop}
 const endpoint=people+'customers/'
 const {fingerprint}=await h.api(endpoint+'preview',input)
 const approved={...input,fingerprint,confirmed:true}
 await other.api(endpoint+'apply',approved,{status:409})
 assert.deepEqual((await other.api('/api/stall/customers')).customers,[])
 const buyer=await h.signIn(mailbox)
 const {token}=await h.api('/api/stall/agent-token',{})
 for(const actor of [{as:'',status:401},{as:buyer,status:403},{as:'',headers:{authorization:'Bearer '+token},status:403}]) {
  await h.api(endpoint+'apply',approved,actor)
  await h.api('/api/stall/customers/history',undefined,actor)
 }
 assert.deepEqual((await h.api('/api/stall/customers')).customers,[])
 const admin=await h.signIn('administrator@example.test','admin')
 const saved=await h.api(endpoint+'apply',approved,{as:admin})
 assert.equal(saved.counts.customers.created,1)
})

test('an invalid Shopify ID equal to its row label remains excluded',async t=>{
 const h=await openShop(t)
 const csv=[headers,order('row-2','paid','10.00','0.00')].join('\n')
 const receipt=await importPeople(h,'orders',csv)
 assert.deepEqual([receipt.counts.orders.created,receipt.counts.orders.reportedNotCarried],[0,1])
 assert.deepEqual((await h.api('/api/stall/customers/history')).orders,[])
})

test('a pre-review Shopify snapshot remains history without overriding verified consent',async t=>{
 const h=await openShop(t), as=await h.signIn(mailbox)
 await h.db.prepare(`INSERT INTO st_customer_consents VALUES(?,?,'email',1,'shopify_csv','shopify-export',?, ?,1)`)
  .bind('old-snapshot',mailbox,JSON.stringify({source:'Shopify Customers CSV',reference:'21',verification:'source_subscription_snapshot'}),'2025-01-01').run()
 const consent=await h.api('/api/stall/account/consent',undefined,{as})
 assert.equal(consent.history[0].subscribed,true)
 assert.equal(consent.emailMarketing,false)
})

test('reconciliation recognizes a previously proved subscription and preserves a later local withdrawal',async t=>{
 const h=await openShop(t), as=await h.signIn(mailbox)
 const csv='First Name,Last Name,Email,Accepts Email Marketing\nBuyer,One,'+mailbox+',yes'
 await importPeople(h,'customers',csv)
 await h.api('/api/stall/customers/consent/import',{rows:[{email:mailbox,channel:'email',status:'subscribed',
  proof:{reference:'signup-42',source:'original consent register',at:'2022-05-01T00:00:00Z'}}]})
 const recognized=await importPeople(h,'customers',csv)
 assert.equal(recognized.counts.emailConsent.already,1)
 assert.equal(recognized.counts.emailConsent.created,0)
 await h.api('/api/stall/account/consent',{emailMarketing:false,smsMarketing:false},{as})
 const withdrawn=await importPeople(h,'customers',csv)
 assert.equal(withdrawn.counts.emailConsent.reportedNotCarried,1)
 assert.equal((await h.api('/api/stall/account/consent',undefined,{as})).emailMarketing,false)
})

test('replaying an older Shopify withdrawal restores its missing suppression exactly once',async t=>{
 const h=await openShop(t)
 const csv='First Name,Last Name,Email,Accepts Email Marketing\nBuyer,One,'+mailbox+',no'
 await importPeople(h,'customers',csv)
 // Earlier versions wrote this same withdrawal ledger row without a suppression.
 await h.db.prepare('DELETE FROM st_customer_suppressions').run()
 await importPeople(h,'customers',csv)
 assert.equal(await h.db.prepare("SELECT count(*) AS n FROM st_customer_suppressions WHERE channel='email'").first('n'),1)
 const after=await h.db.prepare('SELECT count(*) AS n FROM st_audit').first('n')
 await importPeople(h,'customers',csv)
 assert.equal(await h.db.prepare('SELECT count(*) AS n FROM st_audit').first('n'),after)
 assert.equal(await h.db.prepare('SELECT count(*) AS n FROM st_customer_consents').first('n'),1)
})
