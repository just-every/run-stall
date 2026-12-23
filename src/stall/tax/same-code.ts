import type { Bindings } from '../../auth.server'
import type { Order } from '../model'
import { readTaxConfiguration } from './configuration'

/** The recorded tax of an order still fits goods that take the place of others only when both have one Stripe tax code. */
export async function taxFits(env:Bindings,order:Pick<Order,'tax'|'lines'>):Promise<(sku:string,replacement:string)=>boolean> {
 const {tax,lines}=order
 if(!tax)return ()=>true
 const {categories}=await readTaxConfiguration(env)
 return (sku,replacement)=>{
  const paid=tax.lines.find(line=>line.reference==='line-'+lines.findIndex(line=>line.sku===sku))?.taxCode
  return !!paid&&categories.find(entry=>entry.sku===replacement)?.taxCode===paid
 }
}
