import type { Bindings } from '../auth.server'
import { customerSessionGuard,ownOrder } from './customers/account'
import { addressUndecided,refuseUndecided } from './address-change'
import { noteAddressChange } from './address-decision'
import { approvalAuthority,exactRevision } from './fulfilment'
import { actorLabel,approval,canOfferSubstitution,fail,physicalLines,refuseUnrecorded,requirePerson,shortageDraft,text,unrecordedCents,type Actor,type Order,type SubstitutionChange,type SubstitutionLine } from './model'
import { decimal,originalReservationAttempted,substitutionStock } from './pier'
import { originalReservationWork } from './pier-work'
import { assertRiskClear,riskBlock } from './risk'
import { readOrder,saveOrder } from './store'
import { taxFits } from './tax/same-code'

type Stock = Awaited<ReturnType<typeof substitutionStock>>
const units=(quantity:number)=>BigInt(quantity)*1000000n
const lineFacts=({sku,itemId,name,quantity,unitCents}:SubstitutionLine)=>({sku,itemId,name,quantity,unitCents})

function propose(order:Order,stock:Stock,fits:(sku:string,replacement:string)=>boolean) {
 const originals=new Set(physicalLines(order.lines).map(line=>line.itemId))
 const remaining=new Map(stock.items.map(item=>[item.itemId,decimal(item.available)]))
 const changes:SubstitutionChange[]=[]
 // Allocate the largest shortages first so smaller lines can use residual stock.
 for(const line of physicalLines(order.lines).sort((a,b)=>b.quantity-a.quantity)) {
  const wanted=units(line.quantity)
  const original=stock.items.find(item=>item.sku===line.sku&&item.itemId===line.itemId)
  if(original&&(remaining.get(line.itemId)??0n)>=wanted) {
   remaining.set(line.itemId,remaining.get(line.itemId)!-wanted)
   continue
  }
  const replacement=stock.items.find(item=>!originals.has(item.itemId)&&!item.personalization?.length
   &&item.unitCents===line.unitCents&&(remaining.get(item.itemId)??0n)>=wanted&&fits(line.sku,item.sku))
  if(!replacement||line.personalization?.length) fail('SUBSTITUTION_STOCK',`No available same-price replacement${order.tax?' with the same Stripe tax code':''} fits ${line.sku} × ${line.quantity}.`)
  remaining.set(replacement.itemId,remaining.get(replacement.itemId)!-wanted)
  changes.push({original:lineFacts(line),replacement:lineFacts({...replacement,quantity:line.quantity})})
 }
 if(!changes.length) fail('SUBSTITUTION_NOT_NEEDED','The original items are available. Reconcile the stock reservation in the order desk.')
 return changes
}

function checkedLines(order:Order,changes:SubstitutionChange[],stock:Stock) {
 const replacements=new Map(changes.map(change=>[change.original.sku,change.replacement]))
 const needed=new Map<string,bigint>()
 return physicalLines(order.lines).map(original=>{
  const replacement=replacements.get(original.sku),line=replacement??original
  const item=stock.items.find(entry=>entry.itemId===line.itemId&&entry.sku===line.sku)
  const total=(needed.get(line.itemId)??0n)+units(line.quantity)
  if(!item||decimal(item.available)<total||(replacement&&(item.unitCents!==line.unitCents||item.name!==line.name||item.personalization?.length)))
   fail('SUBSTITUTION_STALE','This replacement offer no longer matches the shop’s available stock or price. Ask the shop to review a new offer.')
  needed.set(line.itemId,total)
  return lineFacts(line)
 })
}

function eligible(order:Order) {
 if(order.substitution?.status==='accepted'||!canOfferSubstitution(order))
  fail('SUBSTITUTION_ORDER','Substitutions require a paid order without a shipment, an active refund, or reserved stock.')
 // Replacement goods leave under the same conditions as the original ones.
 refuseUnrecorded(order)
 refuseUndecided(order)
}

export async function substitutionCommand(env:Bindings,actor:Actor,type:string,input:Record<string,unknown>) {
 const reviewed=await readOrder(env.DB,text(input.orderId,'Order'))
 exactRevision(reviewed,input)
 // An order whose stock was never asked for has not had its address compared yet.
 const order=await noteAddressChange(env,reviewed,actor)
 eligible(order)
 await assertRiskClear(env,order.id)
 if(type==='substitution.propose') {
  const stock=await substitutionStock(env,order)
  const substitution={id:crypto.randomUUID(),status:'proposed' as const,proposedBy:actorLabel(actor),observedAt:stock.observedAt,changes:propose(order,stock,await taxFits(env,order))}
  return saveOrder(env,{...order,substitution},'substitution.proposed',actor)
 }
 requirePerson(actor)
 const proposal=order.substitution
 if(proposal?.status!=='proposed'||proposal.id!==input.offerId) fail('SUBSTITUTION_CHANGED','Review the current replacement proposal.')
 const stock=await substitutionStock(env,order)
 checkedLines(order,proposal.changes,stock)
 const substitution={...proposal,status:'offered' as const,observedAt:stock.observedAt,approval:approval(actor,order.revision)}
 return saveOrder(env,{...order,substitution,refunds:order.refunds.filter(refund=>!shortageDraft(refund))},'substitution.offered',actor)
}

export async function acceptSubstitution(env:Bindings,shopper:Actor,order:Order,offerId:string) {
 const offer=order.substitution
 if(offer?.id!==offerId||offer.status==='proposed') fail('SUBSTITUTION_CHANGED','This offer changed. Refresh your order to review the current offer.')
 if(offer.status==='accepted') return order
 if(unrecordedCents(order)||addressUndecided(order)) fail('SUBSTITUTION_STALE','The shop has to look at this order again before it can send a replacement. Contact the shop.')
 eligible(order)
 await assertRiskClear(env,order.id)
 const db=env.DB,{sql,args}=approvalAuthority(offer.approval)
 if(!await db.prepare(sql).bind(...args).first()) fail('APPROVAL_REVOKED','The shop needs to review this replacement offer again.')
 const stock=await substitutionStock(env,order)
 const lines=checkedLines(order,offer.changes,stock)
 const substitution={...offer,status:'accepted' as const,acceptedAt:new Date().toISOString(),
  shipmentDraft:{id:crypto.randomUUID(),offerId,lines,stockCheckedAt:stock.observedAt}}
 const before=[
  customerSessionGuard(env.DB,shopper),
  db.prepare(`INSERT INTO st_guard(value) SELECT EXISTS(${sql}) AND NOT ${riskBlock('?')}`).bind(...args,order.id,order.id,order.id,order.id),
 ]
 if(!order.reservation) before.push(db.prepare(`INSERT INTO st_guard(value) SELECT NOT ${originalReservationAttempted}`).bind(originalReservationWork(order.id)))
 try {
  return await saveOrder(env,{...order,substitution},'substitution.accepted-and-drafted',undefined,`customer:${shopper.id}`,{before})
 } catch(error) {
  // Concurrent acceptance of the same offer observes the committed draft.
  const current=await ownOrder(env,shopper,order.id)
  if(current.substitution?.status==='accepted'&&current.substitution.id===offerId) return current
  throw error
 }
}
