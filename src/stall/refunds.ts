import { paidTaxAddress,requireTaxMode,sameTaxDestination } from './tax/commerce-provider'
import { ensureRefundTax } from './tax/transactions'
import { refundAuthority } from './permissions'
import type { Bindings } from '../auth.server'
import { actorLabel,approval,canceledPartly,caseRefundDraft,fail,refundedCents,refuseUnrecorded,requirePerson,shipmentStarted,text,unrecordedRefunds,type Actor,type Order,type Refund } from './model'
import { createRefund,retrieveRefund,StripeRefusal } from './stripe'
import { readOrder,saveOrder } from './store'
import { refundValue } from './refund-values'
import { exactRevision,liveApproval } from './fulfilment'
import { staffRefundLabel,storeCreditRefundLabel } from './payment-labels'
import { observedStripeWork,refusedStripeWork,unsentStripeWork } from './integration-work'
import { beforeRefund,failureReason,GivenBack } from './stripe-refund-state'
import { live } from './access'
import { canRetryReturnRefund,returnRefundQuantities } from './returns/inspection'
import { fulfillmentStarted } from './returns/eligibility'
import { observeShipment } from './shipment-sync'
import { returnStock } from './pier-holds'
import { refundCredit } from './customers/balances'
import { sendNotices,withRefund } from './customer-notices'
function refundResult(order:Order,r:Refund,result:any):Refund {
 if(typeof result?.id!=='string'||!/^re_[A-Za-z0-9_]+$/.test(result.id)||result.object!=='refund'||result.amount!==r.amountCents||result.currency!==order.currency||result.payment_intent!==order.payment?.intentId||result.metadata?.stall_order_id!==order.id||result.metadata?.stall_refund_id!==r.id||(r.stripeId&&r.stripeId!==result.id)||!['pending','requires_action','succeeded','failed','canceled'].includes(result.status)) fail('REFUND_MISMATCH','Stripe refund does not match this approved refund.',502)
 return {...r,stripeId:result.id,status:result.status==='requires_action'?'pending':result.status,...(['failed','canceled'].includes(result.status)?{refusal:failureReason(result)}:{})}
}
/** The whole payment goes back when this order's tax can never be recorded as the buyer reviewed it. */
export async function taxNeverRecordable(env:Bindings,order:Order) {
 return !!order.tax&&!order.tax.transactionId&&(order.taxOpen?['TAX_DESTINATION_CHANGED','TAX_NOT_RECORDED'].includes(order.taxOpen.code):!await sameTaxDestination(env,order.tax,paidTaxAddress(order)))
}
/** Asked when the refund is drafted and again when it is approved: the tax may have been recorded in between. */
async function requireUnrecordable(env:Bindings,order:Order) {
 if(order.reservation||!await taxNeverRecordable(env,order))fail('REFUND_KIND','The buyer paid the tax of the address on this order, so it can be fulfilled. Once Stripe has recorded the tax, refund it like any other order.',409)
}
/** A cancellation is refunded only while the warehouse still holds the goods. */
async function unsent(env:Bindings,actor:Actor,order:Order) {
 order=await observeShipment(env,actor,order)
 if(fulfillmentStarted(order)) fail('FULFILLMENT_STARTED','Goods already left for this order, so its cancellation cannot be refunded. Use a return, or refund the items on the order.')
 return order
}
async function prepareReturnRefund(env:Bindings,actor:Actor,order:Order,p:any) {
 if(actor.businessTool!=='stall.return.prepare_refund'||!actor.businessConsent||!actor.businessGuards) requirePerson(actor)
 if(actor.agent) {
  exactRevision(order,p)
  if(p.retryRefundId!==undefined||order.refunds.some(r=>r.status==='draft'||r.returnCaseId===p.caseId))
   fail('REFUND_PENDING','Keep existing refund drafts and attempts for a person to resolve.')
 }
 if(Object.keys(p).some(key=>!['orderId','revision','caseId','reason','retryRefundId'].includes(key)))
  fail('INPUT','Supply the return case, reviewed order and reason. Refund quantities come from the inspection.',400)
 const caseId=text(p.caseId,'Return case',100),reason=text(p.reason,'Refund reason',500)
 const retryId=p.retryRefundId===undefined?undefined:text(p.retryRefundId,'Refund to retry',100)
 if(order.erasedAt) fail('NOT_FOUND','Return case not found.',404)
 const cancellation=!!await env.DB.prepare("SELECT 1 FROM st_return_cases WHERE id=? AND order_id=? AND kind='cancellation' AND state='accepted'").bind(caseId,order.id).first()
 const lines=cancellation?[]:await returnRefundQuantities(env.DB,caseId,order.id)
 function existingRefund(current:Order) {
  const attempts=current.refunds.filter(refund=>refund.returnCaseId===caseId)
  const previous=retryId===undefined?-1:attempts.findIndex(refund=>refund.id===retryId)
  if(retryId!==undefined&&(previous===-1||!canRetryReturnRefund(attempts[previous].status)))
   fail('RETURN_REFUND_RETRY','Only a failed or canceled refund on this case can be retried.')
  const saved=attempts[previous+1]
  if(saved&&saved.reason!==reason) fail('RETURN_REFUND_RECORDED','This case already has a refund with a different reason.')
  return saved
 }
 if(existingRefund(order)) return order
 exactRevision(order,p)
 refuseUnrecorded(order)
 if(cancellation) order=await unsent(env,actor,order)
 // A parcel nobody approved will never leave now. Without it the desk offers the refund instead of the shipment.
 if(cancellation&&!shipmentStarted(order.shipment)) order={...order,shipment:undefined}
 if(caseRefundDraft(order)||order.refunds.some(r=>r.status==='pending'))
  fail('REFUND_PENDING','Complete review or reconciliation of the open refund before preparing another.')
 const draft:Refund={id:crypto.randomUUID(),...refundValue(order,cancellation?{kind:'cancellation'}:{kind:'lines',lines}),returnCaseId:caseId,reason,status:'draft',preparedBy:actorLabel(actor)}
 try {
  return await saveOrder(env,{...order,refunds:[...order.refunds.filter(r=>r.status!=='draft'),draft]},'refund.prepared',actor)
 } catch(error) {
  await live(env,actor)
  const current=await readOrder(env.DB,order.id)
  if(!actor.agent&&!current.erasedAt&&existingRefund(current)) return current
  throw error
 }
}
/** A file is given back with its own line, or once the whole payment went back, here, in Stripe itself or through the customer's bank. */
export function downloadRefunded(order:Order,sku:string) {
 const returned=refundedCents(order)+unrecordedRefunds(order).reduce((sum,refund)=>refund.pending&&refund.dispute?sum+refund.amountCents:sum,0)
 return returned>0&&returned>=order.totalCents||order.refunds.some(refund=>refund.status==='succeeded'&&(refund.kind==='address_change'||refund.lines.some(line=>line.sku===sku)))
}

