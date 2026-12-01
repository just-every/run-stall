import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'
import { installation } from '../api/harness.mjs'
import { publish,purchase,stripeEdge } from '../api/network.mjs'
import { volumeStock } from '../api/volume-stock.mjs'

const original='BLUE-MUG',replacement='GREEN-MUG',email='shopper@example.test'
const stock=volumeStock([original,replacement],{reserveAvailable:true})
const edge=stripeEdge({forward:stock.forward})
const h=await installation({
 built:true,
 bindings:{PIER_ORIGIN:'https://stock.example.test',PIER_SESSION:'test-network-edge',PIER_CUSTOMER_ID:'shop',STRIPE_SECRET_KEY:'test-network-edge',STRIPE_WEBHOOK_SECRET:'test-signature-edge'},
 outboundService:edge.handle,
})
let browser
try {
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
 const errors=[]
 async function sessionPage(session) {
  const context=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:1440,height:960}})
  await context.addCookies(session.split('; ').map(pair=>{
   const equals=pair.indexOf('=')
   return {name:pair.slice(0,equals),value:pair.slice(equals+1),url:h.origin}
  }))
  const page=await context.newPage()
  page.on('pageerror',error=>errors.push(error.message))
  return page
 }
 const deskPage=await sessionPage(h.cookie),page=await sessionPage(shopper)
 await deskPage.goto(h.origin+'/setup')
 await deskPage.getByRole('checkbox').check()
 await deskPage.getByRole('button',{name:'Finish setup'}).click()
 await deskPage.waitForURL(url=>url.pathname==='/app')
 const privateOrder=page.getByRole('article',{name:`Order ${orderId}`,exact:true})
 await page.goto(h.origin+'/order')
 await privateOrder.waitFor()
 assert.equal(await privateOrder.getByRole('region',{name:'Stock substitution'}).count(),0)

 const desk=h.origin+'/app#orders/'+orderId
 await deskPage.goto(desk)
 await deskPage.getByRole('button',{name:'Approve offer for shopper',exact:true}).click()
 await deskPage.getByText('Awaiting shopper acceptance on their private order page.').waitFor()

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

 await deskPage.reload()
 await deskPage.getByRole('heading',{name:/Replacement shipment draft/}).waitFor()
 await deskPage.getByText('Green ceramic mug (GREEN-MUG) × 2',{exact:true}).waitFor()
 assert.equal(await deskPage.getByRole('button',{name:/Approve shipping/}).count(),0)
 assert.deepEqual(errors,[])
 console.log('PASS AI-001 staff review, verified shopper acceptance and linked replacement shipment draft')
} finally {
 await browser?.close()
 await h.close()
}
