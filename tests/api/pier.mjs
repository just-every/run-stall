// Run real Pier with a real scoped Stall key; replace external network edges only.
import { existsSync, mkdirSync } from 'node:fs'
import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { resolve, join } from 'node:path'
import { build } from 'esbuild'
import { installation } from './harness.mjs'
import { clockModule } from './clock.mjs'
export const pierCommit = '7e60271bb15a905ff07acc56ff99f2a18c1c3ae0'
/** Pier v0.1.11, the first one that holds stock during a checkout and takes an order back from its shop. */
export const holdingPierCommit = '16b61220d93b5914f8adf62a80ce8f0c2d30dd8c'
const openingStock=[['MUG-BLUE','Blue ceramic mug','24.50',20],['TOWEL-NAT','Natural linen towel','18.00',20]]
export async function pierInstallation({stock=openingStock,clock,holds=false}={}) {
 const [given,folder,commit]=holds?[process.env.PIER_HOLDS_SOURCE,'.cache/pier-holds-source',holdingPierCommit]:[process.env.PIER_SOURCE,'.cache/pier-source',pierCommit]
 const source=resolve(given??folder)
 if(given) {
  await access(source).catch(error=>{
   throw new Error(`${holds?'PIER_HOLDS_SOURCE':'PIER_SOURCE'} does not provide the pinned Pier fixture (${commit}) at ${source}`,{cause:error})
  })
 } else {
  // No wait between the look and the clone: shops that start side by side share one clone.
  if(!existsSync(join(source,'.git'))) {
   mkdirSync('.cache',{recursive:true})
   execFileSync('git',['clone','--no-checkout','https://github.com/just-every/run-pier.git',source],{stdio:'pipe'})
  }
  execFileSync('git',['checkout','--detach',commit],{cwd:source,stdio:'pipe'})
 }
 const cache=resolve('.cache')
 await mkdir(cache,{recursive:true})
 // Each shard owns its entry point, so a concurrent fixture cannot truncate it during bundling.
 const directory=await mkdtemp(join(cache,'pier-worker-'))
 const entry=join(directory,'worker.ts')
 let h
 try {
  await writeFile(entry,`import {pierResponse} from ${JSON.stringify(join(source,'src/pier/api'))}; import {authResponse} from ${JSON.stringify(join(source,'src/auth.server'))}; export default {async fetch(r,e){return await pierResponse(r,e)??await authResponse(r,e)??new Response('Not found',{status:404})}}`)
  // The shop is not started yet. Inbound stock/dispatch/payment calls use real Pier.
  if(clock) {
   await writeFile(join(directory,'clocked.mjs'),clockModule('./worker.ts'))
  }
  const start=clock?join(directory,'clocked.mjs'):entry,bundled=join(directory,'pier.mjs')
  // The clone has no packages of its own. Printing and spreadsheet uploads need some that the shop does not have, and no journey here uses them.
  if(holds) await build({entryPoints:[start],outfile:bundled,nodePaths:[resolve('node_modules')],bundle:true,format:'esm',platform:'neutral',target:'es2022',external:['node:*','cloudflare:*'],loader:{'.css':'text','.svg':'text'},logLevel:'error',plugins:[{name:'paper',setup:build=>{
   build.onResolve({filter:/^(pdf-lib|@pdf-lib\/fontkit|fflate|fast-xml-parser)$/},({path})=>({path,namespace:'paper'}))
   build.onLoad({filter:/.*/,namespace:'paper'},()=>({contents:'exports.rgb=()=>({})'}))
  }}]})
  h=await installation({source,entry:holds?bundled:start,clock,base:'/api/pier',outboundService:async()=>new Response('Shop not connected yet',{status:503})})
 }finally{await rm(directory,{recursive:true,force:true})}
 try {
 const location=await h.command('location.save',{name:'Shelf A1',warehouse:'Brisbane',kind:'bin'})
 const supplier=await h.command('party.save',{name:'Clay and Cotton Supply',kind:'supplier'})
 const customer=await h.command('party.save',{name:'Online shop',kind:'customer'})
 const items=[]
 for(const [sku,name,price,count] of stock) {
  const item=await h.command('item.save',{sku,name,unit:'each',packSize:'1'})
  const po=await h.command('po.draft',{supplierId:supplier.id,promiseDate:'2026-10-20',reason:'Opening stock',lines:[{itemId:item.id,quantity:String(count),price}]})
  await h.command('po.approve',{poId:po.id,version:po.version})
  await h.command('po.commit',{poId:po.id,version:po.version})
  await h.command('receipt.create',{poId:po.id,supplierReference:'Initial delivery '+sku,lines:[{poLineId:po.lines[0].id,locationId:location.id,quantity:String(count),cost:price}]})
  items.push(item)
 }
 const channel=await h.command('channel.save',{name:'Online shop',provider:'stall',baseUrl:'https://shop.example.test',warehouse:'Brisbane',buffer:'0',credentials:{token:'test-shop-network-edge'}})
 const current=(await h.api('/api/pier/state')).channels.find(ch=>ch.id===channel.id)
 const link=await h.command('channel.stallKey',{channelId:current.id,version:current.version,customerId:customer.id})
 return Object.assign(h,{customer,items,location,channelId:channel.id,bindings:{PIER_ORIGIN:h.origin,PIER_SESSION:`pier_channel=${link.key}`,PIER_CUSTOMER_ID:customer.id}})
 }catch(error){await h.close();throw error}
}
