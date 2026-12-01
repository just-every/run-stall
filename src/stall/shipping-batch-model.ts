import type { Approval } from './model'

export const shippingBatchLimit = 100
export type BatchOrder = { orderId:string; revision:string; reference:string }
export type BatchSkip = { orderId:string; code:string; reason:string }
export type BatchSelection = { eligible:BatchOrder[]; skipped:BatchSkip[] }
export type BatchReview = BatchSelection & { id?:string; revision?:string }
export type BatchOutcome = { orderId:string; status:'shipped'|'pending'; reason?:string }
export type ShippingBatch = BatchSelection & { id:string; revision:string; preparedBy:string; approval?:Approval }
