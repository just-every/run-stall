import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { chromium } from '@playwright/test'
import { serveHosted,HOSTED_ORIGIN } from '../../node_modules/@runeditrun/rer/cli/hosted-output.mjs'
import { installation } from '../api/harness.mjs'
import { publish } from '../api/network.mjs'
import { volumeStock } from '../api/volume-stock.mjs'

const stock=volumeStock(['MUG-BLUE'])
const h=await installation({bindings:{PIER_ORIGIN:'https://stock.example.test',PIER_SESSION:'test-stock-network-edge',PIER_CUSTOMER_ID:'shop'},outboundService:stock.forward})
let hosted,browser
try {
 await publish(h,'MUG-BLUE','Blue ceramic mug',1200)
 await h.command('shipping.configure',{shippingCents:0})
 hosted=await serveHosted(process.cwd())
 browser=await chromium.launch({headless:true,args:['--use-mock-keychain','--password-store=basic']})
 for(const width of [1440,390]) {
  const email=`synthetic-stall-credit-${width}@example.test`,buyer=await h.signIn(email)
  await h.api('/api/stall/customer-balances',{commandId:randomUUID(),type:'issue',email,kind:'credit',amountCents:2000,currency:'usd',revision:'initial',reason:'Goodwill for delayed delivery',confirmed:true})
  const page=await browser.newPage({viewport:{width,height:1000}}),errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  await page.route(HOSTED_ORIGIN+'/**',async route=>{
   const request=route.request(),url=new URL(request.url()),path=url.pathname+url.search
   const response=url.pathname.startsWith('/api/stall/')
    ?await h.request(path,{as:buyer,method:request.method(),...(request.postData()?{body:JSON.parse(request.postData())}:{})})
    :await hosted.fetch(path.slice(1))
   await route.fulfill({status:response.status,headers:Object.fromEntries([...response.headers].filter(([name])=>['content-type','location'].includes(name))),body:Buffer.from(await response.arrayBuffer())})
  })
  await page.goto(HOSTED_ORIGIN+'/shop')
  await page.getByLabel('Quantity for Blue ceramic mug').fill('1')
  await page.getByRole('button',{name:'Use store credit · $20.00 available',exact:true}).click()
  await page.getByRole('heading',{name:'Pay with store credit',exact:true}).waitFor()
  await page.getByLabel('Recipient',{exact:true}).fill('Trade Buyer')
  await page.getByLabel('Address line 1',{exact:true}).fill('10 Main Street')
  await page.getByLabel('City',{exact:true}).fill('Portland')
  await page.getByLabel('State or province',{exact:true}).fill('OR')
  await page.getByLabel('Postal code',{exact:true}).fill('97201')
  await page.getByRole('button',{name:'Review current total',exact:true}).click()
  const reviewed=page.getByText('Store credit remaining after payment',{exact:true}).locator('..')
  await reviewed.getByText('$8.00',{exact:true}).waitFor()
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),`review overflow at ${width}`)
  await page.getByRole('button',{name:'Pay $12.00 with store credit',exact:true}).click()
  const receipt=page.getByRole('region',{name:'Your order',exact:true})
  await receipt.getByText('Store credit remaining after purchase',{exact:true}).locator('..').getByText('$8.00',{exact:true}).waitFor()
  await receipt.getByText('Paid with store credit',{exact:true}).locator('..').getByText('$12.00',{exact:true}).waitFor()
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),`receipt overflow at ${width}`)
  assert.deepEqual(errors,[])
  await page.close()
 }
 console.log('PROMO-002 storefront review and store credit receipt passed at 1440px and 390px')
}finally{
 await browser?.close()
 await Promise.all([hosted?.close(),h.close()])
}
