import type { Bindings } from '../../auth.server'
import { digest } from '../access'
import { fail,integer,type Order } from '../model'
import { commerceCall,requireTaxMode,taxLive,TaxFailure } from './commerce-provider'
import { stripeAccount } from './readiness'

export type Work={id:string;order_id:string;kind:string;intent_hash:string;status:string;provider_id:string|null;attempted_at:string|null;result_json:string|null;restored:number}
/** `unknown`: an earlier request may have been recorded although its answer was lost. */
type Attempt={attempts:number;key:number;keyAt?:string;unknown?:boolean;postedAt?:number}
export const saleWork=(orderId:string)=>'stall-tax-sale-'+orderId
export const refundWork=(refundId:string)=>'stall-tax-refund-'+refundId
export const undoWork=(refundId:string)=>refundWork(refundId)+'-undo'
export const saleForm=(orderId:string,calculationId:string)=>new URLSearchParams({calculation:calculationId,reference:saleWork(orderId)})
export const readWork=(env:Bindings,id:string)=>env.DB.prepare('SELECT * FROM st_tax_transactions WHERE id=?').bind(id).first<Work>()
export const intentOf=(form:URLSearchParams)=>digest(form.toString())
const attemptOf=(work:Work):Attempt=>work.result_json?JSON.parse(work.result_json):work.status==='prepared'?{attempts:0,key:0}:{attempts:1,key:0,keyAt:work.attempted_at!,unknown:true}

/** One request at a time. Stripe repeats its first answer for the same key for a day, and it accepts each reference once
 * across all transactions, so a request whose answer was lost can be sent again without recording a tax twice. */
