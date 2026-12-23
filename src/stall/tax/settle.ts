import type { Bindings } from '../../auth.server'
import { Problem } from '../model'
import { tellOwner } from '../order-mail'
import { reservePaid } from '../payments'
import { readOrder } from '../store'
import { requireTaxMode } from './commerce-provider'
import { openTaxForPerson } from './open-tax'
import { ensureRefundTax } from './transactions'

const refundWaits=`(json_extract(r.value,'$.status')='succeeded' AND json_extract(r.value,'$.taxReversalId') IS NULL
 AND (coalesce(json_extract(r.value,'$.taxTreatment'),'')<>'goodwill_tax_unchanged' OR NOT EXISTS(SELECT 1 FROM st_tax_postings p WHERE p.id='stall-goodwill-'||json_extract(r.value,'$.id')))
 OR json_extract(r.value,'$.failedAt') IS NOT NULL AND json_extract(r.value,'$.taxRestoredId') IS NULL AND (json_extract(r.value,'$.taxReversalId') IS NOT NULL
  OR json_extract(value_json,'$.taxOpen.refundId')=json_extract(r.value,'$.id') OR EXISTS(SELECT 1 FROM st_tax_transactions w WHERE w.id='stall-tax-refund-'||json_extract(r.value,'$.id') AND w.status<>'prepared')
  OR EXISTS(SELECT 1 FROM st_tax_postings p WHERE p.id='stall-goodwill-'||json_extract(r.value,'$.id'))))`
/** Part of the minute's job: a paid order whose tax Stripe has not recorded yet, a refund whose share it has not
 * taken back, or a failed refund whose share has to count again.
 * Every minute for an hour, then twice an hour. What a person must settle, and a restored shop, wait for that person. */
export async function settleOpenTax(env:Bindings,now=Date.now()) {
 if(!env.STRIPE_SECRET_KEY)return
 const people=openTaxForPerson.map(()=>'?').join(),tick=Math.floor(now/60000)%30===0?1:0
 const {results}=await env.DB.prepare(`SELECT id FROM st_orders WHERE json_type(value_json,'$.tax')='object' AND json_extract(value_json,'$.payment.paidAt')<?
  AND coalesce(json_extract(value_json,'$.taxOpen.code'),'') NOT IN (${people}) AND (?=1 OR coalesce(json_extract(value_json,'$.taxOpen.since'),'9')>?)
  AND NOT EXISTS(SELECT 1 FROM st_tax_commerce WHERE restored=1)
  AND NOT EXISTS(SELECT 1 FROM json_each(value_json,'$.refunds') r WHERE json_extract(r.value,'$.kind')='address_change' AND json_extract(r.value,'$.status') IN ('pending','succeeded'))
  AND (json_extract(value_json,'$.tax.transactionId') IS NULL AND json_extract(value_json,'$.erasedAt') IS NULL
   OR EXISTS(SELECT 1 FROM json_each(value_json,'$.refunds') r WHERE ${refundWaits}))
  ORDER BY json_extract(value_json,'$.taxOpen.since'),id LIMIT 20`).bind(new Date(now-60000).toISOString(),...openTaxForPerson,tick,new Date(now-3600000).toISOString()).all<{id:string}>()
 for(const {id} of results) {
  const read=await readOrder(env.DB,id)
  try {
   let order=read
   requireTaxMode(env,order.tax!)
   for(const refund of order.refunds)order=await ensureRefundTax(env,order,refund)
   // The owner's first mail could not know yet that the goods are short.
   if(!order.tax!.transactionId&&(await reservePaid(env,order)).status==='shortfall')await tellOwner(env,id,'stall-short-order')
  }
  // The order names what is still open, or another write came first. The next run asks again.
  catch(error) {if(!(error instanceof Problem)&&(await readOrder(env.DB,id)).revision===read.revision)throw error}
 }
}
