import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from '@playwright/test'
import { installation } from '../api/harness.mjs'
import { publish,stripeEdge } from '../api/network.mjs'
import { volumeStock } from '../api/volume-stock.mjs'

const stock=volumeStock(['MUG-BLUE','TOWEL-NAT']),edge=stripeEdge({forward:stock.forward})
const h=await installation({built:true,bindings:{PIER_ORIGIN:'https://stock.example.test',PIER_SESSION:'test-stock-network-edge',PIER_CUSTOMER_ID:'shop',STRIPE_SECRET_KEY:'test-network-edge',STRIPE_WEBHOOK_SECRET:'synthetic-webhook-for-local-recovery-test'},outboundService:edge.handle})
const email='shopper-recovery@example.test',screenshots=process.env.STALL_SCREENSHOTS??'test-results/checkout-recovery'
let browser
try {
 browser=await chromium.launch({headless:true,args:['--use-mock-keychain','--password-store=basic']})
 const context=await browser.newContext({viewport:{width:1440,height:1000},reducedMotion:'reduce'})
 const page=await context.newPage(),errors=[]
 page.on('pageerror',error=>errors.push(error.message))
 // Serve production documents and assets from the migrated Worker on its
 // synthetic installation origin. Only Stripe, stock and mail use local edges.
 await context.route(h.origin+'/**',async route=>{
  const req=route.request(),headers=await req.allHeaders()
  const response=await h.mf.dispatchFetch(req.url(),{method:req.method(),headers,redirect:'manual',...(req.postDataBuffer()?{body:req.postDataBuffer()}:{} )})
  const outgoing=Object.fromEntries(response.headers)
  for(const name of ['content-length','content-encoding','transfer-encoding','connection'])delete outgoing[name]
  await route.fulfill({status:response.status,headers:outgoing,body:Buffer.from(await response.arrayBuffer())})
 })
 const customer=await h.signIn(email)
 await context.addCookies(customer.split('; ').map(cookie=>{
  const separator=cookie.indexOf('=')
  return {url:h.origin,name:cookie.slice(0,separator),value:cookie.slice(separator+1),httpOnly:true,secure:true}
 }))
 await mkdir(screenshots,{recursive:true})
 async function capture(label) {
  for(const width of [1440,390]){
   await page.setViewportSize({width,height:1000})
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),label+' overflow at '+width)
   await page.screenshot({path:join(screenshots,label+'-'+width+'.png'),fullPage:true})
  }
  await page.setViewportSize({width:1440,height:1000})
 }
 const mug=await publish(h,'MUG-BLUE','Blue ceramic mug',2450)
 await publish(h,'TOWEL-NAT','Natural linen towel',1800)
 await h.command('shipping.configure',{shippingCents:625})
 await page.goto(h.origin+'/shop')
 await page.getByLabel('Quantity for Blue ceramic mug',{exact:true}).fill('1')
 await page.getByLabel('Quantity for Natural linen towel',{exact:true}).fill('2')
 const optIn=page.getByRole('button',{name:'Email me if I leave this basket',exact:true})
 await optIn.click()
 await page.getByText('Reminder requested for this basket.',{exact:true}).waitFor()
 await capture('requested-reminder')
 await page.goto(h.origin+'/shop')
 await page.getByRole('button',{name:'Cancel pending basket reminder',exact:true}).click()
 const cartSave=()=>page.waitForResponse(response=>new URL(response.url()).pathname==='/api/stall/cart'&&response.request().method()==='POST')
 const renewed=cartSave()
 await optIn.click()
 await page.getByText('Reminder requested for this basket.',{exact:true}).waitFor()
 const {cart:enrolled}=await (await renewed).json()
 await page.reload()
 await page.getByLabel('Email for your order',{exact:true}).fill(email)
 const checkoutSave=cartSave()
 await page.getByRole('button',{name:'Review order',exact:true}).click()
 await page.getByRole('button',{name:'Pay $66.75 with Stripe',exact:true}).waitFor()
 assert.equal((await (await checkoutSave).json()).cart.id,enrolled.id)
 assert.equal(edge.sessions.size,0)

 await page.goto('about:blank')
 assert.equal((await (await h.mf.getWorker()).scheduled({scheduledTime:new Date(Date.now()+25*3600000),cron:'* * * * *'})).outcome,'ok')
 const message=h.messages.find(item=>item.subject==='Your basket is waiting')
 assert.deepEqual(message.to,[email])
 const link=new URL(message.text.match(/https:\/\/[^\s]+#restore-basket=[a-f0-9]{64}/)[0])
 const revised=await h.command('product.prepare',{sku:'MUG-BLUE',name:mug.value.name,description:mug.value.description,active:true,unitCents:2900,revision:mug.revision})
 await h.command('product.approve',{sku:'MUG-BLUE',revision:revised.revision})
 stock.setAvailable('TOWEL-NAT','1')
 await context.clearCookies()
 await page.goto(link.href).catch(()=>{throw new Error('The browser could not open the captured reminder link.')})
 await page.getByRole('heading',{name:'Restore your basket',exact:true}).waitFor()
 assert.equal(new URL(page.url()).hash,'')
 assert.equal(edge.sessions.size,0)
 await page.getByRole('button',{name:'Restore basket',exact:true}).click()
 await page.getByRole('heading',{name:'Review your restored basket',exact:true}).waitFor()
 await page.reload()
 await page.getByRole('heading',{name:'Review your restored basket',exact:true}).waitFor()
 await page.getByText('MUG-BLUE: $24.50 → $29.00 each',{exact:true}).waitFor()
 await page.getByText('TOWEL-NAT had 2 in your basket. We restored the 1 available.',{exact:true}).waitFor()
 assert.equal(await page.getByLabel('Email for your order',{exact:true}).inputValue(),'')
 assert.equal(await page.getByRole('button',{name:/^Pay /}).count(),0)
 await page.getByLabel('Email for your order',{exact:true}).fill(email)
 const delivery=page.locator('details').filter({has:page.locator('summary').filter({hasText:/^Delivery address$/})})
 for(const [label,value] of [['Recipient','Recovering shopper'],['Address line 1','1 Maker Lane'],['City','Austin'],['State or province','TX'],['Postal code','78702']]) {
  await delivery.getByLabel(label,{exact:true}).fill(value)
 }
 await page.getByRole('button',{name:'Review current total',exact:true}).click()
 const pay=page.getByRole('button',{name:'Pay $53.25 with Stripe',exact:true})
 await pay.waitFor()
 await capture('restored-checkout-review')
 assert.equal(edge.sessions.size,0)
 edge.loseNextCheckoutResponse()
 await pay.click()
 await page.getByRole('alert').filter({hasText:/Stripe/}).waitFor()
 assert.equal(edge.sessions.size,1)
 await page.route('https://checkout.stripe.com/**',route=>route.fulfill({status:200,body:'Synthetic provider checkout'}))
 const checkout=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/stall/cart/checkout')
 await pay.click()
 const response=await checkout
 assert.ok(response.ok(),`Checkout returned HTTP ${response.status()}`)
 await page.waitForURL('https://checkout.stripe.com/**')
 assert.equal(edge.sessions.size,1,'retry opens the original checkout')
 assert.equal([...edge.sessions.values()][0].amount_total,5325)
 assert.deepEqual(errors,[])
 console.log('RECOVERY-001 verified storefront opt-in, basket restore and fresh checkout at 1440 and 390')
}finally{await browser?.close();await h.close()}
