import assert from 'node:assert/strict'
import { addShopItem, fillShopAddress, routeStorefront } from './storefront-kit.mjs'
import { execFile } from 'node:child_process'
import { startOwnedDev, finishCleanup } from '../owned-dev.mjs'
import { promisify } from 'node:util'
import { mkdir, readFile, writeFile, mkdtemp, rm } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { resolve, join } from 'node:path'
import { tmpdir } from 'node:os'
import { chromium } from '@playwright/test'
import { installation } from '../api/harness.mjs'
import { pierInstallation } from '../api/pier.mjs'
import { stripeEdge, deliverWebhook } from '../api/network.mjs'
import { orderDeskJourney } from './order-desk.mjs'
import { readCsv } from '../api/csv-reader.mjs'
const exec=promisify(execFile),rer=resolve('node_modules/@runeditrun/rer/global/rer.mjs')
// The company name setup saved: the shop and desk print it, never the seed's own name.
const companyName='Harbour & Sons Trading Company'
const hostileDescription='Hand-thrown stoneware. <script>window.stallUnsafe=1</script><img src=https://unsafe.example.test/pixel onerror=alert(1)>';
const evidence=resolve(process.env.STALL_SCREENSHOTS??'test-results/browser')
await mkdir(evidence,{recursive:true})
const scratch=await mkdtemp(join(tmpdir(),'stall-browser-')),checkout=join(scratch,'run-stall')
const rerHome=join(scratch,'rer-home')
await mkdir(rerHome)
let browser,page,h,pier,restored,original,dev,cleaning,journeyError
function cleanup() {
 return cleaning??=(async()=>{
  const resources=new Set([browser,restored,h,original,pier].filter(Boolean))
  // Drain browser routes before disposing their Worker transports.
  if(browser)await browser.close()
  resources.delete(browser)
  const results=await Promise.allSettled([...resources].map(resource=>resource.close()).concat(dev?[dev.stop()]:[]))
  const failures=results.filter(result=>result.status==='rejected').map(result=>result.reason)
  if(failures.length)throw new AggregateError(failures,'Owned resource cleanup did not finish; the test checkout was preserved.')
  if(!journeyError?.preserveCheckout)await rm(scratch,{recursive:true,force:true,maxRetries:3,retryDelay:100})
 })()
}
const interrupted=()=>{void cleanup().then(()=>process.exit(1),()=>process.exit(1))}
for(const signal of ['SIGINT','SIGTERM'])process.once(signal,interrupted)
try {
 await exec('git',['clone','--no-hardlinks',process.cwd(),checkout])
 await writeFile(join(checkout,'src/branding.json'),JSON.stringify({name:companyName,primaryColor:'#FF6A13'}))
 dev=await startOwnedDev({launcher:rer,checkout,env:{...process.env,HOME:rerHome,RER_SERVER_JOURNEY:'1',RER_LOCAL_OPERATION:''}})
 const ready=await dev.ready
 await dev.assertRunning()
 const origin=ready?.url,open=ready?.openUrl,site=ready?.siteUrl
 assert.ok(origin&&open&&site,'RER must print its app, automatic entry and local run site')
 assert.equal((await fetch(site+'/run')).status,200)
 pier=await pierInstallation()
 const edge=stripeEdge({forward:pier.forward}),secret=randomBytes(32).toString('hex')
 let providersUnavailable=false
 h=await installation({bindings:{...pier.bindings,STRIPE_SECRET_KEY:'test-network-edge',STRIPE_WEBHOOK_SECRET:secret},outboundService:request=>providersUnavailable?Response.json({error:'Provider unavailable'},{status:503}):edge.handle(request)})
 browser=await chromium.launch({headless:true,args:['--use-mock-keychain','--password-store=basic']})
 const context=await browser.newContext({viewport:{width:1440,height:1000},reducedMotion:'reduce'});page=await context.newPage()
 const errors=[];page.on('pageerror',error=>errors.push(error.message))
 // This test transport directs browser API requests to the real migrated
 // Worker and native owner session. The application contains no fixture path.
 await page.route('**/api/stall/**',async route=>{
  const req=route.request(),url=new URL(req.url())
  const response=await h.request(url.pathname+url.search,{method:req.method(),...(req.postData()?{body:JSON.parse(req.postData())}:{} )})
  await route.fulfill({status:response.status,headers:{'content-type':response.headers.get('content-type')??'application/json',...(response.headers.get('content-disposition')?{'content-disposition':response.headers.get('content-disposition')}:{})},body:Buffer.from(await response.arrayBuffer())})
 })
 await routeStorefront(page, h)
 async function capture(name,selector) {
  if(process.env.STALL_PROOF==='ORDER-001a')return
  if(process.env.STALL_PROOF==='CATALOG-001'&&!name.startsWith('CATALOG-001'))return
  if(process.env.STALL_PROOF==='OPS-001'&&!name.startsWith('OPS-001'))return
  if(process.env.STALL_PROOF==='ORDER-003'&&!/^(ORDER-003|shop-review|order$|refund-approval)/.test(name))return
  for(const width of [1440,390]) {
   await page.setViewportSize({width,height:1000})
   if(selector)await (typeof selector==='string'?page.locator(selector):selector).evaluate(element=>window.scrollTo(0,element.getBoundingClientRect().top+scrollY-20))
   else await page.evaluate(()=>window.scrollTo(0,0))
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),`page overflows at ${width}: ${name}`)
   await page.screenshot({path:resolve(evidence,`${name}-${width}.png`)})
   if((name.startsWith('CATALOG-001')&&!name.includes('contract'))||name.startsWith('ORDER-001-guide-')||name.startsWith('OPS-001')||name.endsWith('terminal')||['order','products','settings','move-in-preview','empty','home','shop-review','checkout-return'].includes(name))await page.screenshot({path:resolve(evidence,`${name}-full-${width}.png`),fullPage:true})
  }
  await page.setViewportSize({width:1440,height:1000})
 }
 // Follow the run site's public links, including Markdown-derived docs.
 const pending=['/','/404'], visited=new Set()
 while(pending.length) {
  const path=pending.shift();if(visited.has(path))continue;visited.add(path)
  const response=await fetch(site+path);assert.equal(response.status,200,`run site ${path}`)
  const html=await response.text()
  for(const match of html.matchAll(/href="(\/[^"#?]*)(?:[?#][^"]*)?"/g)) {
   if(!visited.has(match[1])) {
    if(/\.[a-z0-9]+$/i.test(match[1]))assert.equal((await fetch(site+match[1])).status,200,match[1])
    else pending.push(match[1])
   }
  }
 }
 await page.goto(site);await capture('landing')
 if(process.env.STALL_PROOF!=='ORDER-001a')for(const width of [1440,390]) {await page.setViewportSize({width,height:1000});await page.screenshot({path:resolve(evidence,`landing-full-${width}.png`),fullPage:true})}
 await page.goto(site+'/run');await capture('run')
 await page.goto(site+'/docs');await capture('docs')
 for(const slug of ['getting-started','orders','commands']) {
  await page.goto(site+'/docs/'+slug)
  await capture('ORDER-001-guide-'+slug,page.locator('article h1'))
 }
 await page.goto(site+'/docs/products')
 await capture('CATALOG-001-guide',page.getByRole('heading',{name:'Optional product details',exact:true}))
 await page.goto(site+'/contract')
 await capture('CATALOG-001-contract',page.getByRole('row').filter({hasText:'Products, variants and media'}))
 await page.goto(origin);await capture('lobby')
 // Admit this browser through the local dev gate, then exercise the actual
 // signed-out lobby and sign-in page of the branded checkout.
 try { await page.goto(open) } catch { throw new Error('Automatic local entry failed.') }
 await page.waitForURL(url=>url.pathname==='/setup'||url.pathname==='/app')
 assert.equal((await page.request.post(origin+'/auth/signout',{headers:{origin},data:{}})).status(),204)
 assert.equal((await page.request.get(origin+'/auth/session')).status(),401)
 await page.goto(origin)
 await page.getByRole('link',{name:'Sign in',exact:true}).click()
 await page.waitForURL(url=>url.pathname==='/signin')
 assert.equal(await page.locator('main [data-rer-name]').textContent(),companyName,'Sign-in must use the running company checkout')
 await capture('signin')
 await page.getByRole('link',{name:'Sign in as Owner',exact:true}).click()
 await page.waitForURL(url=>url.pathname==='/setup'||url.pathname==='/app')
 const sessionResponse=await page.request.get(origin+'/auth/session')
 assert.equal(sessionResponse.status(),200)
 assert.equal((await sessionResponse.json()).operator.role,'owner')
 if(new URL(page.url()).pathname==='/setup') {
  await capture('setup')
  await page.getByRole('checkbox').check()
  await page.getByRole('button',{name:'Finish setup',exact:true}).click()
 }
 await page.getByRole('heading',{name:'Orders',exact:true,level:1}).waitFor()
 await page.getByText('No orders yet',{exact:true}).waitFor()
 assert.ok((await page.locator('.st-sidebar .st-brand').textContent()).includes(companyName)&&(await page.title()).startsWith('Orders · '+companyName))
 await page.setViewportSize({width:390,height:1000})
 const deskAddress=page.locator('.st-install p')
 assert.equal(await deskAddress.textContent(),new URL(origin).host)
 assert.equal(await deskAddress.evaluate(async element=>{
  await document.fonts.ready
  const address=document.createRange()
  address.selectNodeContents(element)
  return address.getClientRects().length
 }),1,'The local shop address must fit on one line at phone width')
 await page.setViewportSize({width:1440,height:1000})
 await capture('empty')
 if(process.env.STALL_PROOF==='ORDER-001a') {
  await orderDeskJourney({page,h,edge,secret,origin,evidence});assert.deepEqual(errors,[]);await dev.assertRunning()
 } else {
 // OPEN-001: provider identity and pricing are visible before saving a connection.
 await page.getByRole('link',{name:'Settings',exact:true}).click()
 await page.getByRole('heading',{name:'Settings',exact:true,level:1}).waitFor()
 assert.equal(await page.getByRole('link',{name:'Stripe pricing',exact:true}).getAttribute('href'),'https://stripe.com/pricing')
 assert.ok(await page.getByRole('form',{name:'Connect Pier'}).getByRole('link',{name:'Cloudflare hosting pricing'}).count())
 await capture('OPEN-001-provider-costs','#connections')
 // ORDER-001: invalid settings retain the input; saved zones drive the whole desk.
 await page.getByLabel('Time zone',{exact:true}).fill('Mars/Crater')
 await page.getByRole('button',{name:'Save time zone',exact:true}).click()
 await page.getByText('Choose a supported IANA time zone, such as America/Chicago.',{exact:true}).waitFor()
 assert.equal(await page.getByLabel('Time zone',{exact:true}).inputValue(),'Mars/Crater')
 await page.getByLabel('Time zone',{exact:true}).fill('Pacific/Auckland')
 await page.getByRole('button',{name:'Save time zone',exact:true}).click()
 await page.waitForFunction(()=>!document.querySelector('form[aria-label="Shop time zone"] button:disabled'))
 assert.equal((await h.api('/api/stall/state')).timeZone,'Pacific/Auckland')
 await capture('ORDER-001-time-zone',page.getByRole('form',{name:'Shop time zone'}))
 await page.getByLabel('Domestic shipping · USD',{exact:true}).fill('6.25')
 await page.getByRole('button',{name:'Save shipping charge',exact:true}).click()
 await page.waitForFunction(()=>!document.querySelector('form[aria-label="Shipping charge"] button:disabled'))
 assert.equal((await h.api('/api/stall/state')).shippingCents,625)
 await capture('ORDER-003-shipping-setting',page.getByRole('form',{name:'Shipping charge'}))
 const operations=page.locator('#operations')
 await operations.getByText('Not checked',{exact:false}).first().waitFor()
 await operations.getByRole('button',{name:'Check providers now',exact:true}).click()
 await operations.getByText('Last observed Ready',{exact:false}).first().waitFor()
 await operations.getByText('Storage, request limits and costs',{exact:true}).click()
 await capture('OPS-001-healthy',operations)
 providersUnavailable=true
 await operations.getByRole('button',{name:'Check providers now',exact:true}).click()
 await operations.getByText('Last observed Unavailable',{exact:false}).first().waitFor()
 await capture('OPS-001-unavailable',operations)
 providersUnavailable=false
 await operations.getByRole('button',{name:'Check providers now',exact:true}).click()
 await operations.getByText('Last observed Ready',{exact:false}).first().waitFor()
 await page.getByRole('link',{name:'Products',exact:true}).click()
 await page.getByText('Bring your products into Stall',{exact:true}).waitFor()
 await capture('desk-empty')
 await page.getByRole('link',{name:'Move in',exact:true}).click()
 const csv=await readFile(new URL('../../fixtures/shopify-products.csv',import.meta.url),'utf8')
 await page.getByLabel('CSV source',{exact:true}).fill(csv)
 await page.getByRole('button',{name:'Run dry run',exact:true}).click()
 await page.getByLabel('Reviewed fingerprint').waitFor()
 await capture('move-in-preview','#move-in')
 const stagedProducts=page.waitForResponse(async response=>{
  if(new URL(response.url()).pathname!=='/api/stall/state'||!response.ok())return false
  const {products}=await response.json()
  return ['MUG-BLUE','TOWEL-NAT'].every(sku=>products.some(product=>product.id===sku&&product.value.active===false&&!product.value.approval))
 })
 await page.getByRole('button',{name:'Apply reviewed import',exact:true}).click()
 await stagedProducts
 await page.getByRole('button',{name:'View',exact:true}).first().click()
 await page.getByText('Source custody',{exact:true}).waitFor()
 await capture('import-journal',page.getByRole('heading',{name:'Import journal',exact:true}))
 await page.getByRole('link',{name:'Products',exact:true}).click()
 await page.locator('.st-nav a[href="#products"][aria-current="page"]').waitFor()
 await page.getByRole('button',{name:'Bulk edit staged products',exact:true}).click()
 await capture('CATALOG-001-bulk',page.getByRole('heading',{name:'Bulk edit staged products',exact:true}))
 await page.getByRole('button',{name:'Back to products',exact:true}).click()
 for(const name of ['Stoneware mug','Linen towel']) {
  await page.getByRole('button',{name,exact:true}).click()
  await page.getByRole('button',{name:'Edit product',exact:true}).click()
  if(name==='Stoneware mug') {
   await page.locator('#product-editor > label textarea').fill(hostileDescription)
   await page.getByText('Optional product details',{exact:true}).click()
   await page.getByLabel('Cost price · USD',{exact:true}).fill('7.35')
   await page.getByLabel('Weight · g',{exact:true}).fill('350')
   await page.getByLabel('Length · mm',{exact:true}).fill('120')
   await page.getByLabel('Width · mm',{exact:true}).fill('90')
   await page.getByLabel('Height · mm',{exact:true}).fill('100')
   await page.getByLabel('Tax category',{exact:true}).fill('ceramics')
   await page.getByLabel('HS code',{exact:true}).fill('691200')
   await page.getByLabel('Country of origin',{exact:true}).fill('US')
   for(const [i,key,label,type,value] of [[1,'size_chart','Size chart','text','Height 100 mm. <img src=x onerror=alert(1)>'],[2,'capacity','Capacity · ml','number','325'],[3,'dishwasher','Dishwasher safe','boolean','false']]) {
    await page.getByRole('button',{name:'Add custom field',exact:true}).click()
    await page.getByLabel('Field key '+i,{exact:true}).fill(key)
    await page.getByLabel('Field label '+i,{exact:true}).fill(label)
    await page.getByLabel('Field type '+i,{exact:true}).selectOption(type)
    if(type==='boolean')await page.getByLabel('Field value '+i,{exact:true}).selectOption(value)
    else await page.getByLabel('Field value '+i,{exact:true}).fill(value)
   }
   // A server validation error keeps every entered fact for correction.
   await page.getByLabel('Weight · g',{exact:true}).fill('100000001')
   await page.getByRole('button',{name:'Prepare revision',exact:true}).click()
   await page.getByRole('alert').waitFor()
   assert.equal(await page.getByLabel('Field value 1',{exact:true}).inputValue(),'Height 100 mm. <img src=x onerror=alert(1)>')
   await page.getByLabel('Weight · g',{exact:true}).fill('350')
   await capture('CATALOG-001-editor','#product-editor')
  }
  await page.getByLabel('Available for publication',{exact:true}).check()
  await page.getByRole('button',{name:'Prepare revision',exact:true}).click()
  await page.getByRole('button',{name:/Approve & publish revision/}).waitFor()
  await capture('product-approval-'+name.split(' ')[0].toLowerCase())
  if(name==='Stoneware mug')await capture('CATALOG-001-approval','.st-order-panel')
  await page.getByRole('button',{name:/Approve & publish revision/}).click()
  await page.locator('#products tbody tr',{hasText:name}).getByText('Published',{exact:true}).waitFor()
 }
 await capture('products')
 await capture('products-published')
 await page.getByRole('button',{name:'Stoneware mug',exact:true}).click()
 await capture('CATALOG-001-published','.st-order-panel')
 await page.goto(origin+'/shop')
 assert.ok((await page.locator('.st-store-header .st-brand').textContent()).includes(companyName)&&(await page.title()).startsWith('Shop · '+companyName))
 // BASE-001: arbitrary product HTML stays visible plain text in the public shop.
 await page.getByText(hostileDescription,{exact:true}).waitFor()
 assert.equal(await page.locator('.st-product script,.st-product img').count(),0)
 assert.equal(await page.evaluate(()=>window.stallUnsafe),undefined)
 await page.getByText('Height 100 mm. <img src=x onerror=alert(1)>',{exact:true}).waitFor()
 assert.equal(await page.locator('.st-product dt').filter({hasText:'Cost price'}).count(),0)
 await capture('CATALOG-001-shop','.st-product-grid')
 await addShopItem(page, 'Stoneware mug')
 await addShopItem(page, 'Linen towel')
 await page.getByLabel('Email for your order').fill('customer@example.test')
 await fillShopAddress(page)
 await page.getByRole('button',{name:'Review order',exact:true}).click()
 await page.getByRole('button',{name:'Pay $48.75 with Stripe',exact:true}).waitFor()
 await capture('shop-review')
 await capture('shop-total',page.getByRole('button',{name:'Pay $48.75 with Stripe',exact:true}))
 const payment=page.waitForResponse(response=>response.url().startsWith('https://checkout.stripe.com/'))
 await page.route('https://checkout.stripe.com/**',route=>route.fulfill({status:204,body:''}))
 await page.getByRole('button',{name:'Pay $48.75 with Stripe',exact:true}).click()
 await payment
 const session=[...edge.sessions.values()][0];assert.ok(session)
 // OPS-001: observe a real failed minute check, then recover its original paid session.
 providersUnavailable=true
 assert.equal((await (await h.mf.getWorker()).scheduled({scheduledTime:new Date(),cron:'* * * * *'})).outcome,'ok')
 await page.goto(origin+'/app#settings')
 await page.locator('#operations').getByText('Last run: Failed',{exact:false}).waitFor()
 await capture('OPS-001-scheduler-failed','#operations')
 providersUnavailable=false
 const paid=edge.pay(session.id)
 assert.equal((await (await h.mf.getWorker()).scheduled({scheduledTime:new Date(),cron:'* * * * *'})).outcome,'ok')
 await page.locator('#operations').getByRole('button',{name:'Refresh operations',exact:true}).click()
 await page.locator('#operations').getByText('Last run: Complete',{exact:false}).waitFor()
 await capture('OPS-001-scheduler-recovered','#operations')
 assert.equal((await deliverWebhook(h,secret,paid)).response.status,200)
 await page.goto(origin+'/order?checkout=success')
 await capture('checkout-return')
 await page.goto(origin+'/app')
 await page.locator('#orders .st-order-id').first().waitFor()
 await capture('home')
 await page.locator('#orders .st-order-id').first().click()
 await page.locator('.st-order-panel').getByText(hostileDescription,{exact:true}).waitFor()
 await capture('CATALOG-001-order-description','.st-order-panel')
 // Assign a real active teammate through the desk; reload proves persistence.
 const teammateCookie=await h.signIn('packer@example.test')
 const teammate=(await h.api('/auth/session',undefined,{as:teammateCookie})).operator
 await page.getByRole('button',{name:'Refresh shop',exact:true}).click()
 await page.getByLabel('Assign to',{exact:true}).selectOption(teammate.id)
 await page.getByRole('button',{name:'Save assignment',exact:true}).click()
 await page.getByText('Trade buyer. Assignment does not change access permissions.',{exact:true}).waitFor()
 await page.reload()
 await page.locator('#orders .st-order-id').first().click()
 assert.equal(await page.getByLabel('Assign to',{exact:true}).inputValue(),teammate.id)
 await page.getByText('Assignment history',{exact:true}).click()
 await capture('ORDER-001-assignment',page.getByRole('form',{name:'Order assignment'}))
 const savedOrder=(await h.api('/api/stall/state')).orders[0]
 const expectedTime=new Intl.DateTimeFormat('en-US',{timeZone:'Pacific/Auckland',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'}).format(new Date(savedOrder.createdAt))
 await page.getByText('Ordered '+expectedTime,{exact:true}).waitFor()
 // ORDER-001: filters narrow the desk through the order search door; the panel opens the order's full history.
 const orderFilters=page.getByRole('form',{name:'Order filters'})
 await orderFilters.getByLabel('Placed from',{exact:true}).fill('2099-01-01')
 await page.getByText('No orders match these filters.',{exact:true}).waitFor()
 await capture('ORDER-001-filters',orderFilters)
 await orderFilters.getByRole('button',{name:'Clear filters',exact:true}).click()
 await orderFilters.getByLabel('Item SKU',{exact:true}).selectOption('MUG-BLUE')
 await page.locator('#orders .st-order-id').first().waitFor()
 await orderFilters.getByLabel('Overdue partly shipped',{exact:true}).check()
 await page.getByText('No orders match these filters.',{exact:true}).waitFor()
 await orderFilters.getByRole('button',{name:'Clear filters',exact:true}).click()
 await page.locator('#orders .st-order-id').first().click()
 await page.getByText('Full order history',{exact:true}).click()
 await page.getByText('Payment confirmed',{exact:false}).waitFor()
 await capture('ORDER-001-history',page.locator('.st-order-panel details',{hasText:'Full order history'}))
 await page.getByLabel('Shipping reference').fill('USPS 9400 1000 0000 0000 0000 01')
 await page.getByLabel('Linen towel (TOWEL-NAT)',{exact:true}).fill('0')
 await page.getByRole('button',{name:'Prepare shipping for approval',exact:true}).click()
 await page.getByRole('button',{name:/Approve shipping · revision/}).waitFor()
 const orderPanel=page.locator('.st-order-panel')
 await orderPanel.getByRole('heading',{name:'Parcel for approval',exact:true}).waitFor()
 await orderPanel.getByText('MUG-BLUE × 1',{exact:true}).waitFor()
 assert.equal(await orderPanel.getByText('TOWEL-NAT × 1',{exact:true}).count(),0)
 await capture('order')
 await capture('shipment-approval',page.getByRole('button',{name:/Approve shipping · revision/}))
 await page.getByRole('button',{name:/Approve shipping · revision/}).click()
 await orderPanel.getByText('MUG-BLUE · 0 remaining',{exact:true}).waitFor()
 await orderPanel.getByText('TOWEL-NAT · 1 remaining',{exact:true}).waitFor()
 assert.equal(await orderPanel.getByLabel('Stoneware mug (MUG-BLUE)',{exact:true}).count(),0)
 assert.equal(await orderPanel.getByLabel('Linen towel (TOWEL-NAT)',{exact:true}).inputValue(),'1')
 await page.getByLabel('Shipping reference').fill('USPS 9400 1000 0000 0000 0000 02')
 await page.getByRole('button',{name:'Prepare shipping for approval',exact:true}).click()
 await page.getByRole('button',{name:/Approve shipping · revision/}).click()
 await page.getByText('Shipping has been confirmed by Pier.',{exact:true}).waitFor()
 await orderPanel.getByText('TOWEL-NAT · 0 remaining',{exact:true}).waitFor()
 await page.getByText('More actions',{exact:true}).click()
 await page.getByText('Prepare a refund',{exact:true}).click()
 assert.equal(await orderPanel.getByLabel('Order line').inputValue(),'MUG-BLUE','The first purchased item must be selected when physical refunds become available')
 await page.getByLabel('Reason',{exact:true}).fill('One mug returned damaged; no restock')
 assert.ok(await page.getByRole('button',{name:'Prepare refund',exact:true}).isEnabled(),'The selected item must be refundable when the order finishes shipping')
 await page.getByRole('button',{name:'Prepare refund',exact:true}).click()
 await page.getByRole('button',{name:/Approve \$24.50 refund/}).waitFor()
 await capture('refund-approval',page.getByRole('button',{name:/Approve \$24.50 refund/}))
 edge.loseNextRefundResponse()
 await page.getByRole('button',{name:/Approve \$24.50 refund/}).click()
 await page.getByRole('button',{name:'Reconcile',exact:true}).waitFor()
 await page.getByRole('link',{name:'Settings',exact:true}).click()
 await page.locator('#operations').getByRole('heading',{name:'Outstanding commerce work · 1',exact:true}).waitFor()
 await capture('OPS-001-uncertain-refund','#operations')
 await page.locator('#operations').getByRole('link',{name:/^Order /}).first().click()
 await page.getByRole('button',{name:'Reconcile',exact:true}).click()
 // Completed work leaves Needs action. Open its truthful terminal record.
 await page.getByRole('button',{name:'Refunds',exact:true}).click()
 await page.locator('#orders .st-order-id').first().click()
 await page.locator('#orders .st-badge').filter({hasText:/^Succeeded$/}).waitFor()
 await capture('order-reconciled','.st-order-panel')
 // ORDER-003: use both no-line refund forms, edit a saved exact draft and inspect terminal records.
 for(const [kind,amount] of [['shipping','6.25'],['goodwill','5.00']]) {
  const panel=page.locator('.st-order-panel')
  if(await panel.locator('details.st-more').getAttribute('open')===null)await panel.getByText('More actions',{exact:true}).click()
  if(await panel.getByText('Prepare a refund',{exact:true}).evaluate(element=>!element.parentElement.open))await panel.getByText('Prepare a refund',{exact:true}).click()
  const form=panel.locator('form').filter({has:page.getByLabel('Refund type')})
  await form.getByLabel('Refund type').selectOption(kind)
  await form.getByLabel('Refund amount · USD').fill('999.99')
  await form.getByLabel('Reason',{exact:true}).fill('Late parcel; no goods returned')
  assert.equal(await form.getByRole('button',{name:'Prepare refund',exact:true}).isEnabled(),false)
  await capture('ORDER-003-'+kind+'-limit',form)
  await form.getByLabel('Refund amount · USD').fill(amount)
  await capture('ORDER-003-'+kind+'-form',form)
  await form.getByRole('button',{name:'Prepare refund',exact:true}).click()
  const approvedAmount=kind==='shipping'?'6.25':'5.00'
  await panel.getByRole('button',{name:new RegExp('Approve [$]'+approvedAmount.replace('.','[.]')+' refund')}).waitFor()
  if(kind==='goodwill') {
   await panel.getByRole('button',{name:'Edit refund',exact:true}).click()
   const edit=panel.locator('.st-panel-edit')
   assert.equal(await edit.getByLabel('Refund type').inputValue(),'goodwill')
   await edit.getByLabel('Reason',{exact:true}).fill('Late parcel goodwill; customer keeps the goods')
   await capture('ORDER-003-goodwill-edit',edit)
   await edit.getByRole('button',{name:'Prepare refund',exact:true}).click()
  }
  await capture('ORDER-003-'+kind+'-approval',panel.getByRole('button',{name:new RegExp('Approve [$]'+approvedAmount.replace('.','[.]')+' refund')}))
  await panel.getByRole('button',{name:new RegExp('Approve [$]'+approvedAmount.replace('.','[.]')+' refund')}).click()
  await page.getByRole('button',{name:'Refunds',exact:true}).click()
  await page.locator('#orders .st-order-id').first().click()
  await page.waitForFunction(()=>!document.querySelector('.st-app button:disabled[type=submit]'))
  const recorded=(await h.api('/api/stall/state')).orders[0].refunds.at(-1)
  assert.equal(recorded.kind,kind);assert.equal(recorded.status,'succeeded');assert.equal(recorded.lines.length,0)
  await capture('ORDER-003-'+kind+'-terminal','.st-order-panel')
 }

 await page.getByRole('link',{name:'Activity',exact:true}).click()
 await page.getByRole('heading',{name:'Activity & reconciliation',exact:true}).waitFor()
 await capture('activity')
 await page.getByRole('link',{name:'Settings',exact:true}).click()
 await page.locator('#operations').getByText('No outstanding commerce work.',{exact:true}).waitFor()
 await capture('OPS-001-terminal','#operations')
 // EXPORT-001: use the merchant download door, including its ready status.
 const businessDownload=page.waitForEvent('download')
 await page.locator('#business-exports').getByRole('button',{name:'Orders',exact:true}).click()
 const businessFile=await businessDownload
 assert.equal(businessFile.suggestedFilename(),'stall-orders.csv')
 const exportedOrders=readCsv(await readFile(await businessFile.path(),'utf8'))
 assert.equal(exportedOrders.length,1)
 assert.equal(exportedOrders[0].totalCents,'4875')
 assert.equal(exportedOrders[0].shippingCents,'625')
 assert.equal(JSON.parse(exportedOrders[0].refunds)[0].status,'succeeded')
 await page.locator('#business-exports [role=status]').waitFor()
 await capture('EXPORT-001-business-download','#business-exports')
 await page.getByRole('button',{name:'Create agent credential',exact:true}).click()
 await page.getByLabel('Private agent credential').waitFor()
 await page.getByRole('button',{name:'Hide credential',exact:true}).click()
 await page.getByRole('button',{name:'Revoke agent credentials',exact:true}).click()
 await page.getByText('Agent credentials revoked.',{exact:true}).waitFor()
 await capture('settings','#portability')
 await capture('data','#portability')
 await page.getByRole('button',{name:'Prepare export download',exact:true}).click()
 await page.locator('#portability [role=status]').waitFor()
 for(let part=0;part<100;part++) {
  if(await page.getByRole('button',{name:'Download archive',exact:true}).count())break
  await page.getByRole('button',{name:'Continue preparing export',exact:true}).click()
  await page.waitForFunction(()=>!document.querySelector('#portability button:disabled'))
 }
 const downloading=page.waitForEvent('download')
 await page.getByRole('button',{name:'Download archive',exact:true}).click()
 const downloaded=await downloading,bytes=await readFile(await downloaded.path())
 original=h
 restored=await installation();h=restored
 await page.reload()
 await page.getByText('Restore an archive into this empty installation',{exact:true}).click()
 await page.getByLabel('Choose archive',{exact:true}).setInputFiles({name:'stall.rer',mimeType:'application/x-ndjson',buffer:bytes})
 await page.getByRole('checkbox',{name:'I have reviewed this archive and confirm restoring it into this empty installation.'}).check()
 const finalized=page.waitForResponse(response=>response.request().method()==='POST'&&
  /^\/api\/stall\/portability\/imports\/[^/]+\/finalize$/.test(new URL(response.url()).pathname))
 const restoreArchive=page.getByRole('button',{name:'Restore reviewed archive',exact:true})
 await restoreArchive.click()
 const receipt=await finalized
 assert.equal(receipt.status(),200)
 assert.equal((await receipt.json()).phase,'complete')
 await restoreArchive.waitFor({state:'detached'})
 assert.equal((await h.api('/api/stall/state')).orders[0].refunds[0].status,'succeeded')
 assert.equal((await h.api('/api/stall/state')).timeZone,'Pacific/Auckland')
 assert.equal((await h.api('/api/stall/state')).products.find(product=>product.id==='MUG-BLUE').value.details.costCents,735)
 assert.equal((await h.api('/api/stall/state')).orders[0].lines.find(line=>line.sku==='MUG-BLUE').description,hostileDescription)
 assert.equal((await h.api('/api/stall/state')).orders[0].assignments[0].assigneeId,teammate.id)
 await capture('data-restored','#portability')
 // Keep the restored transport alive until browser routes have drained.
 h=original
 await page.reload()

 const reviewErasure=page.getByRole('button',{name:'Review customer erasure',exact:true})
 const erasureForm=page.locator('form').filter({has:reviewErasure})
 await erasureForm.getByLabel('Customer email',{exact:true}).fill('customer@example.test')
 await reviewErasure.click()
 await page.getByLabel('Type ERASE to confirm',{exact:true}).fill('ERASE')
 await capture('erasure-confirm','dialog')
 await page.getByRole('button',{name:'Permanently erase customer details',exact:true}).click()
 await page.getByRole('link',{name:/^Orders/}).click()
 await page.getByText('Customer details erased',{exact:true}).first().waitFor()
 await capture('order-erased')
 const state=await h.api('/api/stall/state')
 assert.equal(state.orders[0].status,'shipped');assert.equal(state.orders[0].customerEmail,null)
 assert.equal(state.orders[0].refunds[0].status,'succeeded')
 assert.equal(edge.refunds.size,3)
 assert.deepEqual(errors,[])
 await dev.assertRunning()
 console.log(`Run site linked pages: ${[...visited].join(', ')}`)
 console.log('OPS-001 browser journey passed: real read-only provider observations, unavailable diagnosis, limits and empty terminal backlog at 1440/390.');
 console.log('ORDER-003 browser journey passed: shipping configuration, paid checkout, item/shipping/goodwill approval and terminal records at 1440/390.');
 console.log('BASE-001 browser journey passed: move-in, product approvals, customer checkout, shipping, refund, backup/restore, credentials and erasure at 1440 and 390.')
 }
 }catch(error){
  journeyError=error
  if(page&&!page.isClosed()) {
   await page.screenshot({path:resolve(evidence,'failure.png'),fullPage:true}).catch(()=>{})
   console.error('Journey failure state:',JSON.stringify({editor:await page.locator('#product-editor').count(),alerts:await page.getByRole('alert').allTextContents()}))
  }
  throw error
 }
 finally {
 try{await finishCleanup(cleanup,journeyError)}finally{for(const signal of ['SIGINT','SIGTERM'])process.off(signal,interrupted)}
}
