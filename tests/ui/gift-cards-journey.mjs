import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { chromium } from '@playwright/test'
import { installation } from '../api/harness.mjs'
import { deliverWebhook,publish,stripeEdge } from '../api/network.mjs'
import { volumeStock } from '../api/volume-stock.mjs'

const stock=volumeStock(['MUG-BLUE']),edge=stripeEdge({forward:stock.forward}),secret=randomBytes(32).toString('hex')
const h=await installation({
 entry:resolve('dist/server/index.js'),assetDirectory:resolve('dist/client'),
 bindings:{PIER_ORIGIN:'https://stock.example.test',PIER_SESSION:'test-stock-network-edge',PIER_CUSTOMER_ID:'shop',STRIPE_SECRET_KEY:'test-network-edge',STRIPE_WEBHOOK_SECRET:secret},
 outboundService:edge.handle,
})
let browser
try {
 browser=await chromium.launch({headless:true})
 const context=await browser.newContext({viewport:{width:1440,height:1000},reducedMotion:'reduce'})
 const page=await context.newPage(),errors=[]
 page.on('pageerror',error=>errors.push(error.message))
 const signIn=async()=>{
  const cookies=h.cookie.split('; ').map(pair=>{const [name,...value]=pair.split('=');return {name,value:value.join('='),url:h.origin}})
  await context.addCookies(cookies)
 }
 await context.route(h.origin+'/**',async route=>{
  const request=route.request(),headers=await request.allHeaders(),body=request.postDataBuffer()
  delete headers['content-length']
  const response=await h.mf.dispatchFetch(request.url(),{method:request.method(),headers,redirect:'manual',...(body?{body}:{})})
  const returned=Object.fromEntries(response.headers)
  delete returned['content-length']
  delete returned['content-encoding']
  await route.fulfill({status:response.status,headers:returned,body:Buffer.from(await response.arrayBuffer())})
 })
 const capture=async label=>{
  const directory=resolve(process.env.STALL_SCREENSHOTS??'test-results/gift-cards')
  await mkdir(directory,{recursive:true})
  for(const width of [1440,390]) {
   await page.setViewportSize({width,height:1000})
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),`${label} overflows at ${width}`)
   await page.screenshot({path:resolve(directory,`${label}-${width}.png`),fullPage:true})
  }
  await page.setViewportSize({width:1440,height:1000})
 }
 await signIn()
 await page.goto(h.origin+'/setup')
 await page.getByRole('checkbox').check()
 await page.getByRole('button',{name:'Finish setup',exact:true}).click()
 await publish(h,'MUG-BLUE','Blue ceramic mug',2450)
 await page.goto(h.origin+'/app#promotions')
 const giftCards=page.getByRole('heading',{name:'Gift cards',exact:true})
 await giftCards.waitFor()
 await page.getByLabel('Gift card amount · USD',{exact:true}).fill('30.00')
 await page.getByLabel('Issuance reason',{exact:true}).fill('Shop thank-you')
 await page.getByRole('button',{name:'Review gift card',exact:true}).click()
 await page.getByText('Issue $30.00 in gift card value for Shop thank-you?',{exact:true}).waitFor()
 await page.getByRole('button',{name:'Issue gift card',exact:true}).click()
 const code=await page.getByLabel('Shareable gift card code',{exact:true}).inputValue()
 assert.ok(code.length>30,'the merchant receives a shareable code')
 await page.getByRole('button',{name:'Hide gift card code',exact:true}).click()
 await page.getByText(/Card ending .* · \$30\.00 available/).waitFor()
 await capture('PROMO-002-issued')

 await context.clearCookies()
 await page.goto(h.origin+'/shop')
 const checkout=page.locator('.st-checkout')
 const quantity=page.getByLabel('Quantity for Blue ceramic mug',{exact:true})
 await quantity.fill('1')
 await page.getByLabel('Email for your order',{exact:true}).fill('gift-card-guest@example.test')
 await page.getByLabel('Gift card code',{exact:true}).fill(code)
 await page.getByRole('button',{name:'Apply gift card',exact:true}).click()
 await checkout.getByText('−$24.50',{exact:true}).waitFor()
 await quantity.fill('2')
 assert.ok(await page.getByRole('button',{name:'Review order',exact:true}).isDisabled())
 await page.getByRole('button',{name:'Apply gift card',exact:true}).click()
 await checkout.getByText('−$30.00',{exact:true}).waitFor()
 assert.equal(await checkout.getByText('$19.00',{exact:true}).count(),1)
 await quantity.fill('1')
 await page.getByRole('button',{name:'Apply gift card',exact:true}).click()
 await page.getByRole('button',{name:'Review order',exact:true}).click()
 const pay=page.getByRole('button',{name:'Continue with gift card',exact:true})
 await pay.waitFor()
 await capture('PROMO-002-checkout-review')
 await page.route('https://checkout.stripe.com/**',route=>route.fulfill({status:200,body:'Synthetic provider checkout'}))
 await pay.click()
 await page.waitForURL('https://checkout.stripe.com/**')
 const session=[...edge.sessions.values()].at(-1)
 assert.equal(session.amount_total,0)
 assert.equal((await deliverWebhook(h,secret,edge.pay(session.id))).response.status,200)
 await page.goto(h.origin+'/order?checkout=success&orderId='+session.client_reference_id)
 await page.getByText('Your gift card covered this order.',{exact:false}).waitFor()
 assert.equal(await page.getByText('Gift card payment',{exact:true}).locator('..').getByText('$24.50',{exact:true}).count(),1)
 await capture('PROMO-002-receipt')

 await signIn()
 await page.goto(h.origin+'/app#promotions')
 await page.getByText(/Card ending .* · \$5\.50 available/).click()
 await page.getByText(/^redeemed/).waitFor()
 assert.deepEqual(errors,[])
 console.log('PROMO-002 issued in Promotions and redeemed at storefront checkout; receipt and balance fit at 1440 and 390.')
} finally {
 try {await browser?.close()} finally {await h.close()}
}
