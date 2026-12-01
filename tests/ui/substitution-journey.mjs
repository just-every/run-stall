import assert from 'node:assert/strict'
import { publish,purchase } from '../api/network.mjs'
import { volumeStock } from '../api/volume-stock.mjs'
import { startJourney } from './journey-kit.mjs'

const original='BLUE-MUG',replacement='GREEN-MUG',email='shopper@example.test'
const stock=volumeStock([original,replacement],{reserveAvailable:true})
const journey=await startJourney({name:'substitutions',stock})
let journeyError
try {
 const {h,edge,page,context,ready}=journey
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

 await context.route('**/api/stall/account**',async route=>{
  const request=route.request(),url=new URL(request.url())
  const response=await h.request(url.pathname+url.search,{method:request.method(),as:shopper,...(request.postData()?{body:JSON.parse(request.postData())}:{})})
  await route.fulfill({status:response.status,contentType:'application/json',body:await response.text()})
 })
 const privateOrder=page.getByRole('article',{name:`Order ${orderId}`,exact:true})
 await page.goto(ready.url+'/order')
 await privateOrder.waitFor()
 assert.equal(await privateOrder.getByRole('region',{name:'Stock substitution'}).count(),0)

 const desk=ready.url+'/app#orders/'+orderId
 await page.goto(desk)
 await page.getByRole('button',{name:'Approve offer for shopper',exact:true}).click()
 await page.getByText('Awaiting shopper acceptance on their private order page.').waitFor()

 await page.goto(ready.url+'/order')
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
 assert.deepEqual(journey.errors,[])
 console.log('PASS AI-001 staff review, verified shopper acceptance and linked replacement shipment draft')
} catch(error) {
 journeyError=error
 throw error
} finally {
 await journey.finish(journeyError)
}
