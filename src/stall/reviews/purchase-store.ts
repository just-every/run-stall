import { analyticsTestOrder } from '../analytics/test-mode'
import type { Order } from '../model'
import type { ModerationReview, ModerationStatus, ReviewLine } from './model'

export const purchaseSource = 'native-purchase'
export const publicReviewFilter = `(source <> '${purchaseSource}' OR json_extract(value_json,'$.status') = 'approved')`
export const purchaseSourceId = (orderId:string,sku:string) => JSON.stringify([orderId,sku])
const paidPurchase = (order:Order) => !!order.payment && !analyticsTestOrder(order) && order.analyticsExcluded !== 'imported'
export const needsReviewShipment = (order:Order) => paidPurchase(order) && !!order.reservation && order.status==='reserved' && order.shipment?.status!=='shipped'
export const fulfilledLine = (order:Order,sku:string) => paidPurchase(order) &&
 (order.shipment?.status === 'shipped' || (order.shipment?.status === 'partial' && !!order.shipment.fulfilledSkus?.includes(sku)))

export async function accountReviewLines(db:D1Database,email:string,orders:Order[]):Promise<Map<string,ReviewLine[]>> {
 const eligible = orders.filter(order=>order.lines.some(line=>fulfilledLine(order,line.sku)))
 if(!eligible.length) return new Map()
 const [reviews,products] = await db.batch([
  db.prepare(`SELECT source_id AS id,json_extract(value_json,'$.status') AS status FROM st_reviews WHERE source=? AND reviewer_email=?`).bind(purchaseSource,email),
  db.prepare('SELECT id FROM st_products'),
 ]) as [D1Result<{id:string;status:ModerationStatus}>,D1Result<{id:string}>]
 const states = new Map(reviews.results.map(row=>[row.id,row.status]))
 const productIds = new Set(products.results.map(row=>row.id))
 return new Map(eligible.map(order=>[order.id,order.lines.filter(line=>
  fulfilledLine(order,line.sku) && productIds.has(line.productSku ?? line.sku)
 ).map(line=>({sku:line.sku,name:line.name,status:states.get(purchaseSourceId(order.id,line.sku)) ?? 'eligible'}))]))
}

export const moderationPageSize = 50
export async function moderationQueue(db:D1Database,status:ModerationStatus,offset:number) {
 const [list,count] = await db.batch([
  db.prepare(`SELECT r.id,r.value_json,coalesce(json_extract(p.value_json,'$.name'),r.product_id) AS productName
   FROM st_reviews r LEFT JOIN st_products p ON p.id=r.product_id
   WHERE r.source=? AND json_extract(r.value_json,'$.status')=?
   ORDER BY json_extract(r.value_json,'$.date') DESC,r.id LIMIT ? OFFSET ?`).bind(purchaseSource,status,moderationPageSize,offset),
  db.prepare(`SELECT count(*) AS total FROM st_reviews WHERE source=? AND json_extract(value_json,'$.status')=?`).bind(purchaseSource,status),
 ]) as [D1Result<{id:string;productName:string;value_json:string}>,D1Result<{total:number}>]
 const reviews:ModerationReview[] = list.results.map(row=>{
  const {rating,body,reviewerName,date,revision} = JSON.parse(row.value_json)
  return {id:row.id,productName:row.productName,rating,body,reviewerName,date,revision}
 })
 return {reviews,total:count.results[0].total,limit:moderationPageSize}
}
