import { useEffect,useState } from 'react'
import type { ownerTaxCommerceState } from '../tax/commerce'
import type { TaxSetup } from '../tax/setup'
import { errorMessage,request } from './api'
import { Notice } from './primitives'
import { shortId,When } from './presentation'
import { TaxTransactionRecovery } from './tax-recovery'

export type OwnerTaxMode=Awaited<ReturnType<typeof ownerTaxCommerceState>>
export const taxedSalesId='taxed-sales'
const list={margin:0,paddingLeft:20}
const linked=()=>location.hash==='#'+taxedSalesId

/** The owner reads what taxed sales need, cost and leave to them, and only then says yes. */
export function TaxCommerceControls({onChange}:{onChange:()=>void}) {
 const [mode,setMode]=useState<OwnerTaxMode>(),[setup,setSetup]=useState<TaxSetup>(),[open,setOpen]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('')
 async function load() {
  setBusy(true);setError('')
  try {const [value,next]=await Promise.all([request<OwnerTaxMode>('/api/stall/tax/commerce'),request<TaxSetup>('/api/stall/tax/setup')]);setMode(value);setSetup(next);if(next.open.length||next.taxedSales.state!=='off'&&next.quoteFailures)setOpen(true)}
  catch(error){setError(errorMessage(error))}finally{setBusy(false)}
 }
 useEffect(()=>{
  // A shop without taxed sales asks Stripe nothing until the owner opens this.
  request<OwnerTaxMode>('/api/stall/tax/commerce').then(value=>{setMode(value);if(value.requiresReview)setOpen(true);if(value.requiresReview||value.enabled||linked())void load()}).catch(error=>setError(errorMessage(error)))
  const follow=()=>{if(linked())setOpen(true)}
  follow();addEventListener('hashchange',follow)
  return()=>removeEventListener('hashchange',follow)
 },[])
 async function changed() {onChange();await load()}
 return <details id={taxedSalesId} open={open} onToggle={event=>{const shown=event.currentTarget.open;setOpen(shown);if(shown&&!setup&&!busy)void load()}}>
  <summary>Taxed sales · {!mode?'Checking…':mode.enabled?'Enabled':mode.requiresReview?'Needs review':'Off'}</summary>
  <div className="st-stack">
   {error&&<Notice error>{error}</Notice>}
   {!setup&&busy&&<p role="status">Reading your shop and Stripe Tax…</p>}
   {setup&&mode&&<><SetupState setup={setup} /><OpenTaxOrders setup={setup} /><Missing setup={setup} /></>}
   <div className="st-actions"><button type="button" className="st-secondary" disabled={busy} onClick={()=>void load()}>{busy?'Checking…':'Check again'}</button></div>
   {setup&&mode&&<><BeforeYes setup={setup} /><Decision key={mode.revision} mode={mode} ready={setup.ready} changed={changed} /></>}
   <details><summary>Enter a Stripe tax transaction by hand</summary><TaxTransactionRecovery onRecovered={()=>void load()} /></details>
  </div>
 </details>
}

