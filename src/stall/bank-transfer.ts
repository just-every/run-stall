import type { Bindings } from '../auth.server'
import { audit,changed,commit } from './access'
import { fail,requirePerson,text,type Actor } from './model'
import { publicTaxCommerce } from './tax/commerce'

export async function bankTransferSettings(db:D1Database) {
 const row=await db.prepare('SELECT revision,enabled,instructions FROM st_bank_transfer_settings WHERE id=1').first<{revision:string;enabled:number;instructions:string}>()
 return {revision:row?.revision??null,enabled:!!row?.enabled,instructions:row?.instructions??''}
}

export async function bankTransferAvailable(env:Bindings) {
 const settings=await bankTransferSettings(env.DB)
 if(!settings.enabled) return false
 const tax=await publicTaxCommerce(env)
 return !tax.enabled&&!tax.requiresReview
}

export async function configureBankTransfer(env:Bindings,actor:Actor,p:any) {
 requirePerson(actor)
 if(actor.role!=='owner') fail('FORBIDDEN','Only the owner may configure bank transfer.',403)
 if(typeof p.enabled!=='boolean') fail('INPUT','Choose whether to offer bank transfer.',400)
 const prior=await bankTransferSettings(env.DB)
 if(p.revision!==prior.revision) fail('CHANGED','Review the current bank transfer settings before saving.')
 const instructions=p.enabled?text(p.instructions,'Bank transfer instructions',2000):prior.instructions
 const revision=crypto.randomUUID()
 await commit(env.DB,actor,[
  env.DB.prepare('INSERT INTO st_bank_transfer_settings VALUES(1,?,?,?) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,enabled=excluded.enabled,instructions=excluded.instructions WHERE st_bank_transfer_settings.revision=?').bind(revision,p.enabled?1:0,instructions,prior.revision),
  changed(env.DB),audit(env.DB,actor,'shop',p.enabled?'bank-transfer.enabled':'bank-transfer.disabled'),
 ])
 return {revision,enabled:p.enabled,instructions}
}

export function snapshotTransferInstructions(db:D1Database,orderId:string,revision:string) {
 return [db.prepare(`INSERT INTO st_bank_transfer_instructions (order_id,instructions)
  SELECT ?,instructions FROM st_bank_transfer_settings WHERE id=1 AND enabled=1 AND revision=?
  AND NOT EXISTS(SELECT 1 FROM st_tax_commerce WHERE id=1 AND (enabled=1 OR restored=1))`).bind(orderId,revision),changed(db)]
}

export async function transferInstructions(db:D1Database,orderId:string) {
 return (await db.prepare('SELECT instructions FROM st_bank_transfer_instructions WHERE order_id=?').bind(orderId).first<{instructions:string}>())?.instructions
}
