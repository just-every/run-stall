export type PublicReview = { id:string; rating:number; title:string; body:string; reviewerName:string; date:string; reply:string; imported:boolean; source:string; sourceVerified:boolean; verifiedPurchase:boolean; media:{id:string;kind:'image'|'video';url:string}[] }
export type ModerationStatus = 'pending' | 'approved' | 'rejected'
export type ReviewLine = { sku:string; name:string; status:ModerationStatus | 'eligible' }
export type ModerationReview = Pick<PublicReview,'id'|'rating'|'body'|'reviewerName'|'date'> & { productName:string; revision:string }
export const reviewPolicy = 'We publish reviews about the purchased item. We hold back spam, abuse, personal information, incentivized reviews and AI-generated reviews. Positive and negative reviews follow the same rules.'
export function aggregateReviews(reviews:PublicReview[]) {
 return reviews.length?{ratingValue:reviews.reduce((sum,row)=>sum+row.rating,0)/reviews.length,reviewCount:reviews.length}:null
}
