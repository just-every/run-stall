import { netLineCents } from './promotions/paid-values'
import type { Bindings } from '../auth.server'
import { fail,physicalLines,Problem,type Line,type Order,type ShipmentLine } from './model'
import { products } from './store'
import { listingState,sellables } from './listing'
import { listingEntries } from './listing-view'
import { demoEffect } from '../modules/demo/index.mjs'
import { demoPier } from './demo/providers'
import { paymentsReady } from './stripe'
import { originalReservationWork,pierWrite,type StockCommand } from './pier-work'
import type { Held } from './held-stock'
import { applyHolds,readHolds,type StockRead } from './stock-holds'
export const SCALE=1000000n
export function decimal(value:string):bigint {
 if(typeof value!=='string'||!/^\d{1,10}(\.\d{1,6})?$/.test(value)) fail('PIER_RESPONSE','Pier returned an invalid stock quantity.',502)
 const [whole,fraction='']=value.split('.');return BigInt(whole)*SCALE+BigInt(fraction.padEnd(6,'0'))
}
function format(value:bigint) { return `${value/SCALE}${value%SCALE?'.'+(value%SCALE).toString().padStart(6,'0').replace(/0+$/,''):''}` }
export function pierOrigin(env:Bindings):string {
 if(!env.PIER_ORIGIN||!env.PIER_SESSION||!env.PIER_CUSTOMER_ID) fail('PIER_UNAVAILABLE','Connect Pier and select an existing shop customer before accepting orders.',503)
 let url:URL;try { url=new URL(env.PIER_ORIGIN) }catch { return fail('PIER_UNAVAILABLE','Pier origin is invalid.',503) }
 if(url.origin!==env.PIER_ORIGIN||url.username||url.password||(url.protocol!=='https:'&&!(env.AUTH_LOCAL==='true'&&url.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(url.hostname)))) fail('PIER_UNAVAILABLE','Use a secure Pier origin.',503)
 return url.origin
}
export const pierConfigured=(env:Bindings)=>Boolean(env.PIER_ORIGIN&&env.PIER_SESSION&&env.PIER_CUSTOMER_ID)
async function request(env:Bindings,base:string,path:string,body?:unknown):Promise<any> {
 let response:Response
 try { response=await fetch(base+path,{method:body?'POST':'GET',redirect:'manual',signal:AbortSignal.timeout(12000),headers:{cookie:env.PIER_SESSION!,origin:base,'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{})}) }
 catch { return fail('PIER_UNAVAILABLE','Pier did not answer. Reconcile this order to resume the same operation.',503) }
 const value:any=await response.json().catch(()=>null)
 if(!response.ok||value?.ok===false) {
  const reason=typeof value?.error?.message==='string'?value.error.message.slice(0,1500):undefined
  const code=typeof value?.error?.code==='string'?value.error.code:'REFUSED',said=typeof value?.error?.code==='string'?{code,details:value.error.details}:undefined
  if(response.status===401||response.status===403) throw new Problem('PIER_CREDENTIAL',reason?`Pier: ${reason}`:'Pier did not accept the saved credential. It may be expired or revoked after a restore. In Pier, open Channels, create a new key for Stall, then paste it into Stall Settings → Connect Pier.',503,said)
  throw new Problem(`PIER_${code}`,reason?`Pier: ${reason}`:`Pier returned HTTP ${response.status}. Check this order in Pier before reconciling.`,response.status>=500?503:409,said)
 }
 if(!value||typeof value!=='object') fail('PIER_RESPONSE','Pier did not return a readable response. Check its address in Settings.',502)
 return value
}
async function call(env:Bindings,path:string,body?:unknown):Promise<any> {
 const base=pierOrigin(env)
 // A demo shop works against its own simulated Pier stock desk (demo/providers.ts).
 const value:any=await demoEffect(()=>request(env,base,path,body),()=>demoPier(env.DB,path,body))
 if(value.ok===false) fail('PIER_REJECTED','Pier refused this operation. Check the order at the stock desk.',409)
 return value
}
export const pierState=(env:Bindings)=>call(env,'/api/pier/state')
export const pierCommand=(env:Bindings,command:Parameters<typeof pierWrite>[2]|StockCommand)=>call(env,'/api/pier/commands',command)
/** `ownCount` leaves out what buyers at the payment hold, here or in Pier: the pieces on the shelf, not what the next buyer can have. `except` is the order that is asking. */
type StockView={snapshot?:any;ownCount?:true;except?:string}
export async function catalogue(env:Bindings,view:StockView={}) {
 const {read,...found}=await catalogueForPricing(env,undefined,view)
 return {...found,items:found.items.map(item=>{
  const {digitalFile,available,itemId,...listing}=item
  return digitalFile?{...listing,digital:true as const,quantityLimit:1000,available:undefined,itemId:undefined}
   :{...listing,digital:undefined,available,itemId}
 })}
}
export function stockLookup(env:Bindings,state:any) {
  if(!Array.isArray(state.items)||!Array.isArray(state.locations)||!Array.isArray(state.positions)||!Array.isArray(state.parties)) fail('PIER_RESPONSE','Pier stock response is incomplete.',502)
  if(!state.parties.some((p:any)=>p.id===env.PIER_CUSTOMER_ID&&p.kind==='customer')) fail('PIER_CUSTOMER','Select an existing Pier customer for shop orders.',503)
  const bins=new Set(state.locations.filter((l:any)=>l.kind==='bin').map((l:any)=>l.id))
  return (sku:string)=>{
   const item=state.items.find((i:any)=>i.sku===sku&&!i.archived)
   if(!item) return null
   return {itemId:item.id as string,available:format(state.positions.filter((x:any)=>x.itemId===item.id&&x.status==='sellable'&&bins.has(x.locationId)).reduce((sum:bigint,x:any)=>sum+decimal(x.available),0n))}
  }
}
export async function catalogueForPricing(env:Bindings,skus?:string[],view:StockView={}) {
 const now=Date.now(),listings=(await products(env.DB)).filter(p=>listingState(p.value,now)==='published')
 // An unpublished shop has no stock promises to ask Pier about.
 if(!listings.length) return {items:[],products:[],observedAt:new Date().toISOString(),checkoutReady:false,read:undefined}
 const entriesToPrice=listings.flatMap(({value})=>sellables(value)).filter(entry=>!skus||skus.includes(entry.sku))
 let stock:(sku:string)=>{itemId:string;available:string;held?:Held}|null=()=>null,read:StockRead|undefined
 if(entriesToPrice.some(entry=>!entry.variant?.digitalFile)) {
  const holds=view.ownCount?undefined:await readHolds(env.DB,view.except),state=view.snapshot??await pierState(env)
  const count=stockLookup(env,state)
  if(holds) {
   const applied=applyHolds(holds,state)
   stock=netStock(count,applied);read=applied.read
  } else {
   const held=heldInPier(state)
   stock=sku=>{const found=count(sku),more=found&&held.get(found.itemId);return more?{...found,available:format(decimal(found.available)+more)}:found}
  }
 }
 const entries=listings.map(p=>listingEntries(p.value,stock)).filter(entry=>entry.items.length)
 return {items:entries.flatMap(entry=>entry.items),products:entries.map(entry=>entry.product),observedAt:new Date().toISOString(),checkoutReady:paymentsReady(env),read}
}
/** What this shop's checkouts hold in Pier, by item. Pier's free count is without it. */
function heldInPier(state:any) {
 const held=new Map<string,bigint>()
 for(const hold of Array.isArray(state.checkoutHolds)?state.checkoutHolds:[]) if(hold?.status==='held')
  for(const {itemId,quantity} of hold.lines??[]) held.set(itemId,(held.get(itemId)??0n)+decimal(quantity))
 return held
}
/** The same count for goods the shop may not offer. */
export const freeStock=(env:Bindings,state:any,holds:Awaited<ReturnType<typeof readHolds>>)=>netStock(stockLookup(env,state),applyHolds(holds,state))
/** Whether Pier's count still covers what only this shop holds, for these goods. */
export function coversOwnHolds(state:any,holds:Awaited<ReturnType<typeof readHolds>>,find:ReturnType<typeof stockLookup>,skus:string[]) {
 const {units}=applyHolds(holds,state)
 return skus.every(sku=>{const found=find(sku);return !!found&&decimal(found.available)>=BigInt(units.get(found.itemId)?.all??0)*SCALE})
}
/** What the next buyer can have: Pier's count less what other orders hold (stock-holds.ts). */
function netStock(count:ReturnType<typeof stockLookup>,{units,read}:ReturnType<typeof applyHolds>) {
 return (sku:string)=>{
  const found=count(sku)
  if(!found) return null
  const pier=decimal(found.available),holds=units.get(found.itemId)
  read.free.set(found.itemId,Number(pier/SCALE))
  if(!holds) return found
  const left=pier-BigInt(holds.all)*SCALE
  return {...found,available:format(left>0n?left:0n),...(holds.atPayment?{held:holds.atPayment}:{})}
 }
}
export function assertOriginalPier(env:Bindings,order:Order):asserts order is Order & {pierOrigin:string;pierCustomerId:string} { if(pierOrigin(env)!==order.pierOrigin||env.PIER_CUSTOMER_ID!==order.pierCustomerId) fail('PIER_CHANGED','Reconnect the original Pier installation and shop customer before reconciling this order.') }
export const originalReservationAttempted='EXISTS(SELECT 1 FROM st_pier_work WHERE id=? AND attempts>0)'

/** Read the original reservation and replacement availability together. */
export async function substitutionStock(env:Bindings,order:Order) {
 assertOriginalPier(env,order)
 const state=await pierState(env)
 if(!Array.isArray(state.orders)||!Array.isArray(state.shipments)) fail('PIER_RESPONSE','Pier order and shipment evidence is missing.',502)
 if(!order.reservation) {
  if(await env.DB.prepare(`SELECT 1 WHERE ${originalReservationAttempted}`).bind(originalReservationWork(order.id)).first()
   ||state.orders.some((entry:any)=>entry.channelPayment?.orderReference===order.id))
   fail('SUBSTITUTION_RESERVATION','Reconcile the original reservation attempt before offering a replacement.')
 } else {
  const original=state.orders.find((entry:any)=>entry.id===order.reservation?.id)
  if(!original||(original.customerId!==undefined&&original.customerId!==order.pierCustomerId)
   ||!Array.isArray(original.lines)||!original.lines.length||original.lines.length!==order.reservation.lines.length
   ||!order.reservation.lines.every(saved=>original.lines.filter((line:any)=>line.id===saved.id&&line.itemId===saved.itemId&&decimal(line.quantity)===decimal(saved.quantity)).length===1))
   fail('PIER_RESPONSE','Pier could not confirm the original order and its reservation lines.',502)
  if(original.lines.some((line:any)=>decimal(line.reserved)>0n||decimal(line.dispatched)>0n||decimal(line.cancelled)>0n)
   ||state.shipments.some((shipment:any)=>shipment.orderId===original.id))
   fail('SUBSTITUTION_RESERVATION','The original order has stock or warehouse activity. Review it in Pier before offering a replacement.')
 }
 const stock=await catalogue(env,{snapshot:state,except:order.id})
 return {...stock,items:stock.items.filter(item=>!item.digital)}
}
/** A paid order takes over the pieces its checkout holds. Pier refuses a hold it no longer knows, and an order that was
 * entered without it. A payment is never lost to that: the same command goes on without what Pier refused. */
async function createFromHold(env:Bindings,command:any,hold:NonNullable<Order['hold']>['pier']) {
 const {holdId,shipTo}={holdId:hold?.id,shipTo:hold?.shipTo},ways=[...(holdId?[{holdId,...(shipTo?{shipTo}:{})}]:[]),...(shipTo?[{shipTo}]:[]),{}]
 for(const [index,way] of ways.entries()) {
  try { return await call(env,'/api/pier/commands',{...command,payload:{...command.payload,...way}}) }
  catch(error) {
   if(index===ways.length-1||!(error instanceof Problem)||!['NOT_FOUND','HOLD_USED','IDEMPOTENCY'].includes(error.pier?.code??'')) throw error
  }
 }
}
type DispatchGuard={checkStock:(state:any)=>void;claim:(attempt:D1PreparedStatement)=>Promise<void>}
async function commandWork(env:Bindings,o:Order,command:Parameters<typeof pierWrite>[2],providerCorrelation:string,guard?:DispatchGuard) {
 assertOriginalPier(env,o)
 // The journal keeps the sale itself. A hold only says which pieces to take, so it is no part of that.
 const hold=command.commandId===originalReservationWork(o.id)?o.hold?.pier:undefined
 return pierWrite(env,{orderId:o.id,pierOrigin:o.pierOrigin,pierCustomerId:o.pierCustomerId,providerCorrelation},command,
  async original=>(await (hold?createFromHold(env,original,hold):call(env,'/api/pier/commands',original))).result,
  async ()=>{
   assertOriginalPier(env,o)
   const state=await pierState(env)
   if(!Array.isArray(state.orders)||!Array.isArray(state.shipments)) fail('PIER_RESPONSE','Pier recovery requires a readable current order and shipment state.',502)
   guard?.checkStock(state)
  },guard?.claim)
}
// Pier keeps sales in US dollars. It reserves another currency's goods without a price or
// payment, so an amount never appears there under the wrong currency; Stall keeps the money.
const sharesMoney=(o:Order)=>o.currency==='usd'
const pierMoney=(o:Order)=>sharesMoney(o)?{currency:o.currency.toUpperCase()}:{}
export async function reserveOrder(env:Bindings,o:Order) {
 assertOriginalPier(env,o)
 const lines=physicalLines(o.lines)
 const result=await commandWork(env,o,{commandId:originalReservationWork(o.id),type:'order.create',payload:{customerId:o.pierCustomerId,channel:'stall',...pierMoney(o),lines:lines.flatMap(l=>{if(!sharesMoney(o))return [{itemId:l.itemId,quantity:String(l.quantity)}];const cents=netLineCents(o,l),unit=Math.floor(cents/l.quantity),extra=cents%l.quantity;return [{itemId:l.itemId,quantity:l.quantity-extra,price:unit},{itemId:l.itemId,quantity:extra,price:unit+1}].filter(b=>b.quantity>0).map(b=>({...b,quantity:String(b.quantity),price:(b.price/100).toFixed(2)}))})}},o.id)
 if(typeof result?.id!=='string') fail('PIER_RESPONSE','Pier did not return the reserved order. Reconcile the same order to recover it.',502)
 // Pier's order contains merchandise only. Allocate that portion of the verified
 // charge to it; the separate shipping charge and gross payment remain in Stall.
 const merchandiseCents=lines.reduce((sum,line)=>sum+netLineCents(o,line),0)
 if(o.payment?.intentId&&sharesMoney(o)) await commandWork(env,o,{commandId:`stall-payment-${o.id}`,type:'order.channelPayment',payload:{orderId:result.id,payment:{provider:'stripe',reference:o.payment.intentId,amount:(merchandiseCents/100).toFixed(2),currency:o.currency.toUpperCase(),paidAt:o.payment.paidAt,orderReference:o.id}}},o.payment.intentId)
 return result
}
/** An accepted exchange sets the replacement aside under its own deterministic Pier command; replay after a lost response returns the original reservation. */
export async function reserveExchange(env:Bindings,o:Order,caseId:string,lines:{sku:string;quantity:number;unitCents:number}[]) {
 assertOriginalPier(env,o)
 const commandId=`stall-exchange-${caseId}`,journaled=await env.DB.prepare('SELECT 1 FROM st_pier_work WHERE id=?').bind(commandId).first()
 const stock=await catalogue(env)
 const wanted=lines.map(line=>{
  const item=stock.items.find(entry=>entry.sku===line.sku)
  if(!item?.itemId||(!journaled&&BigInt(line.quantity)*SCALE>decimal(item.available))) fail('EXCHANGE_STOCK',`${line.sku} is no longer available in the requested quantity. Refuse the exchange or offer a return.`)
  return {itemId:item.itemId,quantity:line.quantity,unitCents:line.unitCents}
 })
 const result=await commandWork(env,o,{commandId,type:'order.create',payload:{customerId:o.pierCustomerId,channel:'stall',...pierMoney(o),lines:wanted.map(l=>({itemId:l.itemId,quantity:String(l.quantity),...(sharesMoney(o)?{price:(l.unitCents/100).toFixed(2)}:{})}))}},caseId)
 if(typeof result?.id!=='string'||!fullyReserved(result,wanted as unknown as Line[])) fail('PIER_RESPONSE','Pier did not reserve the full replacement. Try the same decision again to recover it.',502)
 return {pierOrderId:result.id as string,lines:lines.map(({sku,quantity})=>({sku,quantity}))}
}
export function fullyReserved(result:any,lines:Line[],splitLines=false) {
 return Array.isArray(result?.lines)&&(splitLines?result.lines.length>=lines.length&&result.lines.length<=lines.length*2:result.lines.length===lines.length)&&result.lines.every((x:any)=>lines.some(l=>l.itemId===x.itemId))&&lines.every(l=>{
  const matches=result.lines.filter((x:any)=>x.itemId===l.itemId)
  return (splitLines?matches.length>=1&&matches.length<=2:matches.length===1)&&matches.reduce((n:bigint,x:any)=>n+decimal(x.quantity),0n)===BigInt(l.quantity)*SCALE&&matches.reduce((n:bigint,x:any)=>n+decimal(x.reserved),0n)===BigInt(l.quantity)*SCALE&&matches.every((x:any)=>decimal(x.quantity)>0n&&decimal(x.cancelled)===0n&&decimal(x.dispatched)===0n)
 })
}
export function reservedShipmentLines(o:Order):ShipmentLine[] {
 return (o.reservation?.lines??[]).map(line=>{
  if(typeof line?.id!=='string'||!physicalLines(o.lines).some(l=>l.itemId===line.itemId))fail('PIER_RESPONSE','Pier order line is missing. Reconcile this order first.',502)
  return {orderLineId:line.id,itemId:line.itemId,quantity:line.quantity}
 })
}
export function remainingShipmentLines(o:Order):ShipmentLine[] {
 const shipped=new Map<string,bigint>()
 for(const dispatch of o.shipment?.dispatches??[]) for(const line of dispatch.lines??[])
  shipped.set(line.orderLineId,(shipped.get(line.orderLineId)??0n)+decimal(line.quantity))
 return reservedShipmentLines(o).flatMap(line=>{
  const remaining=decimal(line.quantity)-(shipped.get(line.orderLineId)??0n)
  return remaining>0n?[{...line,quantity:format(remaining)}]:[]
 })
}
export function allocateShipment(o:Order,wanted:Map<string,bigint>):ShipmentLine[] {
 const quantities=new Map(wanted)
 const lines=remainingShipmentLines(o).flatMap(line=>{
  const requested=quantities.get(line.itemId)??0n,available=decimal(line.quantity)
  if(!requested) return []
  const take=requested<available?requested:available
  quantities.set(line.itemId,requested-take)
  return [{...line,quantity:format(take)}]
 })
 if([...quantities.values()].some(quantity=>quantity>0n)) fail('SHIPMENT_QUANTITY','The parcel exceeds the quantities remaining to ship. Review its quantities.')
 return lines
}
// Drafts made before parcel selection still approve the original whole reservation.
export const approvedShipmentLines=(o:Order)=>o.shipment?.lines??reservedShipmentLines(o)
export function matchesShipment(o:Order,result:any,reference=o.shipment?.reference,lines=approvedShipmentLines(o)) {
 return typeof result?.id==='string'&&result.orderId===o.reservation?.id&&result.reference===reference&&Array.isArray(result.lines)&&result.lines.length===lines.length&&lines.every(line=>{
  const matches=result.lines.filter((candidate:any)=>candidate.orderLineId===line.orderLineId&&candidate.itemId===line.itemId)
  return matches.length===1&&decimal(matches[0].quantity)===decimal(line.quantity)
 })
}
export async function dispatchOrder(env:Bindings,o:Order,pickup?:{commandId:string;reference:string},guard?:DispatchGuard) {
 assertOriginalPier(env,o)
 const dispatch=pickup??(o.shipment&&{commandId:`stall-ship-${o.shipment.id}`,reference:o.shipment.reference})
 if(!o.reservation||!dispatch) fail('RESERVATION','Reserve stock and approve dispatch first.')
 const lines=(pickup?reservedShipmentLines(o):approvedShipmentLines(o)).map(({orderLineId,quantity})=>({orderLineId,quantity}))
 return commandWork(env,o,{commandId:dispatch.commandId,type:'dispatch.create',payload:{orderId:o.reservation.id,shipmentReference:dispatch.reference,lines}},o.reservation.id,guard)
}
