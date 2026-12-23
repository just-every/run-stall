import type { Bindings } from '../../auth.server'
import { Problem } from '../model'

const key='tax-quote-failure'
export type QuoteFailure={code:string;message:string;since:string;at:string;count:number}
/** Failures that are the shop's or Stripe's, not the buyer's. */
export const providerProblem=(error:unknown):error is Problem=>error instanceof Problem&&['TAX_CONFIGURATION','TAX_ACCOUNT','TAX_CREDENTIAL','TAX_MISMATCH','TAX_UNAVAILABLE','TAX_RESPONSE'].includes(error.code)
export async function quoteFailures(env:Bindings):Promise<QuoteFailure|null> {
 const row=await env.DB.prepare('SELECT value_json FROM st_operations WHERE key=?').bind(key).first<{value_json:string}>()
 return row?JSON.parse(row.value_json):null
}
/** Buyers who could not be quoted could not pay. The owner sees that, and why, until a quote works again. */
export async function quoteFailed(env:Bindings,error:unknown) {
 if(!providerProblem(error))return
 const at=new Date().toISOString()
 await env.DB.prepare("INSERT INTO st_operations(key,value_json) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value_json=json_set(excluded.value_json,'$.since',json_extract(st_operations.value_json,'$.since'),'$.count',json_extract(st_operations.value_json,'$.count')+1)").bind(key,JSON.stringify({code:error.code,message:error.message,since:at,at,count:1})).run()
}
export const quoteAnswered=(env:Bindings)=>env.DB.prepare('DELETE FROM st_operations WHERE key=?').bind(key).run()
