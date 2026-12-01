import { useEffect,useRef,useState } from 'react'
import type { Rule as SavedRule } from '../workflows/rules'
import { request,errorMessage } from './api'
import { Badge,Notice,RecordDetail,Section } from './primitives'
import { humanLabel,shortId,When } from './presentation'
import { WorkflowEditor } from './workflow-editor'
import { WorkflowShipment,type ShipmentTask } from './workflow-shipment'
type Rule=SavedRule&{source:{available:boolean;reason:string}}
type Staff={id:string;email:string;name:string}
type Run=(type:string,payload:unknown)=>Promise<boolean>
type Task=ShipmentTask&{id:string;ruleId:string;ruleRevision:string;sourceKind:string;sourceId:string;status:string;assigneeId:string;dueAt:string;dispatchAt:string;humanApprovalRequired:boolean;errorCode?:string}
export type WorkflowData={rules:Rule[];tasks:Task[];notifications:{id:string;taskId:string;readAt?:string}[];staff:Staff[];timeZone:string;canManage:boolean;total:number;truncated:boolean;unsupported:string[]}
export function Workflows({ settings }: { settings: object }) {
 const [data,setData]=useState<WorkflowData>(),[error,setError]=useState(''),[busy,setBusy]=useState(false),[preview,setPreview]=useState<unknown>(),[notice,setNotice]=useState('')
 const loadId=useRef(0)
 const load=async()=>{
  const id=++loadId.current
  try {
   const snapshot=await request<WorkflowData>('/api/stall/workflows')
   if(id===loadId.current)setData(snapshot)
  } catch(error) {
   if(id===loadId.current)throw error
  }
 }
 // Staff grants and archive restore refresh the parent settings in place.
 useEffect(()=>{void load().catch(e=>setError(errorMessage(e)))},[settings])
 async function run(type:string,payload:unknown) {
  if(busy)return false;setBusy(true);setError('');setNotice('')
  try {const {result}=await request<{result:unknown}>('/api/stall/workflows',{type,payload});if(type==='workflow.dry-run')setPreview(result);else{await load();setNotice(type==='workflow.task.complete'?'Task marked complete. No commercial effect was performed.':type==='workflow.task.prepare-shipment'?'Shipment draft prepared. Separate approval is required; no stock was dispatched.':'Workflow state saved.')}return true}catch(e){setError(errorMessage(e));return false}finally{setBusy(false)}
 }
 return <Section id="workflows" title="Workflows and follow-up">
  {error&&<Notice error>{error}</Notice>}{notice&&<Notice>{notice}</Notice>}
  <p>Rules create visible internal tasks and staff alerts. Draft and reconciliation follow-up still require a person with the appropriate authority; completing a task moves no money or stock.</p>
  {data&&<>{data.canManage&&<><WorkflowEditor staff={data.staff} timeZone={data.timeZone} busy={busy} run={run} /><button disabled={busy} onClick={()=>void run('workflow.run',{})}>Run active workflows now</button>
   {preview!==undefined&&<RecordDetail label="Dry-run explanation" value={preview} />}
   {data.rules.map(rule=>{
    const assignee=data.staff.find(person=>person.id===rule.value.assigneeId)
    const active=rule.state==='active'&&rule.localAuthority
    return <article className="st-panel st-stack" key={rule.id} aria-label={`Workflow ${rule.value.name}`}>
     <div className="st-row"><h3>{rule.value.name}</h3><Badge value={rule.state==='active'&&!active?'local activation required':rule.state} /></div>
     <p>{rule.value.trigger.replaceAll('_',' ')} · due in {rule.value.dueMinutes} minutes · {assignee?(assignee.name||assignee.email):'Assignee unavailable'}</p>
     {!assignee&&<p>Choose active staff to review matches and activate this rule.</p>}
     <p>{rule.source.reason}</p>
     {rule.errorCode&&<Notice error>Evaluation needs attention: {rule.errorCode}</Notice>}
     {rule.checkedAt&&<p>Last checked <When at={rule.checkedAt} /></p>}
     <div className="st-actions">
      <button className="st-secondary" disabled={busy||!assignee} onClick={()=>void run('workflow.dry-run',{id:rule.id})}>Explain matches</button>
      {active?<button className="st-secondary" disabled={busy} onClick={()=>void run('workflow.pause',{id:rule.id,revision:rule.revision})}>Pause rule</button>:<button disabled={busy||!rule.source.available||!assignee} onClick={()=>void run('workflow.activate',{id:rule.id,revision:rule.revision})}>Activate rule</button>}
     </div>
     <ReassignRule key={rule.revision} rule={rule} staff={data.staff} busy={busy} run={run} />
    </article>
   })}
   <p>Still owed: {data.unsupported.join('; ')}.</p>
  </>}
  <h3>Follow-up tasks ({data.total})</h3>{data.truncated&&<p>Newest 100 shown.</p>}{!data.tasks.length&&<p>No follow-up tasks yet.</p>}
  {data.tasks.map(task=><article className="st-panel st-stack" key={task.id} aria-label={`Task ${task.id}`}><div className="st-row"><h4>{data.rules.find(r=>r.id===task.ruleId)?.value.name||'Assigned follow-up'}</h4><Badge value={task.status} /></div><p style={{overflowWrap:'anywhere'}}>{task.sourceKind} · {task.sourceKind==='stock'?task.sourceId:shortId(task.sourceId)} · responsible: {data.staff.find(s=>s.id===task.assigneeId)?.name||shortId(task.assigneeId)}</p><p>Due <When at={task.dueAt} /> · alert after <When at={task.dispatchAt} /> ({data.timeZone})</p>{task.humanApprovalRequired&&<Notice>A person must review the source record and use its authorized workflow. This task has no commercial approval.</Notice>}{task.errorCode&&<Notice error>{task.errorCode==='RULE_PAUSED'?'This rule is paused or needs local activation. An owner or administrator must activate it before pending work can resume.':task.errorCode==='CUSTOMER_ERASED'?'Customer follow-up stopped after erasure.':task.errorCode==='ASSIGNEE'?'The responsible person no longer has active staff access. Ask an owner or administrator to review the assignment.':humanLabel(task.errorCode)}</Notice>}<WorkflowShipment task={task} busy={busy} run={run} refresh={async()=>{try{await load();setError('')}catch(e){setError(errorMessage(e))}}} />{task.status==='open'&&<button disabled={busy} onClick={()=>void run('workflow.task.complete',{id:task.id})}>Mark task complete</button>}{data.canManage&&['paused','failed'].includes(task.status)&&task.errorCode!=='CUSTOMER_ERASED'&&(
   data.rules.some(rule=>rule.id===task.ruleId&&rule.revision!==task.ruleRevision)
    ? <p>Review this task's source record manually. It belongs to an earlier rule revision.</p>
    : <button disabled={busy||!data.staff.some(person=>person.id===task.assigneeId)||!data.rules.some(rule=>rule.id===task.ruleId&&rule.state==='active'&&rule.localAuthority)} onClick={()=>void run('workflow.task.retry',{id:task.id})}>Recheck pending task</button>
  )}{data.notifications.filter(n=>n.taskId===task.id&&!n.readAt).map(n=><button className="st-secondary" key={n.id} disabled={busy} onClick={()=>void run('workflow.notification.read',{id:n.id})}>Mark task alert read</button>)}</article>)}
  </>}
 </Section>
}

