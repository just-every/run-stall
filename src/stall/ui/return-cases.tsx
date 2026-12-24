import { useState,type FormEvent,type ReactNode } from 'react'
import { errorMessage,money,request } from './api'
import { Badge,Notice } from './primitives'
import { humanLabel,shortId,When } from './presentation'
import { PhotoLink, ReturnProgress } from './return-help'
import type { ReturnCase } from './customer-types'
import type { Refund } from '../model'
import type { Inspection,InspectionGroup } from '../returns/inspection'
import type { Run } from './types'

export type StaffCase=ReturnCase&{
 revision:string;channel:string;decidedBy:string|null;orderRevision:string;receivedLines:{sku:string;quantity:number}[]
 inspection:Inspection|null;linkedRefund:Pick<Refund,'id'|'amountCents'|'status'>&{currency?:string}|null;policyAtRequest:{feeCents?:number}
}
const orderLink=(id:string)=>`#orders/${encodeURIComponent(id)}`
type Group=Omit<InspectionGroup,'condition'|'disposition'|'approved'>&{condition:InspectionGroup['condition']|'';disposition:InspectionGroup['disposition']|'';approved:boolean|null}
const emptyGroup=(sku:string,quantity=0):Group=>({sku,quantity,condition:'',disposition:'',approved:null})

function InspectionForm({item,reload}:{item:StaffCase;reload:()=>Promise<void>}) {
 const [groups,setGroups]=useState(()=>item.lines.map(line=>emptyGroup(line.sku,item.receivedLines.find(received=>received.sku===line.sku)?.quantity)))
 const [busy,setBusy]=useState(false),[error,setError]=useState('')
 const picked=groups.filter(group=>group.quantity>0)
 const canSave=picked.length>0&&picked.every(group=>group.condition&&group.disposition&&group.approved!==null)
  &&item.lines.every(line=>{
   const count=picked.filter(group=>group.sku===line.sku).reduce((sum,group)=>sum+group.quantity,0)
   return item.goodsReceivedAt?count===(item.receivedLines.find(received=>received.sku===line.sku)?.quantity??0):count<=line.quantity
  })
 function edit(index:number,change:Partial<Group>) {
  setGroups(current=>current.map((group,i)=>i===index?{...group,...change}:group))
 }
 async function save(event:FormEvent) {
  event.preventDefault()
  if(!canSave) return
  setBusy(true);setError('')
  try{await request('/api/stall/commands',{type:'return.inspect',payload:{caseId:item.id,revision:item.revision,groups:picked}});await reload()}
  catch(e){setError(errorMessage(e))}finally{setBusy(false)}
 }
 return <form className="st-stack" aria-label="Inspect received goods" onSubmit={event=>void save(event)}>
  <h4>Inspect received goods</h4>
  <p>Record the units in hand. Group units with the same condition, disposition and refund decision. The record is final once saved.</p>
  {item.goodsReceivedAt&&<p>Match the quantities previously recorded on the receipt.</p>}
  {item.lines.map(line=><fieldset key={line.sku} className="st-stack" disabled={busy}>
   <legend>{line.name} · {line.quantity} authorized</legend>
   {groups.map((group,index)=>group.sku===line.sku&&<div className="st-stack" key={index}>
    <label>Received quantity<input type="number" min={0} max={line.quantity} step={1} value={group.quantity} onChange={e=>edit(index,{quantity:Number(e.target.value)})} /></label>
    <label>Condition<select required={group.quantity>0} value={group.condition} onChange={e=>edit(index,{condition:e.target.value as Group['condition'],...(e.target.value==='damaged'&&group.disposition==='restock'?{disposition:''}:{})})}>
     <option value="">Choose condition</option><option value="resellable">Resellable</option><option value="damaged">Damaged</option>
    </select></label>
    <label>Disposition<select required={group.quantity>0} value={group.disposition} onChange={e=>edit(index,{disposition:e.target.value as Group['disposition']})}>
     <option value="">Choose disposition</option><option value="restock" disabled={group.condition==='damaged'}>Restock</option><option value="quarantine">Quarantine</option><option value="dispose">Dispose</option>
    </select></label>
    <label>Refund decision<select required={group.quantity>0} value={group.approved===null?'':String(group.approved)} onChange={e=>edit(index,{approved:e.target.value===''?null:e.target.value==='true'})}>
     <option value="">Choose whether to refund</option><option value="true">Approve for refund</option><option value="false">Decline refund</option>
    </select></label>
   </div>)}
   {groups.filter(group=>group.sku===line.sku).length<Math.min(line.quantity,10)&&
    <button type="button" className="st-secondary" onClick={()=>setGroups([...groups,emptyGroup(line.sku)])}>Add a group</button>}
  </fieldset>)}
  {error&&<Notice error>{error}</Notice>}
  <button disabled={busy||!canSave}>Record inspection</button>
 </form>
}