function SetupState({setup:{taxedSales,stripe,quoteFailures}}:{setup:TaxSetup}) {
 const {state,why,reviewedAt}=taxedSales
 return <>
  {state==='off'&&<p><strong>Taxed sales are off.</strong> Checkout adds no sales tax.</p>}
  {state==='on'&&<p><strong>Taxed sales are on for {stripe.mode==='live'?'live payments. Buyers are charged sales tax.':'test payments. No real money moves.'}</strong>{reviewedAt&&<> You turned them on <When at={reviewedAt} />.</>}</p>}
  {state==='review'&&<Notice error><strong>Taxed sales need your review.</strong> {why}</Notice>}
  {!!stripe.states.length&&<p>Stripe {state==='on'?'adds':'would add'} sales tax to orders sent to {stripe.states.join(', ')}. Orders sent to other states get none.</p>}
  {state!=='off'&&quoteFailures&&<Notice error><strong>Buyers could not pay since <When at={quoteFailures.since} />.</strong> {quoteFailures.count>1&&<>Sales tax failed {quoteFailures.count} times, last <When at={quoteFailures.at} />. </>}{quoteFailures.message}</Notice>}
 </>
}
function OpenTaxOrders({setup}:{setup:TaxSetup}) {
 if(!setup.open.length)return null
 return <section className="st-stack"><h3>Orders whose sales tax is still open</h3>
  <p>Stripe does not hold this tax yet. Open the order to see what to do.{setup.taxedSales.state==='review'&&' Stall asks Stripe again only after your review.'}</p>
  <ul style={list}>{setup.open.map(entry=><li key={entry.orderId}><a href={`#orders/${encodeURIComponent(entry.orderId)}`}>Order {shortId(entry.orderId)}</a> · since <When at={entry.since} />{entry.refundId&&' · tax of a refund'} · {entry.message}</li>)}</ul>
 </section>
}
function Missing({setup}:{setup:TaxSetup}) {
 const {missing,goods}=setup
 return <section className="st-stack"><h3>What is still missing</h3>
  {missing.length?<ul style={list}>{missing.map(step=><li key={step.id}><strong>{step.by==='owner'?'You':'You or your agent'}:</strong> {step.text}</li>)}</ul>:<p>Nothing. Your shop and Stripe Tax are ready.</p>}
  {!!goods.withoutCode.length&&<details><summary>Products without a tax code</summary><ul style={list}>{goods.withoutCode.map(entry=><li key={entry.sku}>{entry.name} · {entry.sku}</li>)}</ul></details>}
 </section>
}
function BeforeYes({setup}:{setup:TaxSetup}) {
 return <>
  <section className="st-stack"><h3>What Stripe charges</h3><p>{setup.price}</p></section>
  <section className="st-stack"><h3>Not tried with real money</h3><p>{setup.notTried}</p></section>
  <section className="st-stack"><h3>What stays yours</h3><p>{setup.stallDoesNot}</p><ul style={list}>{setup.staysYours.map(text=><li key={text}>{text}</li>)}</ul></section>
  <section className="st-stack"><h3>Limits</h3><ul style={list}>{setup.limits.map(text=><li key={text}>{text}</li>)}</ul></section>
  <section className="st-stack"><h3>Try one small order, then take it back</h3><ol style={list}>{setup.trial.map(text=><li key={text}>{text}</li>)}</ol></section>
 </>
}
function Decision({mode,ready,changed}:{mode:OwnerTaxMode;ready:boolean;changed:()=>Promise<void>}) {
 const [reviewed,setReviewed]=useState<OwnerTaxMode>(),[accepted,setAccepted]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('')
 async function review() {
  setBusy(true);setError('');setAccepted(false)
  try {setReviewed(await request<OwnerTaxMode>('/api/stall/tax/commerce?review=1'))}catch(error){setError(errorMessage(error))}finally{setBusy(false)}
 }
 async function change(enabled:boolean,{revision,consent}:OwnerTaxMode) {
  setBusy(true);setError('')
  try {await request<OwnerTaxMode>('/api/stall/tax/commerce',{enabled,revision,consent});await changed()}
  catch(error){setError(errorMessage(error));setReviewed(undefined);setAccepted(false)}finally{setBusy(false)}
 }
 return <section className="st-stack"><h3>{mode.enabled?'Turn taxed sales off':'Your decision'}</h3>
  {!mode.enabled&&<>
   <p>{ready?'Review the connected Stripe account first. Stall then shows what you agree to.':'You can turn taxed sales on once nothing is missing above.'}</p>
   <button type="button" className="st-secondary" disabled={busy||!ready} onClick={()=>void review()}>Review connected account</button>
   {ready&&reviewed&&<>
    <p>{reviewed.consent}</p>
    <label className="st-checkbox"><input type="checkbox" disabled={busy} checked={accepted} onChange={event=>setAccepted(event.target.checked)} />I reviewed this separate taxed-sales authority.</label>
    <button type="button" disabled={busy||!accepted} onClick={()=>void change(true,reviewed)}>{busy?'Updating taxed sales…':'Enable taxed sales'}</button>
   </>}
  </>}
  {(mode.enabled||mode.requiresReview)&&<details><summary>{mode.enabled?'Stop adding sales tax at checkout':'Sell without sales tax instead'}</summary><div className="st-stack">
   <p>Checkout then takes payments without sales tax. If you must collect it, you pay it yourself. Paid orders keep their tax, and refunds still give it back.</p>
   <button type="button" className="st-secondary" disabled={busy} onClick={()=>void change(false,mode)}>{busy?'Updating taxed sales…':mode.enabled?'Disable taxed sales':'Keep taxed sales off'}</button>
  </div></details>}
  {error&&<Notice error>{error}</Notice>}
 </section>
}
