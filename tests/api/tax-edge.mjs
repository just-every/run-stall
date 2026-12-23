import assert from 'node:assert/strict'
import { breakdown,nontaxable,summary,taxOf } from './tax-edge-rules.mjs'
import { transactionEdge } from './tax-edge-transactions.mjs'
// Stripe's HTTP boundary only. Calculations have no top-level metadata;
// original-intent correlation lives on calculation line items.
// `lost…` faults record the write and answer 503. `cut…` faults record it and break the answer off. Both happen once.
export function taxEdge({key='synthetic-stall-806',addressSource='shipping',states=['TX','CA']}={}) {
 const calculations=new Map(),transactions=new Map(),calls=[],answers=new Map(),live=/^(sk|rk)_live_/.test(key)
 let fault=null,ready=true,registered=true,malformed=false
 const edge={calculations,transactions,calls,states,expiresAt:1900000000,transactionTime:1791000000,set fault(value){fault=value},set ready(value){ready=value},set registered(value){registered=value},set malformed(value){malformed=value},async handle(request) {
  const url=new URL(request.url);assert.equal(url.origin,'https://api.stripe.com')
  calls.push({path:url.pathname,method:request.method})
  assert.equal(request.headers.get('authorization'),'Bearer '+key)
  if(fault==='credential')return Response.json({error:'synthetic-stall-key-refused'},{status:403})
  if(fault==='offline')return Response.json({error:'synthetic-stall-provider-failure'},{status:503})
  if(request.method==='GET')return read(url.pathname)
  const text=await request.text(),idempotencyKey=request.headers.get('idempotency-key');assert.ok(idempotencyKey)
  // Stripe answers a key it has seen with its first answer, failures included, and refuses the key for another request.
  const seen=answers.get(idempotencyKey)
  if(seen)return seen.text===text?Response.json(seen.body,{status:seen.status}):Response.json({error:{type:'idempotency_error',message:'This key belongs to another request.'}},{status:400})
  const answer=write(url.pathname,new URLSearchParams(text)),kind=url.pathname.endsWith('/create_from_calculation')?'-sale':url.pathname.endsWith('/create_reversal')?'-reversal':''
  const once=fault;if(once==='lost'+kind||once==='cut'+kind)fault=null
  if(once==='lost'+kind)Object.assign(answer,{status:503,body:{error:'synthetic-stall-lost-response'}})
  // Only a request that passed Stripe's validation keeps its answer.
  if(answer.status!==400)answers.set(idempotencyKey,{text,...answer})
  return once==='cut'+kind?new Response('{"id":"tax'):Response.json(answer.body,{status:answer.status})
 }}
 const record=transactionEdge({calculations,transactions,edge,live})
 function read(path) {
  if(path==='/v1/account')return Response.json({id:'acct_syntheticstall806',country:'US'})
  if(path==='/v1/tax/settings')return Response.json({status:ready?'active':'pending',livemode:live,head_office:{address:ready?{line1:'synthetic-stall-head-office'}:{}},defaults:{tax_code:ready?'txcd_99999999':null}})
  if(path==='/v1/tax/registrations')return Response.json({object:'list',has_more:false,data:registered?edge.states.map(state=>({id:'synthetic-stall-registration-'+state,status:'active',livemode:live,country:'US',country_options:{us:{state,type:'state_sales_tax'}}})):[]})
  const [,,,kind,id,part]=path.split('/'),found=kind==='transactions'?transactions.get(id):calculations.get(id)
  if(!found)return Response.json({error:{type:'invalid_request_error',code:'resource_missing'}},{status:404})
  if(part==='line_items')return Response.json({object:'list',has_more:false,data:found.items??found.line_items.data})
  return Response.json(kind==='transactions'?found:found.calculation)
 }
 function write(path,form) {
  if(path!=='/v1/tax/calculations') {
   const answer=record(form,path.endsWith('/create_from_calculation'))
   if(answer.status===200)transactions.set(answer.body.id,answer.body)
   return answer
  }
  assert.ok(![...form.keys()].some(key=>key.startsWith('metadata[')))
  assert.equal(form.get('currency'),'usd');assert.equal(form.get('customer_details[address_source]'),addressSource)
  const address=prefix=>Object.fromEntries(['line1','line2','city','state','postal_code','country'].flatMap(key=>form.has(prefix+`[${key}]`)?[[key,form.get(prefix+`[${key}]`)]]:[]))
  const destination=address('customer_details[address]'),shipFrom=address('ship_from_details[address]')
  assert.ok(destination.line1&&shipFrom.line1)
  if(destination.line1==='synthetic-stall-nowhere')return {status:400,body:{error:{type:'invalid_request_error',code:'customer_tax_location_invalid',message:'The customer location is not recognized.'}}}
  const items=[]
  for(let i=0;form.has(`line_items[${i}][amount]`);i++) {
   const field=key=>form.get(`line_items[${i}][${key}]`),amount=Number(field('amount')),code=field('tax_code')
   assert.equal(field('tax_behavior'),'exclusive');assert.match(code,/^txcd_\d{8}$/)
   items.push({id:'tax_li_'+i,object:'tax.calculation_line_item',livemode:live,reference:field('reference'),amount,quantity:Number(field('quantity')),tax_code:code,tax_behavior:'exclusive',metadata:Object.fromEntries(['stall_tax_preview_id','stall_tax_intent','stall_quote_id','stall_intent'].map(key=>[key,form.get(`line_items[${i}][metadata][${key}]`)]))})
  }
  const now=Math.floor(Date.now()/1000),tax_date=Number(form.get('tax_date')??edge.transactionTime??now),shippingCents=Number(form.get('shipping_cost[amount]'))
  if(form.has('tax_date')&&Math.abs(tax_date-now)>31*86400)return {status:400,body:{error:{type:'invalid_request_error',message:'tax_date is more than 31 days away.'}}}
  const exempt=form.get('customer_details[taxability_override]')==='customer_exempt',place={destination,exempt,collecting:registered&&edge.states.includes(destination.state),combined:!form.has('expand[]')}
  for(const item of items){item.tax_breakdown=breakdown(place,item.amount,item.tax_code);item.amount_tax=taxOf(item.tax_breakdown)}
  const shipping=[...breakdown(place,shippingCents,'shipping'),...(place.collecting&&items.some(item=>item.tax_code===nontaxable)?breakdown(place,0,nontaxable):[])]
  const shipping_cost={amount:shippingCents,tax_behavior:'exclusive',amount_tax:taxOf(shipping),tax_breakdown:shipping}
  const tax=items.reduce((n,item)=>n+item.amount_tax,shipping_cost.amount_tax),subtotal=items.reduce((n,item)=>n+item.amount,shippingCents),id='taxcalc_'+String(calculations.size+1)
  const calculation={id,object:'tax.calculation',livemode:live,currency:'usd',tax_date,customer_details:{address:destination,address_source:addressSource,...(exempt?{taxability_override:'customer_exempt'}:{})},ship_from_details:{address:shipFrom},shipping_cost,expires_at:edge.expiresAt,amount_total:subtotal+tax,tax_amount_exclusive:malformed?tax+1:tax,tax_amount_inclusive:0,tax_breakdown:summary([...items.flatMap(item=>item.tax_breakdown),...shipping])}
  calculations.set(id,{calculation,items})
  return {status:200,body:calculation}
 }
 return edge
}
