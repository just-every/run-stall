import type { Bindings } from '../../auth.server'
import { Problem } from '../model'
import { readOrder,saveOrder } from '../store'
import { validateSession } from '../stripe'
import { originalCheckout } from '../stripe-recovery'

const unpaid=`json_extract(o.value_json,'$.bankTransfer') IS NULL AND json_extract(o.value_json,'$.payment') IS NULL AND json_extract(o.value_json,'$.createdAt')<?`
const dayOld=()=>new Date(Date.now()-25*3600000).toISOString()

/** Records that Stripe can no longer take these payments: it reports the checkout
 * expired, or reports none was created (no write is sent after 23 hours).
 * An open, completed, ambiguous or unanswered lookup changes nothing. */
async function closeExpired(env:Bindings,rows:{id:string}[],action:string) {
 for(const row of rows) {
  try {
   const order=await readOrder(env.DB,row.id),session=await originalCheckout(env,order,order.checkout?.id,true)
   if(session) { validateSession(order,session); if(session.status!=='expired') continue }
   await saveOrder(env,{...order,checkoutExpiredAt:new Date().toISOString()},action,undefined,'stripe',{before:[],after:()=>[env.DB.prepare("DELETE FROM st_promotion_allocations WHERE order_id=? AND status='reserved'").bind(order.id)]})
  } catch(error) { if(!(error instanceof Problem)) throw error }
 }
}

/** An unpaid checkout holds its promotion use while Stripe could still take its
 * payment. A day on, the scheduled run releases the hold. */
export async function releaseExpiredHolds(env:Bindings) {
 if(!env.STRIPE_SECRET_KEY) return
 const {results}=await env.DB.prepare(`SELECT a.order_id AS id FROM st_promotion_allocations a JOIN st_orders o ON o.id=a.order_id WHERE a.status='reserved' AND ${unpaid} ORDER BY random() LIMIT 20`).bind(dayOld()).all<{id:string}>()
 await closeExpired(env,results,'promotion.released')
}

/** A checkout the customer left unpaid must not hold up the erasure of their details for good. */
export async function closeAbandonedCheckouts(env:Bindings,customerEmail:string) {
 if(!env.STRIPE_SECRET_KEY) return
 const {results}=await env.DB.prepare(`SELECT o.id FROM st_orders o WHERE json_extract(o.value_json,'$.customerEmail')=? AND ${unpaid} AND json_extract(o.value_json,'$.checkoutExpiredAt') IS NULL ORDER BY json_extract(o.value_json,'$.createdAt') LIMIT 20`).bind(customerEmail,dayOld()).all<{id:string}>()
 await closeExpired(env,results,'checkout.expired')
}