async function send(env:Bindings,work:Work,kind:'sale'|'refund',form:URLSearchParams,order:Order) {
 if(work.status!=='prepared'&&Date.now()-Date.parse(work.attempted_at??'')<20000)fail('TAX_PENDING','Stripe is still being asked to record this tax. Try again in a moment.',503)
 // The shop an archived order came from may have recorded this after the archive was made.
 const prior:Attempt={...attemptOf(work),...(order.trackingMailRestored?{unknown:true}:{})},paid=kind==='sale'&&order.payment?.paidAt?Math.floor(Date.parse(order.payment.paidAt)/1000):0,at=new Date().toISOString()
 // The same key must carry the same request. Once Stripe has dropped a key, only the reference guards against a second record.
 const reused=!!prior.keyAt&&Date.parse(prior.keyAt)>Date.now()-23*3600000,key=prior.keyAt&&!reused?prior.key+1:prior.key
 // A sale recorded late still belongs to the day it was paid.
 const postedAt=reused?prior.postedAt:paid&&Date.now()/1000-paid>3600?paid:undefined
 const next:Attempt={attempts:prior.attempts+1,key,keyAt:reused?prior.keyAt:at,unknown:true,...(postedAt?{postedAt}:{})}
 const claim=await env.DB.prepare("UPDATE st_tax_transactions SET status='uncertain',attempted_at=?,result_json=? WHERE id=? AND provider_id IS NULL AND restored=0 AND attempted_at IS ?").bind(at,JSON.stringify(next),work.id,work.attempted_at).run()
 if(claim.meta.changes!==1)fail('TAX_PENDING','Stripe is still being asked to record this tax. Try again in a moment.',503)
 const remember=(attempt:Attempt)=>env.DB.prepare('UPDATE st_tax_transactions SET result_json=? WHERE id=? AND attempted_at=? AND provider_id IS NULL').bind(JSON.stringify(attempt),work.id,at).run()
 const body=new URLSearchParams(form)
 if(postedAt)body.set('posted_at',String(postedAt))
 try {return await commerceCall(env,kind==='sale'?'/tax/transactions/create_from_calculation':'/tax/transactions/create_reversal',body,work.id+(next.key?'-'+next.key:''))}
 catch(error) {
  if(!(error instanceof TaxFailure))throw error
  if(!error.refused){if(error.answered>=500)await remember({attempts:next.attempts,key:next.key+1,unknown:true});throw error}
  // A refusal has the same answer under the same key, so what the owner corrects at Stripe needs a new one.
  await remember({attempts:next.attempts,key:next.key+1,unknown:!!prior.unknown})
  if(error.answered===400&&prior.unknown)fail('TAX_RECOVERY',`Stripe refuses to record this tax, and ${order.trackingMailRestored?'the shop this order was moved from':'an earlier request whose answer was lost'} may already have recorded it. In Stripe, open Tax, then Transactions, and look for the reference ${work.id}. Enter its transaction ID on this order.`)
  throw error
 }
}
async function known(env:Bindings,transactionId:string,reference:string) {
 try {return await commerceCall(env,'/tax/transactions/'+encodeURIComponent(transactionId))}
 catch(error) {
  if(error instanceof TaxFailure&&error.answered===404)fail('TAX_RECOVERY',`The connected Stripe account has no tax transaction ${transactionId}. In Stripe, open Tax, then Transactions, and look for the reference ${reference}.`,503)
  throw error
 }
}
/** Records an order's tax, or its return, at Stripe. A known transaction is only read. */
export async function transactionWrite(env:Bindings,order:Order,id:string,kind:'sale'|'refund',form:URLSearchParams,recoveredId?:string,reverses=order.tax!.transactionId) {
 const tax=order.tax!
 requireTaxMode(env,tax)
 if(await stripeAccount(env)!==tax.accountId)fail('TAX_ACCOUNT','Reconnect the original Stripe account before recording this order’s tax transaction.',503)
 const hash=await intentOf(form)
 await env.DB.prepare("INSERT OR IGNORE INTO st_tax_transactions(id,order_id,kind,intent_hash,status) VALUES(?,?,?,?,'prepared')").bind(id,order.id,kind,hash).run()
 const work=(await readWork(env,id))!
 if(work.intent_hash!==hash||work.order_id!==order.id||work.kind!==kind)fail('TAX_MISMATCH','The original tax transaction intent differs from this order.')
 const original=work.provider_id??recoveredId
 if(work.restored&&!original)fail('TAX_RECOVERY',`This order came from an archive, so Stall records no tax for it again. In Stripe, open Tax, then Transactions, and look for the reference ${id}. Enter its transaction ID on this order.`)
 if(original&&!/^tax_[A-Za-z0-9]+$/.test(original))fail('TAX_RECOVERY','Enter the ID of the original Stripe Tax transaction. It starts with tax_.')
 const result=original?await known(env,original,id):await send(env,work,kind,form,order)
 if(typeof result?.id!=='string'||!/^tax_[A-Za-z0-9]+$/.test(result.id))fail('TAX_RESPONSE','Stripe omitted its tax transaction reference.',502)
 const keep=()=>env.DB.prepare('UPDATE st_tax_transactions SET provider_id=? WHERE id=? AND (provider_id IS NULL OR provider_id=?)').bind(result.id,id,result.id).run()
 // An ID that a person entered is kept only once Stripe shows that it belongs to this order.
 if(!original)await keep()
 if(result.object!=='tax.transaction'||result.currency!=='usd'||result.livemode!==taxLive(env)||result.reference!==id||result.type!==(kind==='sale'?'transaction':'reversal'))fail('TAX_MISMATCH','Stripe tax transaction does not match its original reference, currency and mode.',502)
 if(kind==='refund'&&result.reversal?.original_transaction!==reverses)fail('TAX_MISMATCH','The reversal does not belong to the original tax transaction.',502)
 await keep()
 const lines=await commerceCall(env,'/tax/transactions/'+encodeURIComponent(result.id)+'/line_items?limit=100')
 if(!Array.isArray(lines.data)||lines.has_more!==false)fail('TAX_RESPONSE','Stripe omitted complete tax transaction line custody.',502)
 const signed=(v:unknown)=>integer(v,'Observed transaction cents',-99999999,99999999)
 const shippingAmount=result.shipping_cost?signed(result.shipping_cost.amount):0,shippingTax=result.shipping_cost?signed(result.shipping_cost.amount_tax):0
 const observedTaxCents=lines.data.reduce((n:number,l:any)=>n+signed(l.amount_tax),shippingTax),observedTotalCents=lines.data.reduce((n:number,l:any)=>n+signed(l.amount)+signed(l.amount_tax),shippingAmount+shippingTax)
 return {...result,line_items:lines,observedTaxCents,observedTotalCents}
}
export const observedWork=(env:Bindings,id:string,result:any)=>env.DB.prepare("UPDATE st_tax_transactions SET status='observed',result_json=? WHERE id=? AND provider_id=?").bind(JSON.stringify({id:result.id,postedAt:result.posted_at}),id,result.id).run()
