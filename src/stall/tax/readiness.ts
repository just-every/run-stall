import type { Bindings } from '../../auth.server'
import { fail } from '../model'
import { commerceCall } from './commerce-provider'

/** Only a sales tax registration collects tax on goods. Stripe keeps other kinds, such as a retail delivery fee, in the same list. */
const collects=(entry:any)=>entry.status==='active'&&entry.country==='US'&&/^[A-Z]{2}$/.test(entry.country_options?.us?.state)&&(entry.country_options.us.type??'state_sales_tax')==='state_sales_tax'
export async function stripeAccount(env:Bindings):Promise<string> {
 const account=await commerceCall(env,'/account')
 if(typeof account?.id!=='string'||!/^acct_[A-Za-z0-9]+$/.test(account.id))fail('TAX_RESPONSE','Stripe did not identify the connected account.',502)
 return account.id
}
/** What the connected account holds for Stripe Tax. It only reads. */
export async function observeStripeTax(env:Bindings) {
 const [settings,registrations,accountId]=await Promise.all([commerceCall(env,'/tax/settings'),commerceCall(env,'/tax/registrations?status=active&limit=100'),stripeAccount(env)])
 if(!Array.isArray(registrations?.data)||registrations.has_more!==false)fail('TAX_CONFIGURATION','Stripe Tax registrations could not be completely inspected.',503)
 return {accountId,active:settings?.status==='active',headOffice:!!settings?.head_office?.address?.line1,defaultTaxCode:!!settings?.defaults?.tax_code,states:[...new Set<string>(registrations.data.filter(collects).map((entry:any)=>entry.country_options.us.state))].sort()}
}
export async function taxReadiness(env:Bindings) {
 const {accountId,active,headOffice,defaultTaxCode,states}=await observeStripeTax(env)
 if(!active||!headOffice||!defaultTaxCode)fail('TAX_CONFIGURATION','Finish Stripe Tax head office and default tax code settings in the connected Stripe account.',503)
 if(!states.length)fail('TAX_CONFIGURATION','Add your state sales tax registration in Stripe Tax first. Register with the state before you add it.',503)
 return {observedAt:new Date().toISOString(),states,accountId}
}