/** The linked refund, or the form that prepares it (again after the provider failed it). */
function CaseRefund({item,reload,run,label,children}:{item:StaffCase;reload:()=>Promise<void>;run:Run;label:string;children:ReactNode}) {
 const [reason,setReason]=useState(''),[busy,setBusy]=useState(false)
 const refund=item.linkedRefund,retry=refund?.status==='failed'||refund?.status==='canceled'
 async function prepare(event:FormEvent) {
  event.preventDefault()
  setBusy(true)
  try{if(await run('refund.prepare',{caseId:item.id,orderId:item.orderId,revision:item.orderRevision,reason,...(retry?{retryRefundId:refund.id}:{})})){setReason('');await reload()}}
  finally{setBusy(false)}
 }
 return <>
  {refund&&<p>Linked refund {money(refund.amountCents,refund.currency)} · <Badge value={refund.status} /> {['draft','pending'].includes(refund.status)&&
   <a href={orderLink(item.orderId)}>{refund.status==='draft'?'Review and approve on the order':'Reconcile on the order'}</a>}</p>}
  {(!refund||retry)&&<form className="st-stack" onSubmit={event=>void prepare(event)}>
    {children}
    <label>Refund reason<input required maxLength={500} value={reason} disabled={busy} onChange={e=>setReason(e.target.value)} /></label>
    <button disabled={busy||!reason.trim()}>{retry?'Prepare replacement refund':label}</button>
   </form>}
 </>
}
function InspectedReturn({item,reload,run}:{item:StaffCase;reload:()=>Promise<void>;run:Run}) {
 const groups=item.inspection?.groups??[]
 const approved=groups.reduce((sum,group)=>sum+(group.approved?group.quantity:0),0)
 return <section className="st-stack" aria-label="Return inspection and refund">
  <h4>Inspection recorded</h4>
  <ul>{groups.map(group=><li key={JSON.stringify([group.sku,group.condition,group.disposition,group.approved])}>
   {item.lines.find(line=>line.sku===group.sku)?.name??group.sku} × {group.quantity} · {humanLabel(group.condition)} · {humanLabel(group.disposition)} · {group.approved?'Approved for refund':'Declined for refund'}
  </li>)}</ul>
  <p>Complete the recorded dispositions in your stock system.</p>
  {approved>0||item.linkedRefund?<CaseRefund item={item} reload={reload} run={run} label="Prepare return refund">
    <p>{approved} {approved===1?'unit approved':'units approved'} for refund. Review the calculated amount on the order before approving.</p>
    {!!item.policyAtRequest.feeCents&&<p>The draft uses the original item value and tax. The published return fee requires separate handling.</p>}
   </CaseRefund>:<p>No received units were approved for refund.</p>}
 </section>
}
/** The owner or an administrator reads each request with its reasons and records one explained decision. */
export function ReturnCases({cases,reload,run}:{cases:StaffCase[];reload:()=>Promise<void>;run:Run}) {
 const [explanations,setExplanations]=useState<Record<string,string>>({}),[error,setError]=useState(''),[busy,setBusy]=useState('')
 async function decide(item:StaffCase,decision:'accept'|'refuse') {
  setBusy(item.id);setError('')
  try{await request('/api/stall/commands',{type:'return.decide',payload:{caseId:item.id,revision:item.revision,decision,explanation:explanations[item.id]??''}});await reload()}
  catch(e){setError(errorMessage(e))}finally{setBusy('')}
 }
 return <section className="st-stack" aria-label="Return, exchange and cancellation requests">
  <h2>Return, exchange and cancellation requests</h2>
  <p>Review each request and explain the decision to the shopper. For accepted returns, record the goods when they arrive and prepare a refund for the approved quantities. Accepting an exchange sets the replacement aside.</p>
  {error&&<Notice error>{error}</Notice>}
  {!cases.length&&<p>No return, exchange or cancellation requests yet.</p>}
  {cases.map(item=><article className="st-panel st-stack" aria-label={`Case ${item.id}`} key={item.id}>
   <div className="st-row"><h3>{humanLabel(item.kind)} · order {shortId(item.orderId)}</h3><Badge value={item.state==='requested'?'needs review':item.state} /></div>
   <p>Requested <When at={item.createdAt} /> through {item.channel==='shop'?'the shop desk':item.channel==='agent'?'the shop’s agent, from the shopper’s message':item.channel==='guest_link'?'a private order link':'the shopper’s account'}.</p>
   <ul>{item.lines.map(line=><li key={line.sku}>{line.name} × {line.quantity}{line.toName?` → ${line.toName}`:''}{line.reason?` · ${humanLabel(line.reason)}`:''}</li>)}</ul>
   {item.note&&<p>Shopper’s note: {item.note}</p>}
   <a href={orderLink(item.orderId)}>Open order {item.orderId}</a>
   {item.state==='requested'?<div className="st-stack">
    {!!item.attachments?.length&&<p>Photos: {item.attachments.map(photo=><PhotoLink key={photo.id} id={photo.id} name={photo.name} headers={{}} />)}</p>}
    <label>Explanation the shopper will read<textarea maxLength={500} value={explanations[item.id]??''} disabled={busy===item.id} onChange={e=>setExplanations({...explanations,[item.id]:e.target.value})} /></label>
    <div className="st-actions"><button disabled={busy===item.id||!(explanations[item.id]??'').trim()} onClick={()=>void decide(item,'accept')}>Accept request<span className="st-sr-only"> {shortId(item.id)}</span></button>
     <button className="st-secondary" disabled={busy===item.id||!(explanations[item.id]??'').trim()} onClick={()=>void decide(item,'refuse')}>Refuse request<span className="st-sr-only"> {shortId(item.id)}</span></button></div>
   </div>:<ReturnProgress cases={[item]} />}
   {item.kind==='return'&&item.state==='accepted'&&(item.inspection?<InspectedReturn item={item} reload={reload} run={run} />:<InspectionForm item={item} reload={reload} />)}
   {item.kind==='cancellation'&&item.state==='accepted'&&<section className="st-stack" aria-label="Cancellation refund">
    <CaseRefund item={item} reload={reload} run={run} label="Prepare cancellation refund">
     <p>This returns the whole payment, shipping and tax included. Shipping is stopped in this shop, and Pier gets the reserved stock back by itself. The order says so if a person has to do that in Pier.</p>
    </CaseRefund>
   </section>}
  </article>)}
 </section>
}
