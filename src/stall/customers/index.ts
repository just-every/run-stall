import { historyImportResponse,ownHistoricalOrder } from './order-history'
import type { Bindings } from '../../auth.server'
import { current,live } from '../access'
import { fail,Problem,text } from '../model'
import { acceptSubstitution } from '../substitutions'
import { rawBody } from '../stripe'
import { account,customerActor,customerOrder,ownOrder,saveAddress } from './account'
import { directory,importCustomers,preview,customerCommand,directoryAuthority } from './directory'
import { merchantAddress } from './merchant-address'
import { submitPurchaseReview } from '../reviews/purchases'
const json=(value:unknown,status=200)=>Response.json(value,{status,headers:{'cache-control':'no-store','referrer-policy':'no-referrer','x-content-type-options':'nosniff'}})
/** Two hundred customers with their notes, as much as one file of past orders may hold. */
const importBytes=1_000_000
async function input(request:Request,limit=100000) {try{const p=JSON.parse(await rawBody(request,limit));if(!p||typeof p!=='object'||Array.isArray(p))fail('INPUT','Supply a JSON object.',400);return p}catch(error){if(error instanceof Problem)throw error;return fail('INPUT','Invalid JSON.',400)}}
export async function customerResponse(request:Request,env:Bindings):Promise<Response|null> {
 const path=new URL(request.url).pathname
 if(path==='/api/stall/account'||path.startsWith('/api/stall/account/')) {
  const actor=await customerActor(request,env)
  const substitution=/^\/api\/stall\/account\/orders\/([^/]+)\/substitution$/.exec(path)
  if(substitution) {
   if(request.method!=='POST')fail('METHOD','Use POST.',405)
   const order=await ownOrder(env,actor,decodeURIComponent(substitution[1]))
   const offerId=text((await input(request)).offerId,'Replacement offer')
   return json({order:customerOrder(await acceptSubstitution(env,actor,order,offerId))})
  }
  const receipt = /^\/api\/stall\/account\/orders\/([^/]+)\/receipt\.pdf$/.exec(path)
  if (receipt && request.method === 'GET') {
   const order = await ownOrder(env, actor, decodeURIComponent(receipt[1]))
   const { receiptResponse } = await import('./receipt')
   return receiptResponse(env.DB, order)
  }
  if(path==='/api/stall/account'&&request.method==='GET')return json(await account(env,actor,true))
  if(path==='/api/stall/account/reviews'&&request.method==='POST')return json(await submitPurchaseReview(env,actor,await input(request)),201)
  if(path.startsWith('/api/stall/account/orders/')&&request.method==='GET'){const id=decodeURIComponent(path.slice('/api/stall/account/orders/'.length));return json({order:id.startsWith('history-')?(await ownHistoricalOrder(env,actor,id)).order:customerOrder(await ownOrder(env,actor,id))})}
  if(path==='/api/stall/account/addresses'&&['POST','DELETE'].includes(request.method))return json(await saveAddress(env,actor,await input(request),request.method==='DELETE'))
  return fail('NOT_FOUND','Unknown customer account door.',404)
 }
 if(path==='/api/stall/customers'||path.startsWith('/api/stall/customers/')) {
  const actor=await current(request,env);directoryAuthority(actor)
  if(request.method!=='GET'&&request.headers.get('origin')!==env.AUTH_ORIGIN)fail('ORIGIN','Use this installation’s customer desk.',403)
  await live(env,actor)
  const historical=await historyImportResponse(request,env,actor);if(historical)return historical
  if(path==='/api/stall/customers'&&request.method==='GET')return json(await directory(env,actor))
  if(path==='/api/stall/customers/addresses'&&['POST','DELETE'].includes(request.method))return json(await merchantAddress(env,actor,await input(request),request.method==='DELETE'))
  if(path==='/api/stall/customers/import/preview'&&request.method==='POST')return json(await preview(env,actor,await input(request,importBytes)))
  if(path==='/api/stall/customers/import/apply'&&request.method==='POST')return json(await importCustomers(env,actor,await input(request,importBytes)))
  if(path==='/api/stall/customers'&&request.method==='POST')return json(await customerCommand(env,actor,await input(request)))
  return fail('NOT_FOUND','Unknown customer directory door.',404)
 }
 return null
}
export function customerErasureStatements(db:D1Database,email:string) {
 return [
  db.prepare('DELETE FROM st_customer_addresses WHERE email=?').bind(email),
  db.prepare(`UPDATE st_customers SET value_json='{"name":"","tags":[],"notes":[]}',revision=lower(hex(randomblob(16))) WHERE id IN(SELECT customer_id FROM st_customer_emails WHERE email=?)`).bind(email),
  db.prepare('DELETE FROM st_customer_emails WHERE email=?').bind(email),
  db.prepare('DELETE FROM st_customers WHERE NOT EXISTS(SELECT 1 FROM st_customer_emails e WHERE e.customer_id=st_customers.id)'),
 ]
}
export async function customerBusinessRecords(db:D1Database) {
 const [profiles,emails,addresses,segments]=await Promise.all([db.prepare('SELECT id,revision,value_json,created_at AS createdAt FROM st_customers ORDER BY id').all<any>(),db.prepare('SELECT email,customer_id AS customerId FROM st_customer_emails ORDER BY email').all(),db.prepare('SELECT id,email,revision,value_json,created_at AS createdAt FROM st_customer_addresses ORDER BY id').all<any>(),db.prepare('SELECT id,revision,value_json FROM st_customer_segments ORDER BY id').all<any>()])
 const records=(rows:any[])=>rows.map(({value_json,...r})=>({...r,value:JSON.parse(value_json)}))
 return {profiles:records(profiles.results),emails:emails.results,addresses:records(addresses.results),segments:records(segments.results)}
}
