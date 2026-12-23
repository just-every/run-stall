import type { Bindings } from '../../auth.server'
import { listingState,sellables } from '../listing'
import { Problem,shopCurrency,type OpenTax } from '../model'
import { products } from '../store'
import { taxCommerceState } from './commerce'
import { taxLive } from './commerce-provider'
import { readTaxConfiguration } from './configuration'
import { stillOpenTax } from './open-tax'
import { quoteFailures } from './quote-health'
import { observeStripeTax } from './readiness'
import { taxLimits,taxNotTried,taxPrice,taxStallDoesNot,taxStaysYours,taxTrial } from './setup-notes'

/** `owner`: only the owner can do it, here or at Stripe. `agent`: an agent may prepare it. */
export type MissingTaxStep={id:string;by:'owner'|'agent';text:string}
type Observed=Awaited<ReturnType<typeof observeStripeTax>>

async function stripeSide(env:Bindings):Promise<{observed:Observed|null;problem:string|null}> {
 try {return {observed:await observeStripeTax(env),problem:null}}
 catch(error) {if(error instanceof Problem)return {observed:null,problem:error.message};throw error}
}
function stripeSteps(observed:Observed|null,problem:string|null):MissingTaxStep[] {
 if(!observed)return [{id:'stripe_tax',by:'owner',text:`Stripe Tax could not be read. ${problem}`}]
 const steps:MissingTaxStep[]=[]
 if(!observed.headOffice)steps.push({id:'head_office',by:'owner',text:'In Stripe, open Tax, then Settings, and enter your head office address.'})
 if(!observed.defaultTaxCode)steps.push({id:'default_tax_code',by:'owner',text:'In Stripe, open Tax, then Settings, and choose a preset tax code.'})
 if(!observed.active&&!steps.length)steps.push({id:'stripe_tax',by:'owner',text:'In Stripe, open Tax and finish the setup it asks for.'})
 if(!observed.states.length)steps.push({id:'registration',by:'owner',text:'Register for sales tax with your state. Then, in Stripe, open Tax, then Registrations, and add it.'})
 return steps
}
/** Everything an owner needs to know before a yes, and what waits afterwards. It only reads. */
export async function taxSetup(env:Bindings) {
 const [mode,configuration,listed,failures,open]=await Promise.all([taxCommerceState(env),readTaxConfiguration(env),products(env.DB),quoteFailures(env),
  env.DB.prepare(`SELECT id,json_extract(value_json,'$.taxOpen') AS open FROM st_orders WHERE ${stillOpenTax()} ORDER BY json_extract(value_json,'$.taxOpen.since'),id LIMIT 50`).all<{id:string;open:string}>()])
 const connected=!!env.STRIPE_SECRET_KEY,supported=shopCurrency==='usd'
 const {observed,problem}=connected&&supported?await stripeSide(env):{observed:null,problem:null}
 const codes=new Set(configuration.categories.map(entry=>entry.sku)),goods=listed.filter(({value})=>['published','scheduled'].includes(listingState(value))).flatMap(({value})=>sellables(value).map(entry=>({sku:entry.sku,name:entry.label?`${value.name} — ${entry.label}`:value.name})))
 const withoutCode=goods.filter(entry=>!codes.has(entry.sku)),missing:MissingTaxStep[]=[]
 if(!supported)missing.push({id:'currency',by:'owner',text:'Taxed sales work only in a shop that sells in US dollars.'})
 else {
  if(!connected)missing.push({id:'stripe',by:'owner',text:'Connect Stripe in Settings, under Provider connections.'})
  else missing.push(...stripeSteps(observed,problem))
  if(!configuration.shipFrom)missing.push({id:'ship_from',by:'agent',text:'Enter the US address your goods leave from.'})
  if(withoutCode.length)missing.push({id:'tax_codes',by:'agent',text:`Give each product a Stripe tax code. ${withoutCode.length} of ${goods.length} on sale ${withoutCode.length===1?'has':'have'} none.`})
 }
 const stateOf=mode.enabled?'on' as const:mode.requiresReview?'review' as const:'off' as const
 return {
  checkedAt:new Date().toISOString(),currency:shopCurrency.toUpperCase(),supported,
  taxedSales:{state:stateOf,reviewedAt:mode.reviewedAt,why:mode.restored?'This shop was restored from an archive. Checkout takes no payment until the owner reviews taxed sales again.':mode.otherMode?'The Stripe key changed between test and live. Checkout takes no payment until the owner reviews taxed sales again.':null},
  stripe:{connected,mode:connected?taxLive(env)?'live' as const:'test' as const:null,accountId:observed?.accountId??null,states:observed?.states??[],problem},
  configurationRevision:configuration.revision,shipFrom:configuration.shipFrom,taxCodes:configuration.categories,
  goods:{onSale:goods.length,withoutCode:withoutCode.slice(0,200)},
  missing,ready:!missing.length,
  open:open.results.map(row=>({orderId:row.id,...JSON.parse(row.open) as OpenTax})),quoteFailures:failures,
  price:taxPrice,notTried:taxNotTried,staysYours:taxStaysYours,stallDoesNot:taxStallDoesNot,trial:taxTrial,limits:taxLimits,
 }
}
export type TaxSetup=Awaited<ReturnType<typeof taxSetup>>
