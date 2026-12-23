import type { Bindings } from '../../auth.server'
import { fail,type Order,type Refund } from '../model'
import { saveOrder } from '../store'
import { destinationChanged,paidTaxAddress,sameTaxDestination,taxDestinationHash,type TaxItem,type TaxJurisdiction } from './commerce-provider'
import { noteOpenTax,settledTax } from './open-tax'
import { currentCalculation } from './recalculation'
import { shareTreatment,takenShare } from './transactions-share'
import { postGoodwillAdjustment,postRestoredTax,postTaxTransaction,undoGoodwillAdjustment } from './transactions-postings'
import { observedWork,readWork,refundWork,saleForm,saleWork,transactionWrite,undoWork } from './transaction-write'

function matchLine(actual:any,expected:TaxItem,reversal=false) {
 if(typeof actual?.id!=='string'||!/^tax_li_[A-Za-z0-9]+$/.test(actual.id)||actual.reference!==expected.reference||actual.amount!==(reversal?-expected.amount:expected.amount)||actual.amount_tax!==(reversal?-expected.taxCents:expected.taxCents)||actual.tax_behavior!=='exclusive'||(!reversal&&(actual.quantity!==expected.quantity||actual.tax_code!==expected.taxCode))||(reversal&&actual.reversal?.original_line_item!==expected.providerLineId))fail('TAX_MISMATCH','Stripe tax line evidence differs from the original allocated amounts.',502)
}
async function recordSaleTax(env:Bindings,order:Order,recoveredId?:string):Promise<Order> {
 const id=saleWork(order.id),work=await readWork(env,id),archived=!!work?.restored
 // Stripe may already hold this sale under its first calculation. Only an unrecorded one may take a new calculation, and
 // an attempt that came from an archive waits for the ID of its transaction.
 if(!archived&&!work?.provider_id&&!recoveredId)order=await currentCalculation(env,order)
 else if(!archived&&!await sameTaxDestination(env,order.tax!,paidTaxAddress(order)))destinationChanged()
 let tax=order.tax!
 const result=await transactionWrite(env,order,id,'sale',saleForm(order.id,tax.calculationId),recoveredId)
 if(archived) {
  const destinationHash=await taxDestinationHash(env,paidTaxAddress(order))
  if(destinationHash!==await taxDestinationHash(env,result.customer_details?.address))destinationChanged()
  tax={...tax,destinationHash}
  order={...order,tax}
 }
 if(result.observedTaxCents!==tax.taxCents||result.observedTotalCents!==order.totalCents||(result.shipping_cost?.amount??0)!==(order.shippingCents??0)||(result.shipping_cost?.amount_tax??0)!==tax.shippingTaxCents||result.line_items.data.length!==tax.lines.length)fail('TAX_MISMATCH','The paid order and original Tax transaction totals differ.',502)
 const lines=tax.lines.map(line=>{const matches=result.line_items.data.filter((actual:any)=>actual.reference===line.reference);if(matches.length!==1)fail('TAX_MISMATCH','The Tax transaction has missing or duplicate lines.',502);matchLine(matches[0],line);return {...line,providerLineId:matches[0].id}})
 await postTaxTransaction(env,order,result,'sale',lines,order.shippingCents??0,tax.shippingTaxCents,tax.shippingJurisdictions)
 await observedWork(env,id,result)
 return saveOrder(env,settledTax({...order,tax:{...tax,transactionId:result.id,lines}}),'tax.sale-recorded')
}
export async function ensureSaleTax(env:Bindings,order:Order,recoveredId?:string):Promise<Order> {
 if(!order.tax||!order.payment||order.payment.source==='staff')return order
 if(order.tax.transactionId&&!recoveredId)return order
 if(recoveredId&&order.tax.transactionId&&recoveredId!==order.tax.transactionId)fail('TAX_MISMATCH','Recover only the order’s original Tax transaction reference.')
 try {return await recordSaleTax(env,order,recoveredId)}
 catch(error) {if(!recoveredId)await noteOpenTax(env,order.id,error);throw error}
}
async function reverseRefundTax(env:Bindings,order:Order,refund:Refund,recoveredId?:string):Promise<Order> {
 const share=refund.taxTreatment===shareTreatment
 if(refund.kind==='goodwill'&&!share) {await postGoodwillAdjustment(env,order,refund);return order}
 if(!order.tax?.transactionId||!share&&!refund.taxAllocation)fail('TAX_RECOVERY','The successful refund needs its original tax transaction and reviewed tax allocation.')
 const id=refundWork(refund.id),form=new URLSearchParams({mode:'partial',original_transaction:order.tax.transactionId,reference:id})
 if(share)form.set('flat_amount',String(-refund.amountCents))
 const reviewed=refund.taxAllocation
 if(!share&&reviewed) {
  reviewed.lines.forEach((line,i)=>{if(!line.providerLineId)fail('TAX_RECOVERY','Recover original transaction line IDs before reversing tax.');for(const [key,value] of Object.entries({amount:-line.amount,amount_tax:-line.taxCents,original_line_item:line.providerLineId,quantity:line.quantity,reference:line.reference}))form.set(`line_items[${i}][${key}]`,String(value))})
  if(reviewed.shippingCents) {form.set('shipping_cost[amount]',String(-reviewed.shippingCents));form.set('shipping_cost[amount_tax]',String(-reviewed.shippingTaxCents))}
 }
 const result=await transactionWrite(env,order,id,'refund',form,recoveredId),allocation=share?takenShare(order,refund,result):reviewed!
 if(result.observedTotalCents!==-refund.amountCents||result.observedTaxCents!==-allocation.taxCents||result.line_items.data.length!==allocation.lines.length||(result.shipping_cost?.amount??0)!==-allocation.shippingCents||(result.shipping_cost?.amount_tax??0)!==-allocation.shippingTaxCents)fail('TAX_MISMATCH','Stripe tax reversal differs from the successful financial refund.',502)
 if(!share)allocation.lines.forEach(line=>{const matches=result.line_items.data.filter((actual:any)=>actual.reference===line.reference);if(matches.length!==1)fail('TAX_MISMATCH','Reversal lines are incomplete.',502);matchLine(matches[0],line,true)})
 await postTaxTransaction(env,order,result,'refund',allocation.lines,allocation.shippingCents,allocation.shippingTaxCents,allocation.shippingJurisdictions)
 await observedWork(env,id,result)
 return saveOrder(env,settledTax({...order,refunds:order.refunds.map(r=>r.id===refund.id?{...r,taxAllocation:allocation,taxReversalId:result.id}:r)},refund.id),'tax.refund-reversed')
}
/** The refund failed after all, so the shop kept this money and owes its tax again. Stripe Tax changes no transaction: a partial
 * reversal is canceled by fully reversing it. Without this a new refund would find part of the sale already gone. */
