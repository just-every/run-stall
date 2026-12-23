import { useEffect,useRef,useState } from 'react'
import { errorMessage,money,request,RequestError } from './api'
import { Notice } from './primitives'

type Purchase={lines:{sku:string;quantity:number;personalization?:Record<string,string>}[];customerEmail:string;shipping?:{service:string;country?:string;postalCode?:string;quote:string};promotionCode?:string}
type Mode={enabled:boolean;requiresReview?:boolean;shopperConsent:string}
type Quote={quoteId:string;state:string;taxCents:number;shippingTaxCents:number;totalCents:number;expiresAt:number;exempt:boolean;notCollecting?:boolean;jurisdictions:{level:string;name:string;state:string;ratePercent:string;amountCents:number}[];unallocatedTaxCents:number}
type Destination={line1:string;line2:string;city:string;state:string;postal_code:string;country:'US'}
const codeOf=(error:unknown)=>error instanceof RequestError?error.code:undefined
export function useTaxCheckout(purchase:Purchase,zip:string,setZip:(value:string)=>void,initialDestination?:{line1:string;line2?:string;city:string;state:string}, useDeliveryAddress=false) {
 const [mode,setMode]=useState<Mode>(),[destination,setDestination]=useState<Destination>({line1:'',line2:'',city:'',state:'',postal_code:'',country:'US'}),[consent,setConsent]=useState(false),[error,setError]=useState(''),[busy,setBusy]=useState(false),[result,setResult]=useState<{key:string;value:Quote}>(),[clock,setClock]=useState(Date.now())
 useEffect(()=>{if(initialDestination)setDestination(value=>({...value,line1:initialDestination.line1,line2:initialDestination.line2??'',city:initialDestination.city,state:initialDestination.state}))},[initialDestination?.line1,initialDestination?.line2,initialDestination?.city,initialDestination?.state])
 // One ID until its answer arrives, so asking again after a lost answer makes no second calculation. The next quote gets a new ID.
 const generation=useRef(0),attempt=useRef<{key:string;id:string}|undefined>(undefined)
 async function loadMode() {
  setError('')
  try {setMode(await request<Mode>('/api/stall/tax/mode'))}catch(error){setError(errorMessage(error))}
 }
 useEffect(()=>{void loadMode()},[])
 const address=useDeliveryAddress&&initialDestination?{line1:initialDestination.line1,line2:initialDestination.line2??'',city:initialDestination.city,state:initialDestination.state,country:'US' as const,postal_code:zip.trim()}:{...destination,postal_code:zip.trim()},key=JSON.stringify({purchase,address}),current=result?.key===key&&result.value.expiresAt*1000>clock?result.value:undefined
 useEffect(()=>{generation.current++;setConsent(false);setResult(undefined);setError('')},[key])
 useEffect(()=>{if(!current)return;const timer=setTimeout(()=>setClock(Date.now()),Math.max(1,Math.min(60000,current.expiresAt*1000-Date.now())));return()=>clearTimeout(timer)},[current,clock])
 function ask(consent:string,fresh=false) {
  const id=!fresh&&attempt.current?.key===key?attempt.current.id:crypto.randomUUID()
  attempt.current={key,id}
  return request<Quote>('/api/stall/tax/quote',{...purchase,id,destination:address,consent})
 }
 async function quote() {
  if(!mode?.enabled||!consent||busy)return
  const version=++generation.current;setBusy(true);setError('')
  try {
   // The shop changed its tax settings since this ID was first used.
   const value=await ask(mode.shopperConsent).catch(error=>{if(['TAX_RECOVERY','IDEMPOTENCY'].includes(codeOf(error)??''))return ask(mode.shopperConsent,true);throw error})
   attempt.current=undefined
   if(version===generation.current){setClock(Date.now());setResult({key,value})}
  } catch(error) {
   if(version!==generation.current)return
   if(codeOf(error)==='TAX_DISABLED')await loadMode()
   setError(errorMessage(error))
  } finally{setBusy(false)}
 }
 /** Checkout refused the reviewed tax: the shop's tax settings changed, or this quote was used. The buyer reviews a new one. */
 async function refused(error:unknown) {
  if(!codeOf(error)?.startsWith('TAX_'))return
  setResult(undefined)
  await loadMode()
 }
 return {requiresReview:!!mode?.requiresReview,enabled:mode?.enabled??false,loading:!mode,blocked:!mode||!!mode.requiresReview||(mode.enabled&&!current),quote:current,error,busy,consent,setConsent,disclosure:mode?.shopperConsent??'',address,change:(field:keyof Destination,value:string)=>{if(field==='postal_code')setZip(value);else setDestination(current=>({...current,[field]:value}))},calculate:quote,reload:loadMode,refused}
}
export function TaxCheckout({state,disabled,useDeliveryAddress=false}:{state:ReturnType<typeof useTaxCheckout>;disabled:boolean;useDeliveryAddress?:boolean}) {
 if(state.loading)return state.error?<Notice error>{state.error} <button type="button" className="st-link" onClick={()=>void state.reload()}>Try again</button></Notice>:<p role="status">Checking whether this shop adds sales tax…</p>
 if(state.requiresReview)return <Notice error>This shop is reviewing its sales tax settings, so it can’t take payments right now. Nothing was charged. Try again later or contact the shop.</Notice>
 if(!state.enabled)return null
 return <div className="st-stack" aria-label="Sales tax quote">
  <fieldset className="st-stack" disabled={disabled||state.busy}><legend>{useDeliveryAddress?'Sales tax for your delivery address':'US address for sales tax'}</legend>
   {!useDeliveryAddress&&<>
   {([['line1','Street address','address-line1'],['line2','Address line 2','address-line2'],['city','City','address-level2'],['state','State','address-level1'],['postal_code','ZIP code','postal-code']] as const).map(([key,label,complete])=><label key={key}>{label}<input autoComplete={complete} required={key!=='line2'} maxLength={key==='state'?2:key==='postal_code'?10:200} value={state.address[key]} onChange={event=>state.change(key,event.target.value)} /></label>)}
   <p>Country: United States</p></>}
   <label className="st-checkbox"><input type="checkbox" checked={state.consent} onChange={event=>state.setConsent(event.target.checked)} />{state.disclosure}</label>
   <button type="button" className="st-secondary" disabled={!state.consent} onClick={()=>void state.calculate()}>{state.busy?'Calculating sales tax…':'Calculate sales tax'}</button>
  </fieldset>
  {state.error&&<Notice error>{state.error}</Notice>}
  {state.quote&&<TaxResult quote={state.quote} />}
 </div>
}
function TaxResult({quote}:{quote:Quote}) {
 return <>
  <div className="st-row"><span>Sales tax{quote.exempt?' · tax-exempt':''}</span><strong>{money(quote.taxCents)}</strong></div>
  {quote.notCollecting?<p>This shop does not collect sales tax in {quote.state}, so none is added.</p>
   :quote.taxCents===0&&!quote.exempt&&<p>No sales tax applies to this order in {quote.state}.</p>}
  {quote.shippingTaxCents>0&&<p>Of that, {money(quote.shippingTaxCents)} is tax on shipping.</p>}
  {(!!quote.jurisdictions.length||quote.unallocatedTaxCents!==0)&&<details open><summary>Tax by jurisdiction</summary><ul>{quote.jurisdictions.map((entry,index)=><li key={index}>{entry.name} · {entry.level} · {entry.ratePercent}% · {money(entry.amountCents)}</li>)}</ul>{quote.unallocatedTaxCents!==0&&<p>Other sales tax: {money(quote.unallocatedTaxCents)}</p>}</details>}
 </>
}
