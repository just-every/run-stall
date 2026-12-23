import type { Bindings } from '../../auth.server'
import { fail,Problem,type Order } from '../model'
import { saveOrder } from '../store'
import { calculateTax } from './calculation'
import { destinationChanged,paidTaxAddress,protectedTaxHash,sameTaxDestination,taxAddress,taxDestinationHash,TaxFailure,type TaxSnapshot } from './commerce-provider'
import { readTaxConfiguration,type TaxAddress } from './configuration'
import { taxReadiness } from './readiness'
import { intentOf,saleForm,saleWork } from './transaction-write'

/** What the buyer paid must be this calculation, line by line. */
const sameTax=(before:TaxSnapshot,after:Pick<TaxSnapshot,'taxCents'|'totalCents'|'shippingTaxCents'|'lines'>)=>before.taxCents===after.taxCents&&before.totalCents===after.totalCents&&before.shippingTaxCents===after.shippingTaxCents&&before.lines.every((line,i)=>line.taxCents===after.lines[i].taxCents)
function placeable(address:any,tax:TaxSnapshot):TaxAddress|undefined {
 try {
  const paid=taxAddress(address)
  return paid.state===tax.destination.state&&paid.postal_code.slice(0,5)===tax.destination.postal_code.slice(0,5)?paid:undefined
 }catch(error) {if(error instanceof Problem)return undefined;throw error}
}
/** The buyer reviewed one address and may have written it differently at Stripe, or the calculation ran out before Stripe could
 * record it. Then Stripe works out the tax again for the address and moment of the payment. Only the same tax to the cent takes
 * the place of the first; anything else is for a person, and is not asked again. */
export async function currentCalculation(env:Bindings,order:Order):Promise<Order> {
 const tax=order.tax!,address=paidTaxAddress(order),same=await sameTaxDestination(env,tax,address)
 if(same&&tax.expiresAt>Date.now()/1000+60)return order
 if(!same&&order.taxOpen?.code==='TAX_DESTINATION_CHANGED')destinationChanged()
 const destination=placeable(address,tax),config=await readTaxConfiguration(env),readiness=await taxReadiness(env)
 if(!destination)return destinationChanged()
 if(readiness.accountId!==tax.accountId)fail('TAX_ACCOUNT','Reconnect the original Stripe account before recording this order’s tax transaction.',503)
 if(!config.shipFrom)fail('TAX_CONFIGURATION','Save the address goods leave from in Tax settings. This order’s tax waits for it.',503)
 const intentHash=await protectedTaxHash(env,{orderId:order.id,destination,replaces:tax.calculationId})
 const answer=await calculateTax(env,{quoteId:tax.quoteId,intentHash,key:`stall-sale-again-${order.id}-${crypto.randomUUID()}`,destination,shipFrom:config.shipFrom,addressSource:order.shipping?.service.kind==='digital'?'billing':'shipping',shippingCents:order.shippingCents??0,lines:tax.lines.map(({reference,amount,quantity,taxCode,sku})=>({reference,amount,quantity,taxCode,...(sku?{sku}:{})})),exempt:!!tax.exemption,collecting:readiness.states.includes(tax.destination.state),at:Math.floor(Date.parse(order.payment!.paidAt)/1000)}).catch(error=>{
  if(!same&&error instanceof TaxFailure&&error.code==='TAX_ADDRESS')return destinationChanged()
  throw error
 })
 if(!sameTax(tax,answer))return same?fail('TAX_NOT_RECORDED','The tax calculation for this order ran out before Stripe recorded it, and a new one gives another amount. The buyer paid the reviewed tax. Refund the whole payment, or record this sale with your accountant by hand.'):destinationChanged()
 const {notCollecting:_,...reviewed}=tax,next:TaxSnapshot={...reviewed,...answer,destination:{state:destination.state,postal_code:destination.postal_code,country:'US'},destinationHash:await taxDestinationHash(env,destination)}
 // The saved request to record this sale, if there is one, follows the new calculation under a new key.
 const follow=env.DB.prepare("UPDATE st_tax_transactions SET intent_hash=?,result_json=json_remove(json_set(coalesce(result_json,'{\"attempts\":1,\"unknown\":true}'),'$.key',coalesce(json_extract(result_json,'$.key'),0)+1),'$.keyAt','$.postedAt') WHERE id=? AND provider_id IS NULL AND restored=0").bind(await intentOf(saleForm(order.id,answer.calculationId)),saleWork(order.id))
 return saveOrder(env,{...order,tax:next},'tax.recalculated',undefined,'stripe',{before:[follow]})
}
