import type { Bindings } from '../../auth.server'
import { live } from '../access'
import { fail,Problem,requirePerson,text,type Actor } from '../model'
import { reservePaid } from '../payments'
import { readOrder } from '../store'
import { readWork,refundWork,saleWork,undoWork } from './transaction-write'
import { ensureRefundTax,ensureSaleTax } from './transactions'

/** The owner names the Stripe Tax transaction whose answer was lost. Stall reads it and checks that it is this order's. */
export async function recoverTaxTransaction(env:Bindings,actor:Actor,p:any) {
 requirePerson(actor)
 if(actor.role!=='owner')fail('FORBIDDEN','Only the owner may recover original Tax transaction evidence.',403)
 await live(env,actor)
 const order=await readOrder(env.DB,text(p.orderId,'Order ID')),providerId=text(p.transactionId,'Original Stripe Tax transaction ID',100)
 const refund=p.refundId?order.refunds.find(r=>r.id===text(p.refundId,'Refund ID')):undefined
 if(p.refundId&&!refund)fail('REFUND','Choose an existing refund.')
 const original=await readWork(env,refund?refund.failedAt&&refund.taxReversalId?undoWork(refund.id):refundWork(refund.id):saleWork(order.id))
 if(!original||original.order_id!==order.id||original.status==='prepared')fail('TAX_RECOVERY','Recovery requires an existing attempted original Tax operation. No new transaction can be created by supplying a provider ID.')
 if(refund)return ensureRefundTax(env,order,refund,providerId)
 const recorded=await ensureSaleTax(env,order,providerId)
 if(original.restored||recorded.status!=='paid')return recorded
 // The order was only waiting for its tax. When its stock cannot be held now, it stays on the work list as paid and not reserved.
 try {return await reservePaid(env,recorded,actor)}catch(error) {if(error instanceof Problem)return readOrder(env.DB,order.id);throw error}
}
