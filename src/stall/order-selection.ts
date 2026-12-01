import { catalogue,decimal } from './pier'
import { fail,integer,text,type Line } from './model'
import { maxProductionLeadDays } from './listing'
import { personalize } from './personalization'
import { chooseShipping } from './shipping-quote'
import type { Bindings } from '../auth.server'

export type Selected={sku:string;quantity:number;personalization?:Record<string,string>;expectedProductionLeadDays?:number|null}
export function selectLines(input:any):Selected[] {
 if(!Array.isArray(input)||!input.length||input.length>50) fail('LINES','Choose between one and 50 products.',400)
 const seen=new Set<string>()
 return input.map((line:any)=>{
  const sku=text(line.sku,'SKU',100),quantity=integer(line.quantity,'Quantity',1,1000)
  if(seen.has(sku)) fail('LINES','Each product may appear only once.',400)
  const expectedProductionLeadDays=line.expectedProductionLeadDays==null?line.expectedProductionLeadDays:integer(line.expectedProductionLeadDays,'Reviewed production lead time',1,maxProductionLeadDays)
  seen.add(sku);return {sku,quantity,...(line.personalization!==undefined?{personalization:line.personalization}:{}),...(expectedProductionLeadDays!==undefined?{expectedProductionLeadDays}:{})}
 }).sort((a,b)=>a.sku.localeCompare(b.sku))
}

/** The published price, stock and personalization of each chosen line. */
export async function priceLines(env:Bindings,selection:Selected[]) {
 const stock=await catalogue(env,selection.map(line=>line.sku))
 const lines:Line[]=[]
 for(const line of selection) {
  const product=stock.items.find(item=>item.sku===line.sku)
  if(!product) fail('PRODUCT','A selected product is no longer published.')
  if(line.expectedProductionLeadDays!==undefined&&line.expectedProductionLeadDays!==(product.productionLeadDays??null)) fail('LEAD_TIME_CHANGED','The production lead time changed. Refresh availability and review the updated basket before paying.')
  if(product.available!==null&&BigInt(line.quantity)*1000000n>decimal(product.available)) fail('STOCK','There is not enough available stock. Refresh the shop.')
  integer(product.unitCents,'Product unit cents',1)
  const personalization=await personalize(env,product.personalization,line.sku,line.personalization),addOnCents=personalization.reduce((sum,answer)=>sum+answer.addOnCents,0)
  const stockDetails=product.stockMode==='untracked'
   ? {stockMode:product.stockMode,...(product.productionLeadDays!==undefined?{productionLeadDays:product.productionLeadDays}:{})}
   : {itemId:product.itemId}
  lines.push({sku:line.sku,quantity:line.quantity,...stockDetails,name:product.name,description:product.description,unitCents:product.unitCents+addOnCents,...(product.productSku!==line.sku?{productSku:product.productSku}:{}),...(product.variant?{variant:product.variant.options}:{}),...(personalization.length?{personalization,addOnCents}:{})})
 }
 return lines
}

/** Both retail doors snapshot the same published prices, stock and the chosen shipping service. */
export async function priceSelection(env:Bindings,selection:Selected[],expectedTotalCents:unknown,shippingChoice?:unknown) {
 const lines=await priceLines(env,selection)
 if(lines.some(line=>line.stockMode==='untracked')&&lines.some(line=>line.stockMode!=='untracked')) fail('MIXED_STOCK','Check out untracked and Pier-tracked items in separate orders.')
 const {service,shipping}=await chooseShipping(env.DB,lines,shippingChoice)
 const shippingCents=service.cents,totalCents=lines.reduce((sum,line)=>sum+line.quantity*line.unitCents,0)+shippingCents
 integer(totalCents,'Order total cents',50,99999999)
 if(expectedTotalCents!==undefined&&integer(expectedTotalCents,'Reviewed total cents',50,99999999)!==totalCents) fail('PRICE_CHANGED','A product price or shipping charge changed. Refresh the shop and review the total before paying.')
 return {lines,shippingCents,totalCents,shipping}
}

/** The shopper's pre-basket check: the exact line and add-on price the shop will charge, or the reason it will not. */
export async function validateLine(env:Bindings,p:any) {
 const [selected]=selectLines([{sku:p.sku,quantity:p.quantity??1,personalization:p.personalization}])
 const [line]=await priceLines(env,[selected])
 return {sku:line.sku,name:line.name,quantity:line.quantity,unitCents:line.unitCents,productionLeadDays:line.productionLeadDays,addOnCents:line.addOnCents??0,personalization:(line.personalization??[]).map(({label,value,addOnCents})=>({label,value,addOnCents})),lineTotalCents:line.quantity*line.unitCents}
}
