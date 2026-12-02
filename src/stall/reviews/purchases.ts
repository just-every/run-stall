import type { Bindings } from '../../auth.server'
import { audit, changed, commit, current, digest, live, systemAudit } from '../access'
import { customerCommit, ownOrder } from '../customers/account'
import { body, json } from '../headless/common'
import { fail, integer, requirePerson, text, type Actor } from '../model'
import { authorize } from '../permissions'
import { fulfilledLine, moderationQueue, purchaseSource, purchaseSourceId } from './purchase-store'
import type { ModerationStatus } from './model'

export async function submitPurchaseReview(env:Bindings,actor:Actor,input:Record<string,unknown>) {
 if(Object.keys(input).some(key=>!['orderId','sku','rating','body','reviewerName'].includes(key))) {
  fail('INPUT','Supply the purchased line, a rating, a written review and an optional display name.',400)
 }
 const order = await ownOrder(env,actor,text(input.orderId,'Order ID',100))
 const sku = text(input.sku,'Purchased SKU',100)
 const line = order.lines.find(item=>item.sku===sku)
 if(!line) fail('NOT_FOUND','Purchased line not found.',404)
 if(!fulfilledLine(order,sku)) fail('REVIEW_FULFILLMENT','You can review this item once every unit on the purchased line has shipped.')
 const reviewerEmail = actor.email.toLowerCase(), emailHash = await digest(reviewerEmail)
 const id = crypto.randomUUID(), sourceId = purchaseSourceId(order.id,sku), productId = line.productSku ?? sku
 const value = {
  rating:integer(input.rating,'Star rating',1,5), body:text(input.body,'Review',10000),
  reviewerName:input.reviewerName===undefined||input.reviewerName===''?'Shopper':text(input.reviewerName,'Public display name',200),
  title:'', date:new Date().toISOString(),
  reply:'', sourceVerified:false, verifiedPurchase:true, media:[], status:'pending', revision:crypto.randomUUID(),
 }
 const db = env.DB
 if(!await db.prepare('SELECT 1 FROM st_products WHERE id=?').bind(productId).first()) fail('NOT_FOUND','The purchased product is no longer recorded.',404)
 try {
  await customerCommit(env,actor,[
   db.prepare(`INSERT INTO st_reviews(id,product_id,source,source_id,reviewer_email,email_hash,value_json)
    SELECT ?,p.id,?,?,?,?,? FROM st_products p WHERE p.id=?
    AND EXISTS(SELECT 1 FROM st_orders WHERE id=? AND revision=?)
    AND NOT EXISTS(SELECT 1 FROM st_review_erasures WHERE email_hash=?)`).bind(id,purchaseSource,sourceId,reviewerEmail,emailHash,JSON.stringify(value),productId,order.id,order.revision,emailHash),
   changed(db),systemAudit(db,id,'reviews.submitted',`customer:${actor.id}`),
  ])
 } catch(error) {
  await customerCommit(env,actor)
  if(await db.prepare('SELECT 1 FROM st_reviews WHERE source=? AND source_id=? AND reviewer_email=?').bind(purchaseSource,sourceId,reviewerEmail).first()) {
   fail('REVIEW_DUPLICATE','You already reviewed this purchased line.')
  }
  if(await db.prepare('SELECT 1 FROM st_review_erasures WHERE email_hash=?').bind(emailHash).first()) {
   fail('REVIEW_ERASED','A review cannot be saved for this erased contact.')
  }
  throw error
 }
 return {id,status:value.status}
}

function moderationStatus(value:unknown):ModerationStatus {
 if(value==='pending'||value==='approved'||value==='rejected') return value
 return fail('INPUT','Choose a review status.',400)
}

export async function moderatePurchaseReviews(request:Request,env:Bindings) {
 const actor = await current(request,env)
 requirePerson(actor)
 authorize(actor,'reviews')
 if(request.method==='GET') {
  const params = new URL(request.url).searchParams
  const result = await moderationQueue(env.DB,moderationStatus(params.get('status') ?? 'pending'),integer(Number(params.get('offset') ?? 0),'Offset',0))
  await live(env,actor)
  return json(result)
 }
 if(request.method!=='POST') return fail('METHOD','Use GET or POST.',405)
 if(request.headers.get('origin')!==env.AUTH_ORIGIN) fail('ORIGIN','Use this shop’s own reviews desk.',403)
 const input = await body(request)
 const id = text(input.id,'Review ID',100), revision = text(input.revision,'Review revision',100)
 const status = moderationStatus(input.status)
 if(status==='pending') fail('INPUT','Choose to publish or withhold the review.',400)
 const db = env.DB
 await commit(db,actor,[
  db.prepare(`UPDATE st_reviews SET value_json=json_set(value_json,'$.status',?,'$.revision',?)
   WHERE id=? AND source=? AND json_extract(value_json,'$.revision')=? AND json_extract(value_json,'$.status')<>?`
  ).bind(status,crypto.randomUUID(),id,purchaseSource,revision,status),
  changed(db),audit(db,actor,id,status==='approved'?'reviews.approved':'reviews.rejected'),
 ])
 return json({id,status})
}
