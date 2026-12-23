import { digest } from '../access'
import { reviewBusinessRecords } from '../reviews/store'
import { balanceBusinessRecords } from './balances'
import { customerBusinessRecords } from './index'
import { historyBusinessRecords } from './order-history'
import { privacyBusinessRecords } from './privacy'

type Row=Record<string,unknown>
type Choice={email:string;channel:'email'|'sms';subscribed:number;source:string;proof_json:string|null;created_at:string;seq:number}
export const contactColumns=['email','name','tags','emailMarketing','emailMarketingAt','emailMarketingFrom','smsMarketing','smsMarketingAt','smsMarketingFrom','goodwillCreditCents','giftBalanceCents','addresses']
export const pastOrderColumns=['source','recordId','email','createdAt','status','paid','totalCents','shippingCents','taxCents','discountCents','refundedCents','currency','lines','shippingDetails','refunds','shipment']

export const reviewColumns=['productId','rating','title','body','reviewerName','reviewerEmail','date','reply','shown','verifiedPurchase','source','sourceId','media']

/** Everyone in the customer directory, with a marketing choice or with a balance the shop owes, bought here or not.
 * Nobody who was never asked is written down as a yes or a no. */
export async function contactRows(db:D1Database):Promise<Row[]> {
 const [directory,privacy,balances]=await Promise.all([customerBusinessRecords(db),privacyBusinessRecords(db),balanceBusinessRecords(db)])
 const holders=new Map(balances.accounts.map(row=>[row.id,row.email as string|null])),held=new Map<string,number>(),addresses=new Map<string,unknown[]>()
 for(const entry of balances.ledger) {
  const key=`${holders.get(entry.account_id)} ${entry.kind}`
  held.set(key,(held.get(key)??0)+Number(entry.amount_cents))
 }
 for(const {email,value} of directory.addresses)addresses.set(email,[...addresses.get(email)??[],value])
 const profiles=new Map(directory.profiles.map(profile=>[profile.id,profile.value])),people=new Map(directory.emails.map(row=>[row.email as string,profiles.get(row.customerId)]))
 const latest=new Map<string,Choice>(),refused=new Set(privacy.suppressions.map(row=>`${row.email_hash} ${row.channel}`))
 for(const choice of privacy.history as Choice[]) {
  const key=`${choice.email} ${choice.channel}`
  if(choice.seq>(latest.get(key)?.seq??0))latest.set(key,choice)
 }
 const emails=[...new Set([...people.keys(),...[...latest.values()].map(choice=>choice.email),...[...holders.values()].filter(email=>email!==null)])].sort()
 return Promise.all(emails.map(async email=>{
  const hash=await digest(email),person=people.get(email)
  const marketing=(channel:Choice['channel'])=>{
   const choice=latest.get(`${email} ${channel}`),no=refused.has(`${hash} ${channel}`),answer=no?'no':choice?.subscribed?'yes':'unknown'
   if(!choice||answer==='unknown')return {[channel+'Marketing']:answer}
   const proof=choice.proof_json?JSON.parse(choice.proof_json):null
   return {[channel+'Marketing']:answer,[channel+'MarketingAt']:proof?.at??choice.created_at,[channel+'MarketingFrom']:proof?.source??choice.source}
  }
  return {email,name:person?.name,tags:person?.tags,...marketing('email'),...marketing('sms'),
   goodwillCreditCents:held.get(`${email} credit`)??0,giftBalanceCents:held.get(`${email} gift`)??0,addresses:addresses.get(email)}
 }))
}

/** Every review, and whether shoppers see it. */
export async function reviewRows(db:D1Database):Promise<Row[]> {
 return (await reviewBusinessRecords(db)).reviews.map(({product_id,source,source_id,reviewer_email,value})=>({
  ...value,productId:product_id,reviewerEmail:reviewer_email,source,sourceId:source_id,
  shown:value.sourceModeration?value.sourceModeration.published:value.status===undefined||value.status==='approved',
 }))
}

/** Orders that were already closed in another shop and came here as history. */
export async function pastOrderRows(db:D1Database):Promise<Row[]> {
 return (await historyBusinessRecords(db)).map(({email,value})=>({
  ...value,email,source:value.source.system,recordId:value.source.recordId,
  refundedCents:value.refunds.filter(refund=>refund.status==='succeeded').reduce((sum,refund)=>sum+refund.amountCents,0),
 }))
}