async function restoreRefundTax(env:Bindings,order:Order,refund:Refund,recoveredId?:string):Promise<Order> {
 const done=(order:Order,taxRestoredId:string)=>saveOrder(env,settledTax({...order,refunds:order.refunds.map(r=>r.id===refund.id?{...r,taxRestoredId}:r)},refund.id),'tax.refund-undone')
 if(!refund.taxReversalId) {
  const gift=await undoGoodwillAdjustment(env,refund),work=await readWork(env,refundWork(refund.id))
  if(gift)return done(order,gift)
  // Stripe was never asked to take this tax back, so there is nothing to undo.
  if(!work||work.status==='prepared')return order.taxOpen?.refundId===refund.id?saveOrder(env,settledTax(order,refund.id),'tax.refund-undone'):order
  // It was asked and the answer was lost. Learn the transaction first.
  order=await reverseRefundTax(env,order,refund,recoveredId);refund=order.refunds.find(r=>r.id===refund.id)!;recoveredId=undefined
 }
 const id=undoWork(refund.id),taken=refund.taxAllocation!
 const result=await transactionWrite(env,order,id,'refund',new URLSearchParams({mode:'full',original_transaction:refund.taxReversalId!,reference:id}),recoveredId,refund.taxReversalId)
 if(result.observedTotalCents!==refund.amountCents||result.observedTaxCents!==taken.taxCents)fail('TAX_MISMATCH','Stripe put back another tax than this failed refund had taken out.',502)
 await postRestoredTax(env,order,result,taken)
 await observedWork(env,id,result)
 return done(order,result.id)
}
export async function ensureRefundTax(env:Bindings,order:Order,refund:Refund,recoveredId?:string):Promise<Order> {
 // The whole payment went back because this sale's tax was never recorded, so no refund on it has tax to take back.
 if(!order.tax||order.refunds.some(r=>r.kind==='address_change'&&['pending','succeeded'].includes(r.status)))return order
 if(refund.failedAt?refund.taxRestoredId||!order.tax.transactionId:refund.status!=='succeeded'||refund.taxReversalId)return order
 order=await ensureSaleTax(env,order)
 // Stripe takes back no more than the sale still holds, so what a failed refund took out has to be back first.
 if(!refund.failedAt)for(const failed of order.refunds.filter(r=>r.failedAt))order=await ensureRefundTax(env,order,failed)
 try {return await (refund.failedAt?restoreRefundTax:reverseRefundTax)(env,order,refund,recoveredId)}
 catch(error) {if(!recoveredId)await noteOpenTax(env,order.id,error,refund.id);throw error}
}
export type TaxRefundAllocation={lines:TaxItem[];shippingCents:number;shippingTaxCents:number;taxCents:number;shippingJurisdictions:TaxJurisdiction[]}