import type { Bindings } from '../../auth.server'
import { sellables } from '../listing'
import { fail,shopCurrency,type Actor } from '../model'
import { products } from '../store'
import { taxCommerceState } from './commerce'
import { checkedTaxConfiguration,readTaxConfiguration,writeTaxConfiguration,type TaxAddress,type TaxCategory } from './configuration'

export type TaxPreparation={revision:string|null;shipFrom?:TaxAddress;taxCodes?:TaxCategory[]}

/** Every SKU the shop has, drafts included, so that a typing error never reaches the owner. */
async function skuNames(env:Bindings) {
 const listed=(await products(env.DB)).filter(({value})=>!value.archived)
 return new Map(listed.flatMap(({value})=>[value,...(value.draft?[value.draft]:[])]).flatMap(value=>sellables(value).map(entry=>[entry.sku,entry.label?`${value.name} — ${entry.label}`:value.name] as const)))
}
/** What an agent asks to save, joined to what is saved already. Thresholds stay as they are. It refuses here what the owner would approve in vain. */
export async function reviewTaxPreparation(env:Bindings,p:TaxPreparation) {
 const mode=await taxCommerceState(env)
 if(shopCurrency!=='usd')fail('TAX_CURRENCY','Taxed sales work only in a shop that sells in US dollars. Nothing was saved.')
 if(mode.enabled)fail('TAX_IN_USE','Taxed sales are on, so another tax code or address changes what buyers pay. Only the owner changes them now. Nothing was saved.')
 if(mode.requiresReview)fail('TAX_IN_USE','Taxed sales wait for the owner’s review. Only the owner changes tax codes and the address until then. Nothing was saved.')
 const previous=await readTaxConfiguration(env),names=await skuNames(env),given=p.taxCodes??[],changed=new Set(given.map(entry=>entry.sku))
 const unknown=given.filter(entry=>!names.has(entry.sku)).map(entry=>entry.sku)
 if(unknown.length)fail('TAX_SKU',`This shop has no product with SKU ${unknown.slice(0,10).join(', ')}. Nothing was saved.`)
 const value=checkedTaxConfiguration(previous,{revision:p.revision,value:{shipFrom:p.shipFrom??previous.shipFrom,categories:[...previous.categories.filter(entry=>!changed.has(entry.sku)),...given],thresholds:previous.thresholds}})
 const before=new Map(previous.categories.map(entry=>[entry.sku,entry.taxCode]))
 return {value,shipFromBefore:previous.shipFrom,codes:given.map(entry=>({...entry,name:names.get(entry.sku)!,before:before.get(entry.sku)??null}))}
}
/** Saves what the owner's policy admitted. Turning taxed sales on stays a separate step that no agent has. */
export async function prepareTaxConfiguration(env:Bindings,actor:Actor,p:TaxPreparation) {
 if(actor.role!=='owner'||actor.businessTool!=='stall.tax.prepare'||!actor.businessConsent||!actor.businessGuards)fail('FORBIDDEN','Only the owner’s Business grant may prepare tax settings.',403)
 const {value}=await reviewTaxPreparation(env,p)
 // The owner may turn taxed sales on between the check above and this write.
 const stillOff=env.DB.prepare('INSERT INTO st_guard(value) SELECT NOT EXISTS(SELECT 1 FROM st_tax_commerce WHERE enabled=1 OR restored=1)')
 return writeTaxConfiguration(env,actor,{revision:p.revision,value},[stillOff])
}
