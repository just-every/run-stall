import assert from 'node:assert/strict'
import { chromium,expect } from '@playwright/test'
import { resolve } from 'node:path'
import { createServer } from 'node:net'
import { installation } from '../api/harness.mjs'
import { stripeEdge } from '../api/network.mjs'
import { volumeStock } from '../api/volume-stock.mjs'
import { finishCleanup } from '../owned-dev.mjs'

let browser,shop,problem
try {
 const stock=volumeStock(['MUG-BLUE']),edge=stripeEdge({forward:stock.forward})
 const socket=createServer()
 await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve))
 const port=socket.address().port
 await new Promise(resolve=>socket.close(resolve))
 shop=await installation({port,origin:'http://127.0.0.1:'+port,entry:resolve('dist/server/index.js'),assets:resolve('dist/client'),bindings:{AUTH_LOCAL:'true',PIER_ORIGIN:'https://stock.example.test',PIER_SESSION:'synthetic-draft-network-edge',PIER_CUSTOMER_ID:'shop'},outboundService:edge.handle})
 const product=await shop.command('product.prepare',{sku:'MUG',name:'Ceramic mug',description:'A handmade mug',unitCents:2450,active:true,details:{
  options:[{name:'Colour',values:['Blue']}],variants:[{sku:'MUG-BLUE',options:{Colour:'Blue'},unitCents:2450}],
 }})
 await shop.command('product.approve',{sku:product.id,revision:product.revision})
 await shop.command('shipping.configure',{shippingCents:625})
 browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH}:{}),args:['--no-sandbox','--use-mock-keychain','--password-store=basic']})
 const staff=await browser.newContext(),guest=await browser.newContext(),desk=await staff.newPage(),customer=await guest.newPage()
 const errors=[]
 for(const page of [desk,customer])page.on('pageerror',error=>errors.push(error))
 await staff.addCookies(shop.cookie.split('; ').map(pair=>{
  const equals=pair.indexOf('=')
  return {name:pair.slice(0,equals),value:pair.slice(equals+1),url:shop.origin}
 }))
 await desk.goto(shop.origin+'/app')
 await desk.waitForURL(url=>['/setup','/app'].includes(url.pathname))
 if(new URL(desk.url()).pathname==='/setup'){
  await desk.getByRole('checkbox').check()
  await desk.getByRole('button',{name:'Finish setup',exact:true}).click()
 }
 await desk.getByRole('button',{name:'Draft orders',exact:true}).click()
 const panel=desk.getByRole('region',{name:'Draft orders',exact:true})
 await panel.getByRole('button',{name:'New draft order',exact:true}).click()
 const quantity=panel.getByLabel('Manual quantity for Ceramic mug — Blue',{exact:true})
 await quantity.fill('1')
 for(const [label,value] of [
  ['Customer email','synthetic-draft-customer@example.test'],['Customer name','Ana Ruiz'],['Address line 1','12 Cedar Lane'],
  ['City','Austin'],['US state','TX'],['ZIP code','78702'],['Payment instructions','Pay Cedar Shop by check. Quote INV-12.'],
 ])await panel.getByLabel(label,{exact:true}).fill(value)
 await expect(panel.getByText('Invoice total: $30.75',{exact:true})).toBeVisible()
 await panel.getByRole('button',{name:'Save draft order',exact:true}).click()

 const invoiceLink=async()=>{
  await panel.getByRole('button',{name:'Get invoice link',exact:true}).click()
  const field=panel.getByLabel('Shareable invoice link',{exact:true})
  await expect(field).toBeVisible()
  const url=new URL(await field.inputValue())
  assert.equal(url.pathname,'/invoice')
  return url.hash
 }
 const first=await invoiceLink()
 await customer.goto(shop.origin+'/invoice')
 await customer.evaluate(fragment=>{location.hash=fragment},first)
 await expect(customer.getByText('Pay Cedar Shop by check. Quote INV-12.',{exact:true})).toBeVisible()
 await expect(customer.getByText('$30.75',{exact:true})).toBeVisible()
 await expect(customer.getByText('12 Cedar Lane',{exact:true})).toHaveCount(0)

 await panel.getByRole('button',{name:'Edit draft',exact:true}).click()
 await quantity.fill('2')
 await expect(panel.getByText('Invoice total: $55.25',{exact:true})).toBeVisible()
 await panel.getByRole('button',{name:'Save draft order',exact:true}).click()
 await expect(panel.getByText('Total $55.25',{exact:true})).toBeVisible()
 await customer.reload()
 await expect(customer.getByRole('alert')).toHaveText('This invoice was updated. Ask the shop for a new link before paying.')
 const second=await invoiceLink()
 await customer.evaluate(fragment=>{location.hash=fragment},second)
 await expect(customer.getByText('$55.25',{exact:true})).toBeVisible()

 for(const width of [1440,390]){
  for(const page of [desk,customer]){
   await page.setViewportSize({width,height:900})
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),`Page overflows at ${width}px`)
  }
 }
 await panel.getByRole('button',{name:'Record payment',exact:true}).click()
 await panel.getByLabel('Payment reference (optional)',{exact:true}).fill('SYNTHETIC-DRAFT-RECEIPT')
 await panel.getByRole('button',{name:'Review payment',exact:true}).click()
 edge.loseNextPierResponse('order.create')
 await panel.getByRole('button',{name:'Confirm payment received',exact:true}).click()
 await expect(panel.getByText('Payment is recorded. The stock reservation is still pending.',{exact:true})).toBeVisible()
 await desk.reload()
 await desk.getByRole('button',{name:'Draft orders',exact:true}).click()
 await panel.getByRole('button',{name:'Retry stock reservation',exact:true}).click()
 await expect(panel.getByRole('button',{name:'Retry stock reservation',exact:true})).toHaveCount(0)
 await panel.getByRole('link',{name:'Open paid order',exact:true}).click()
 await expect(desk.getByRole('heading',{name:'Items (2)',exact:true})).toBeVisible()
 await customer.reload()
 await expect(customer.getByRole('alert')).toHaveText('Payment was recorded for this invoice. No further payment is due.')
 assert.equal((await shop.api('/api/stall/orders?channel=manual')).total,1)
 assert.equal(stock.orders.size,1)
 assert.equal(errors.length,0,'The staff and customer pages have no JavaScript errors')
 console.log('Draft creation, invoice sharing, revision invalidation and staff payment passed in Chromium at desktop and mobile widths')
}catch(error){problem=error;throw error}
finally{await finishCleanup(async()=>{await browser?.close();await shop?.close()},problem)}
