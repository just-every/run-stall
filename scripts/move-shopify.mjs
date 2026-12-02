import { mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { performance } from 'node:perf_hooks'
import { basename, dirname, join, resolve } from 'node:path'

const {values} = parseArgs({options:{
 origin:{type:'string'}, 'session-file':{type:'string'}, source:{type:'string'},
 products:{type:'string'}, 'product-currency':{type:'string'}, customers:{type:'string'}, orders:{type:'string'},
 output:{type:'string'}, 'apply-reviewed':{type:'string'},
}})
if (!values.origin || !values['session-file'] || !values.source || !values.output ||
 !['products','customers','orders'].some(kind => values[kind]))
 throw Error('Supply --origin, --session-file, --source, --output and one or more of --products, --customers, --orders. Pass --apply-reviewed REVIEW.json only after reviewing the preview.')
const output = join(await realpath(dirname(resolve(values.output))),basename(values.output))
const existingOutput = await realpath(output).catch(error => {
 if (error.code !== 'ENOENT') throw error
 return output
})
for (const name of ['session-file','apply-reviewed','products','customers','orders']) {
 if (values[name] && await realpath(values[name]) === existingOutput)
  throw Error('Choose a separate output file to preserve the source CSVs, session and review.')
}
const origin = new URL(values.origin)
if (origin.origin !== values.origin || (origin.protocol !== 'https:' &&
 !(origin.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(origin.hostname))))
 throw Error('Use the Stall HTTPS origin or an HTTP loopback origin.')
async function privateJSON(file) {
 const data = await readFile(file,'utf8')
 try { return JSON.parse(data) } catch { throw Error('A private input file contains invalid JSON.') }
}
const session = await privateJSON(values['session-file'])
if (!session || session.origin !== origin.origin || typeof session.cookie !== 'string' || !/^[\x20-\x7e]+$/.test(session.cookie))
 throw Error('The private owner session file must bind origin and cookie to this installation.')
const review = values['apply-reviewed'] ? await privateJSON(values['apply-reviewed']) : null
if (values['apply-reviewed'] && (!review?.files || review.mode !== 'preview' || review.source !== values.source || review.origin !== origin.origin))
 throw Error('Use the preview for this installation and Shopify shop.')

if (review && values.products && values['product-currency'] !== 'USD')
 throw Error('Check the base currency in Shopify settings. Applying product prices requires --product-currency USD.')
const start = performance.now()
const report = {origin:origin.origin,source:values.source,mode:review?'apply':'preview',files:{},elapsedMs:0}
async function post(path, input) {
 const response = await fetch(new URL(path,origin), {
  method:'POST',redirect:'error',signal:AbortSignal.timeout(120_000),
  headers:{'content-type':'application/json',origin:origin.origin,cookie:session.cookie},body:JSON.stringify(input),
 })
 if (!response.ok) throw Error(`${path} returned HTTP ${response.status}`)
 try { return await response.json() } catch { throw Error(`${path} returned an invalid receipt.`) }
}
async function save() {
 report.elapsedMs = Math.round(performance.now()-start)
 const scratch = await mkdtemp(join(dirname(output),'.shopify-receipt-'))
 try {
  const next = join(scratch,'receipt')
  await writeFile(next,JSON.stringify(report,null,2)+'\n',{mode:0o600})
  await rename(next,output)
 } finally { await rm(scratch,{recursive:true,force:true}) }
}
for (const kind of ['products','customers','orders']) {
 if (!values[kind]) continue
 const csv = new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(await readFile(values[kind]))
 const begin = performance.now()
 const products = kind === 'products'
 const path = products ? '/api/stall/imports' : `/api/stall/customers/shopify/${kind}`
 const input = {csv,...(products?{namespace:values.source,sourceCurrency:values['product-currency']}:{source:values.source})}
 const approved = review?.files[kind]
 if (review && !approved) throw Error(`Review the ${kind} CSV first.`)
 const current = await post(path+'/preview',input)
 const receipt = products ? current.shopify : current
 if (!receipt) throw Error('Use the full Shopify Products admin export for this command.')
 if (approved && approved.fingerprint !== current.fingerprint)
  throw Error(`${kind} differs from the reviewed CSV or destination state. Run preview again.`)
 let result = {...receipt,fingerprint:current.fingerprint}
 if (approved && products && receipt.counts.products.eligible) {
  const excludedRows = current.plan.entries.filter(entry => entry.rejection).map(entry => entry.source.location.row)
  let job = current.existingJob
  while (!job || job.state === 'applying' || job.state === 'queued') {
   const next = await post(path+'/apply',{...input,fingerprint:current.fingerprint,excludedRows})
   if (job && next.checkpoint <= job.checkpoint && next.state === job.state)
    throw Error(`Product import job ${next.id} did not advance.`)
   job = next
  }
  if (job.state !== 'completed') throw Error(`Product import job ${job.id} is ${job.state}. Inspect Move in → History.`)
  const completed = await post(path+'/preview',input)
  result = {...completed.shopify,fingerprint:completed.fingerprint,jobId:job.id}
 } else if (approved && !products) {
  result = await post(path+'/apply',{...input,fingerprint:current.fingerprint,confirmed:true})
 }
 result.elapsedMs = Math.round(performance.now()-begin)
 report.files[kind] = result
 await save()
 console.log(JSON.stringify({kind,mode:report.mode,elapsedMs:result.elapsedMs,counts:result.counts}))
}
console.log(JSON.stringify({mode:report.mode,elapsedMs:report.elapsedMs}))
