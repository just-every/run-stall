import type { Bindings } from '../../auth.server'
import { commit } from '../access'
import { exactRevision } from '../fulfilment'
import { actorLabel,fail,text,type Actor } from '../model'
import { refundCommand } from '../refunds'
import { refreshShipments } from '../shipment-sync'
import { readOrder } from '../store'
import { openCase } from './cases'
import { decideReturn } from './decide'
import { requireDecider } from './policy'

/** The shop cannot send a paid order. This records an accepted cancellation, so nothing ships, the customer reads the
 * reason, and the whole refund waits for approval. A customer's own open cancellation request is accepted instead. */
export async function cancelOrder(env:Bindings,actor:Actor,p:Record<string,unknown>) {
 requireDecider(actor)
 if(Object.keys(p).some(key=>!['orderId','revision','reason'].includes(key))) fail('INPUT','Supply the order, its reviewed revision and the reason the customer will read.',400)
 const reason=text(p.reason,'Reason for the customer',500),reviewed=await readOrder(env.DB,text(p.orderId,'Order'))
 exactRevision(reviewed,p)
 if(reviewed.refunds.some(refund=>['draft','pending','succeeded'].includes(refund.status))) fail('REFUND_PENDING','This order already has a refund. Settle it before canceling the order.')
 const order=(await refreshShipments(env,actor,[reviewed])).orders[0]
 const open=()=>env.DB.prepare("SELECT id,revision,state FROM st_return_cases WHERE order_id=? AND kind='cancellation' AND state IN ('requested','accepted') ORDER BY created_at DESC LIMIT 1").bind(order.id).first<{id:string;revision:string;state:string}>()
 let current=await open()
 if(!current) {
  await openCase(env,{order,channel:'account',actor:actorLabel(actor),byShop:true,write:statements=>commit(env.DB,actor,statements)},{orderId:order.id,kind:'cancellation'})
  current=await open()
 }
 if(!current) fail('CHANGED','The order changed. Review it and cancel again.')
 if(current.state==='requested') await decideReturn(env,actor,{caseId:current.id,revision:current.revision,decision:'accept',explanation:reason})
 const {revision}=await readOrder(env.DB,order.id)
 return refundCommand(env,actor,'refund.prepare',{orderId:order.id,revision,caseId:current.id,reason})
}
