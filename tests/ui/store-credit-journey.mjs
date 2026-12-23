import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { chromium } from '@playwright/test'
import { serveHosted,HOSTED_ORIGIN } from '../../node_modules/@runeditrun/rer/cli/hosted-output.mjs'
import { addShopItem } from './storefront-kit.mjs'
import { installation } from '../api/harness.mjs'
import { publish } from '../api/network.mjs'
import { volumeStock } from '../api/volume-stock.mjs'

const stock=volumeStock(['MUG-BLUE'])
const h=await installation({bindings:{PIER_ORIGIN:'https://stock.example.test',PIER_SESSION:'test-stock-network-edge',PIER_CUSTOMER_ID:'shop'},outboundService:stock.forward})
let hosted,browser
try {
 await publish(h,'MUG-BLUE','Blue ceramic mug',1200)
 await h.command('shipping.configure',{shippingCents:0})
 const checkoutFields='/api/stall/checkout-fields'
 const optionalField=await h.api(checkoutFields,{revision:(await h.api(checkoutFields)).revision,fields:[{key:'found_us',label:'How did you find us?',type:'text',required:false}]})
 hosted=await serveHosted(process.cwd())
 browser=await chromium.launch({headless:true,args:['--use-mock-keychain','--password-store=basic']})
 for(const width of [1440,390]) {
  const email=`synthetic-stall-credit-${width}@example.test`,buyer=await h.signIn(email)
  await h.api('/api/stall/customer-balances',{commandId:randomUUID(),type:'issue',email,kind:'credit',amountCents:2000,currency:'usd',revision:'initial',reason:'Goodwill for delayed delivery',confirmed:true})
  const page=await browser.newPage({viewport:{width,height:1000}}),errors=[]
  let losePaymentResponse=width===390
  page.on('pageerror',error=>errors.push(error.message))
  await page.route(HOSTED_ORIGIN+'/**',async route=>{
   const request=route.request(),url=new URL(request.url()),path=url.pathname+url.search
   const response=url.pathname.startsWith('/api/stall/')
    ?await h.request(path,{as:buyer,method:request.method(),...(request.postData()?{body:JSON.parse(request.postData())}:{})})
    :await hosted.fetch(path.slice(1))
   if(losePaymentResponse&&path==='/api/stall/cart/checkout'&&response.ok) {
    losePaymentResponse=false
    await response.arrayBuffer()
    return route.abort('failed')
   }
   await route.fulfill({status:response.status,headers:Object.fromEntries([...response.headers].filter(([name])=>['content-type','location'].includes(name))),body:Buffer.from(await response.arrayBuffer())})
  })
  await page.goto(HOSTED_ORIGIN+'/shop')
  await addShopItem(page,'Blue ceramic mug')
  await page.getByRole('button',{name:'Use store credit · $20.00 available',exact:true}).click()
  await page.getByRole('heading',{name:'Pay with store credit',exact:true}).waitFor()
  await page.getByLabel('Recipient',{exact:true}).fill('Trade Buyer')
  await page.getByLabel('Address line 1',{exact:true}).fill('10 Main Street')
  await page.getByLabel('City',{exact:true}).fill('Portland')
  await page.getByLabel('State or province',{exact:true}).fill('OR')
  await page.getByLabel('Postal code',{exact:true}).fill('97201')
  if(width===1440)await page.getByLabel('How did you find us?',{exact:true}).fill('A friend')
  await page.getByText('Order note and gift options',{exact:true}).click()
  await page.getByLabel('Gift message',{exact:true}).fill('For the new kitchen')
  await page.getByRole('button',{name:'Review current total',exact:true}).click()
  const reviewed=page.getByText('Store credit remaining after payment',{exact:true}).locator('..')
  await reviewed.getByText('$8.00',{exact:true}).waitFor()
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),`review overflow at ${width}`)
  if(width===1440) {
   await h.api(checkoutFields,{revision:optionalField.revision,fields:[]})
   await page.reload()
   await page.getByRole('heading',{name:'Pay with store credit',exact:true}).waitFor()
   assert.equal(await page.getByLabel('Recipient',{exact:true}).inputValue(),'Trade Buyer')
   const giftOptions=page.getByText('Order note and gift options',{exact:true})
   if(await giftOptions.locator('..').getAttribute('open')===null)await giftOptions.click()
   const giftMessage=giftOptions.locator('..').locator('label').filter({hasText:/^Gift message/}).locator('textarea')
   assert.equal(await giftMessage.inputValue(),'For the new kitchen')
   await page.getByRole('button',{name:'Review current total',exact:true}).click()
   await reviewed.getByText('$8.00',{exact:true}).waitFor()
  }
  await page.getByRole('button',{name:'Pay $12.00 with store credit',exact:true}).click()
  if(width===390) {
   await page.getByText('Could not reach Stall. Check your connection and try again.',{exact:true}).waitFor()
   await page.reload()
  }
  const receipt=page.getByRole('region',{name:'Your order',exact:true})
  await receipt.getByText('Store credit remaining after purchase',{exact:true}).locator('..').getByText('$8.00',{exact:true}).waitFor()
  await receipt.getByText('Paid with store credit',{exact:true}).locator('..').getByText('$12.00',{exact:true}).waitFor()
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),`receipt overflow at ${width}`)
  const balance=await h.api('/api/stall/account/balances',undefined,{as:buyer})
  assert.equal(balance.creditCents,800)
  assert.equal(balance.ledger.filter(entry=>entry.action==='redeem').length,1)
  if(width===390) {
   // Somebody who collects types no address, with store credit as with a card.
   await h.command('shipping.place',{kind:'pickup',value:{name:'Studio',address:'1 Main St, Portland OR',hours:'Sat 10-4',instructions:'Ring the bell'}})
   await h.api('/api/stall/customer-balances',{commandId:randomUUID(),type:'issue',email,kind:'credit',amountCents:400,currency:'usd',revision:balance.revision,reason:'Goodwill for a cracked mug',confirmed:true})
   await page.goto(HOSTED_ORIGIN+'/shop')
   await page.getByRole('button',{name:'Start a new basket',exact:true}).click()
   await addShopItem(page,'Blue ceramic mug')
   await page.getByRole('button',{name:'Use store credit · $12.00 available',exact:true}).click()
   await page.getByRole('radio',{name:/^Local pickup/}).check()
   await page.getByText('You collect this order, so no address is needed.',{exact:true}).waitFor()
   assert.equal(await page.getByLabel('Recipient',{exact:true}).count(),0)
   await page.getByRole('button',{name:'Review current total',exact:true}).click()
   await page.getByRole('button',{name:'Pay $12.00 with store credit',exact:true}).click()
   await receipt.getByText('Paid with store credit',{exact:true}).waitFor()
  }
  assert.deepEqual(errors,[])
  await page.close()
 }
 console.log('PROMO-002 storefront review, reload recovery and store credit receipt passed at 1440px and 390px')
}finally{
 await browser?.close()
 await Promise.all([hosted?.close(),h.close()])
}