function ReassignRule({rule,staff,busy,run}:{rule:Rule;staff:Staff[];busy:boolean;run:Run}) {
 const [assigneeId,setAssigneeId]=useState('')
 const candidates=staff.filter(person=>person.id!==rule.value.assigneeId)
 const canSave=candidates.some(person=>person.id===assigneeId)
 return <details>
  <summary>Change responsible staff</summary>
  <form className="st-stack" onSubmit={event=>{
   event.preventDefault()
   if(canSave) void run('workflow.save',{
    id:rule.id,revision:rule.revision,rule:{...rule.value,assigneeId},
   })
  }}>
   <p>Saving pauses the rule. Review and activate it for future scans. Existing tasks keep their original assignee. Pending tasks from this revision stop and need manual review.</p>
   <label>New responsible staff<select disabled={busy||!candidates.length} required value={canSave?assigneeId:''} onChange={event=>setAssigneeId(event.target.value)}>
    <option value="">Choose active staff</option>
    {candidates.map(person=><option key={person.id} value={person.id}>{person.name ? `${person.name} (${person.email})` : person.email}</option>)}
   </select></label>
   {!candidates.length&&<p>Grant staff access to add another assignee.</p>}
   <button disabled={busy||!canSave}>Save assignee and pause rule</button>
  </form>
 </details>
}
