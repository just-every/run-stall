import type { Bindings } from '../../auth.server'
import { Problem,type Order } from '../model'
import { readOrder,saveOrder } from '../store'

/** These wait for a person. Stall retries every other one by itself. */
export const openTaxForPerson=['TAX_DESTINATION_CHANGED','TAX_NOT_RECORDED','TAX_RECOVERY','TAX_MISMATCH']
/** SQL: an order whose tax is still open. Once the whole payment went back because its tax could not be recorded, nothing is left to do. */
export const stillOpenTax=(value='value_json')=>`json_type(${value},'$.taxOpen')='object' AND NOT EXISTS(SELECT 1 FROM json_each(${value},'$.refunds') r WHERE json_extract(r.value,'$.kind')='address_change' AND json_extract(r.value,'$.status')='succeeded')`
/** The order says that Stripe does not hold its tax, or a refund's share of it, yet, and why. */
export async function noteOpenTax(env:Bindings,id:string,error:unknown,refundId?:string) {
 if(!(error instanceof Problem)||!error.code.startsWith('TAX_')||error.code==='TAX_PENDING')return
 const order=await readOrder(env.DB,id),open=order.taxOpen
 if(open?.code===error.code&&open.refundId===refundId)return
 const next:Order={...order,taxOpen:{code:error.code,message:error.message,since:open&&open.refundId===refundId?open.since:new Date().toISOString(),...(refundId?{refundId}:{})}}
 // When another write came first, the next attempt notes it.
 try {await saveOrder(env,next,'tax.recording-open')}catch(failure) {if((await readOrder(env.DB,id)).revision===order.revision)throw failure}
}
export function settledTax(order:Order,refundId?:string):Order {
 if(!order.taxOpen||order.taxOpen.refundId!==refundId)return order
 const {taxOpen:_,...rest}=order
 return rest
}
