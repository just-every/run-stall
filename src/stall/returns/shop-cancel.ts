import type { Bindings } from '../../auth.server'
import { commit } from '../access'
import { exactRevision } from '../fulfilment'
import { actorLabel,fail,refuseUnrecorded,shortageDraft,text,type Actor,type Order } from '../model'
import { refundCommand } from '../refunds'
import { observeShipment } from '../shipment-sync'
import { readOrder } from '../store'
import { ensureSaleTax } from '../tax/transactions'
import { openCase } from './cases'
import { decideReturn } from './decide'
import { requireDecider } from './policy'

/** Records an accepted cancellation, so nothing ships and the customer reads the reason. A customer's own open
 * cancellation request is accepted instead. Returns the case. */
export async function acceptCancellation(env:Bindings,actor:Actor,order:Order,reason:string) {
 const open=()=>env.DB.prepare("SELECT id,revision,state FROM st_return_cases WHERE order_id=? AND kind='cancellation' AND state IN ('requested','accepted') ORDER BY created_at DESC LIMIT 1").bind(order.id).first<{id:string;revision:string;state:string}>()
 let current=await open()
 if(!current) {
  await openCase(env,{order,channel:'account',actor:actorLabel(actor),byShop:true,write:statements=>commit(env.DB,actor,statements)},{orderId:order.id,kind:'cancellation'})
  current=await open()
 }
 if(!current) fail('CHANGED','The order changed. Review it and cancel again.')
 if(current.state==='requested') await decideReturn(env,actor,{caseId:current.id,revision:current.revision,decision:'accept',explanation:reason})
 return current.id
}
/** The shop cannot send a paid order: the cancellation is recorded and the whole refund waits for approval. */
export async function cancelOrder(env:Bindings,actor:Actor,p:Record<string,unknown>) {
 requireDecider(actor)
 if(Object.keys(p).some(key=>!['orderId','revision','reason'].includes(key))) fail('INPUT','Supply the order, its reviewed revision and the reason the customer will read.',400)
 const reason=text(p.reason,'Reason for the customer',500),reviewed=await readOrder(env.DB,text(p.orderId,'Order'))
 exactRevision(reviewed,p)
 refuseUnrecorded(reviewed)
 if(reviewed.refunds.some(refund=>['draft','pending'].includes(refund.status)&&!shortageDraft(refund))) fail('REFUND_PENDING','This order already has an open refund. Finish it before canceling the order.')
 if(reviewed.refunds.some(refund=>refund.status==='succeeded')) fail('REFUND_LIMIT',reviewed.payment?.intentId
  ?'Part of this payment was already refunded, so Stall cannot draft the whole refund. Refund the rest in Stripe, then choose More actions → Record a refund made in Stripe to close the order.'
  :'Part of this payment was already refunded. Settle the rest with the customer.')
 // Goods the warehouse sent, a warehouse that cannot answer, or sales tax that Stripe has not recorded and so cannot take back, stop this before the customer is told anything.
 const order=await ensureSaleTax(env,await observeShipment(env,actor,reviewed))
 const caseId=await acceptCancellation(env,actor,order,reason)
 const {revision,refunds}=await readOrder(env.DB,order.id)
 // A refund that Stripe refused leaves the cancellation unpaid. Canceling again drafts its replacement.
 const last=refunds.findLast(refund=>refund.returnCaseId===caseId)
 return refundCommand(env,actor,'refund.prepare',{orderId:order.id,revision,caseId,reason,...(last&&['failed','canceled'].includes(last.status)?{retryRefundId:last.id}:{})})
}