function digitalRefund(order:Order,refund:Pick<Refund,'kind'|'lines'>|undefined) {
 return !!refund&&(!refund.kind||refund.kind==='lines')&&refund.lines.length>0&&refund.lines.every(line=>order.lines.some(item=>item.sku===line.sku&&item.digitalFile))
}

export async function refundCommand(env:Bindings,actor:Actor,type:string,p:any) {
 let order=await readOrder(env.DB,text(p.orderId,'Order'))
 if(actor.businessConsent && (order.erasedAt || !order.payment)) fail('NOT_FOUND','Order not found.',404)
 const target=p.refundId?order.refunds.find(r=>r.id===p.refundId):order.refunds.at(-1),remedy=type==='refund.prepare'?p.kind==='address_change':target?.kind==='address_change'
 const fulfilled=order.shipment?.status==='shipped'||order.status==='picked_up'||canceledPartly(order)
 if(!order.payment||(remedy&&fulfilled)) fail('REFUND',remedy?'Only an unshipped payment can be refunded for a different address.':'Confirm payment before preparing a refund.')
 const requiresShipment=()=>fail('REFUND','Ship the paid order before refunding physical items or shipping. Digital items can be refunded after payment.')
 if(type!=='refund.prepare'&&!remedy&&!fulfilled&&target?.kind!=='cancellation'&&!digitalRefund(order,target))requiresShipment()
 if(!remedy&&!fulfilled&&order.tax&&!order.tax.transactionId) fail('TAX_RECOVERY','Resolve the original sales tax transaction or use the different-address refund before refunding individual items.')
 if(type==='refund.prepare') {
  if(p.caseId!==undefined) return prepareReturnRefund(env,actor,order,p)
  if(p.retryRefundId!==undefined) fail('INPUT','Supply the return case to retry its refund.',400)
  exactRevision(order,p)
  refuseUnrecorded(order)
  if(actor.businessConsent && order.refunds.some(r=>r.status==='draft')) fail('REFUND_PENDING','Review the existing refund first.')
  if(order.refunds.some(r=>r.status==='pending')) fail('REFUND_PENDING','Reconcile the pending refund before preparing another.')
  if(caseRefundDraft(order)) fail('REFUND_PENDING','Review the return case’s prepared refund before preparing another.')
  if(p.kind==='cancellation') fail('REFUND_KIND','Prepare this refund from the accepted cancellation request.')
  const components=refundValue(order,p)
  if(!remedy&&!fulfilled&&!digitalRefund(order,components))requiresShipment()
  if(components.kind==='address_change')await requireUnrecordable(env,order)
  if(p.cause!==undefined&&(p.cause!=='lost_parcel'||components.kind!=='goodwill'||!order.shipment?.dispatches?.length)) fail('INPUT','Lost parcel is the cause of a goodwill refund on an order that was sent.',400)
  const draft:Refund={id:crypto.randomUUID(),...components,...(p.cause?{cause:'lost_parcel' as const}:{}),reason:text(p.reason,'Refund reason',500),status:'draft',preparedBy:actorLabel(actor)}
  return saveOrder(env,{...order,refunds:[...order.refunds.filter(r=>r.status!=='draft'),draft]},'refund.prepared',actor)
 }
 requirePerson(actor)
 let refund=p.refundId?order.refunds.find(r=>r.id===p.refundId):order.refunds.at(-1)
 if(!refund) fail('REFUND','Prepare and review a refund first.')
 refundAuthority(actor,refund.amountCents,refund.preparedBy)
 if(refund.status==='succeeded')return ensureRefundTax(env,order,refund)
 if(['failed','canceled'].includes(refund.status))return order
 const allowCreate=refund.status==='draft'
 if(refund.status==='draft') {
  exactRevision(order,p)
  refuseUnrecorded(order)
  if(refund.kind==='cancellation') order=await unsent(env,actor,order)
  if(refund.kind==='address_change')await requireUnrecordable(env,order)
  refund={...refund,status:'pending',approval:approval(actor,order.revision),startedAt:new Date().toISOString()}
  order=await saveOrder(env,{...order,refunds:order.refunds.map(r=>r.id===refund!.id?refund!:r)},'refund.approved',actor)
 } else {
  if(p.revision!==order.revision&&p.revision!==refund.approval?.revision) fail('CHANGED','Review the current refund before resuming.')
  if(p.revision===order.revision&&(refund.approval?.by!==actor.id||refund.approval?.version!==actor.version)) {
   refund={...refund,approval:approval(actor,order.revision)}
   order=await saveOrder(env,{...order,refunds:order.refunds.map(r=>r.id===refund!.id?refund!:r)},'refund.reapproved',actor)
  }
 }
 return finishRefund(env,actor,order,refund,undefined,allowCreate)
}
/** A refund that closes the order also gives its stock back in Pier. When Stripe's answer got lost, the minute's run does it. */
export async function finishRefund(...given:Parameters<typeof payRefund>) {
 const [env,,order]=given
 try {return await returnStock(env,await payRefund(...given))}
 catch(error) {await returnStock(env,await readOrder(env.DB,order.id));throw error}
}
async function payRefund(env:Bindings,actor:Actor,order:Order,r:Refund,recoveredStripeId?:string,allowCreate=false) {
 if(order.tax)requireTaxMode(env,order.tax)
 refundAuthority(actor,r.amountCents,r.preparedBy)
 await liveApproval(env,actor,r.approval,'finance')
 if(order.payment?.source==='store_credit') {
  const next:Refund={...r,status:'succeeded',source:'store_credit',label:storeCreditRefundLabel}
  const paid=withRefund(env,order,next)
  order=await saveOrder(env,paid.order,'refund.store-credit-restored',actor,'store_credit',{
   before:refundCredit(env.DB,order.id,r.id,r.amountCents,actor.id,new Date().toISOString()),after:paid.after
  })
  return sendNotices(env,await ensureRefundTax(env,order,next))
 }
 if(order.payment?.source==='staff') {
  const paid=withRefund(env,order,{...r,source:'staff',label:staffRefundLabel,status:'succeeded'})
  return sendNotices(env,await saveOrder(env,paid.order,'refund.staff-recorded',actor,'stripe',{before:[],after:paid.after}))
 }
 let result:any
 try {result=r.stripeId||recoveredStripeId?await retrieveRefund(env,r.stripeId??recoveredStripeId!):await createRefund(env,order,r,allowCreate,()=>beforeRefund(env,order,r))}
 catch(error) {
  if(error instanceof GivenBack) {
   // The yes was for another balance. The refund is a draft again and the order shows what Stripe holds.
   const {seen}=error,{approval:_,startedAt:__,...draft}=r
   await saveOrder(env,{...seen.order,refunds:seen.order.refunds.map(x=>x.id===r.id?{...draft,status:'draft'}:x)},'refund.held-back',actor,'stripe',{before:unsentStripeWork(env.DB,`stall-refund-${r.id}`),after:seen.after})
  }
  if(!(error instanceof StripeRefusal)) throw error
  const {refusal}=error
  return saveOrder(env,{...order,refunds:order.refunds.map(x=>x.id===r.id?{...r,status:'failed',refusal}:x)},'refund.refused',actor,'stripe',{before:[],after:()=>[refusedStripeWork(env.DB,`stall-refund-${r.id}`)]})
 }
 const next=refundResult(order,r,result)
 await observedStripeWork(env.DB,`stall-refund-${r.id}`,next.stripeId!)
 const paid=withRefund(env,order,next)
 order=await saveOrder(env,paid.order,`refund.${next.status}`,actor,'stripe',{before:[],after:paid.after})
 return sendNotices(env,await ensureRefundTax(env,order,next))
}
