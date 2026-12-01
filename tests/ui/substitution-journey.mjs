import assert from 'node:assert/strict'
import { stat } from 'node:fs/promises'
import { resolve,sep } from 'node:path'
import { chromium } from '@playwright/test'
import { installation } from '../api/harness.mjs'
import { publish,purchase,stripeEdge } from '../api/network.mjs'
import { volumeStock } from '../api/volume-stock.mjs'

const original='BLUE-MUG',replacement='GREEN-MUG',email='shopper@example.test'
const stock=volumeStock([original,replacement],{reserveAvailable:true})
const edge=stripeEdge({forward:stock.forward})
const h=await installation({
 entry:resolve('dist/server/index.js'),
 bindings:{PIER_ORIGIN:'https://stock.example.test',PIER_SESSION:'test-network-edge',PIER_CUSTOMER_ID:'shop',STRIPE_SECRET_KEY:'test-network-edge',STRIPE_WEBHOOK_SECRET:'test-signature-edge'},
 outboundService:edge.handle,
})
let browser
try {
 const setup=await h.mf.dispatchFetch(h.origin+'/setup',{
  method:'POST',redirect:'manual',headers:{origin:h.origin,cookie:h.cookie,'content-type':'application/x-www-form-urlencoded'},body:'confirm=yes',
 })
 assert.equal(setup.status,303)
 const shopper=await h.signIn(email)
 await publish(h,original,'Blue ceramic mug',2450)
 await publish(h,replacement,'Green ceramic mug',2450)
 const {orderId,session}=await purchase(h,edge,{skus:[original],quantities:[2],email})
 stock.setAvailable(original,'0')
 edge.pay(session.id)
 await h.api('/api/stall/checkout/confirm',{orderId},{as:''})
 const order=(await h.api('/api/stall/state')).orders.find(row=>row.id===orderId)
 const grant=await h.api('/api/stall/agent-token',{})
 await h.command('substitution.propose',{orderId,revision:order.revision},{as:'',headers:{authorization:`Bearer ${grant.token}`}})

 browser=await chromium.launch({headless:true})
 const context=await browser.newContext({viewport:{width:1440,height:960}}),page=await context.newPage(),errors=[]
 page.on('pageerror',error=>errors.push(error.message))
 const assets=resolve('dist/client')
 // Serve the emitted client files and send all app requests to the migrated Worker.
 await context.route(h.origin+'/**',async route=>{
  const request=route.request(),url=new URL(request.url())
  const asset=resolve(assets,'.'+url.pathname)
  if(asset.startsWith(assets+sep)&&(await stat(asset).catch(()=>null))?.isFile()) return route.fulfill({path:asset})
  const as=url.pathname.startsWith('/api/stall/account')?shopper:h.cookie
  const response=await h.request(url.pathname+url.search,{method:request.method(),as,headers:{accept:request.headers().accept??'*/*'},...(request.postData()?{body:JSON.parse(request.postData())}:{})})
  await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:Buffer.from(await response.arrayBuffer())})
 })
 const privateOrder=page.getByRole('article',{name:`Order ${orderId}`,exact:true})
 await page.goto(h.origin+'/order')
 await privateOrder.waitFor()
 assert.equal(await privateOrder.getByRole('region',{name:'Stock substitution'}).count(),0)

 const desk=h.origin+'/app#orders/'+orderId
 await page.goto(desk)
 await page.getByRole('button',{name:'Approve offer for shopper',exact:true}).click()
 await page.getByText('Awaiting shopper acceptance on their private order page.').waitFor()

 await page.goto(h.origin+'/order')
 const offer=privateOrder.getByRole('region',{name:'Stock substitution'})
 await offer.getByText('Blue ceramic mug (BLUE-MUG) → Green ceramic mug (GREEN-MUG) × 2').waitFor()
 await offer.getByText('$24.50 each').waitFor()
 await offer.getByText('Your order total stays the same.').waitFor()
 await offer.getByRole('button',{name:'Accept replacement',exact:true}).click()
 await offer.getByRole('heading',{name:'Replacement accepted',exact:true}).waitFor()
 await page.reload()
 await offer.getByRole('heading',{name:'Replacement accepted',exact:true}).waitFor()
 assert.equal(await offer.getByRole('button',{name:'Accept replacement'}).count(),0)

 await page.goto(desk)
 await page.getByRole('heading',{name:/Replacement shipment draft/}).waitFor()
 await page.getByText('Green ceramic mug (GREEN-MUG) × 2',{exact:true}).waitFor()
 assert.equal(await page.getByRole('button',{name:/Approve shipping/}).count(),0)
 assert.deepEqual(errors,[])
 console.log('PASS AI-001 staff review, verified shopper acceptance and linked replacement shipment draft')
} finally {
 await browser?.close()
 await h.close()
}
