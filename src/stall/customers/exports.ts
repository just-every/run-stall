import { digest } from '../access'
import { customerBusinessRecords } from './index'
import { historyBusinessRecords } from './order-history'
import { privacyBusinessRecords } from './privacy'

type Row=Record<string,unknown>
type Choice={email:string;channel:'email'|'sms';subscribed:number;source:string;proof_json:string|null;created_at:string;seq:number}
export const contactColumns=['email','name','tags','emailMarketing','emailMarketingAt','emailMarketingFrom','smsMarketing','smsMarketingAt','smsMarketingFrom']
export const pastOrderColumns=['source','recordId','email','createdAt','status','paid','totalCents','shippingCents','taxCents','discountCents','refundedCents','currency','lines','shippingDetails','refunds','shipment']

/** Everyone in the customer directory or with a marketing choice, bought here or not.
 * Nobody who was never asked is written down as a yes or a no. */
export async function contactRows(db:D1Database):Promise<Row[]> {
 const [directory,privacy]=await Promise.all([customerBusinessRecords(db),privacyBusinessRecords(db)])
 const profiles=new Map(directory.profiles.map(profile=>[profile.id,profile.value])),people=new Map(directory.emails.map(row=>[row.email as string,profiles.get(row.customerId)]))
 const latest=new Map<string,Choice>(),refused=new Set(privacy.suppressions.map(row=>`${row.email_hash} ${row.channel}`))
 for(const choice of privacy.history as Choice[]) {
  const key=`${choice.email} ${choice.channel}`
  if(choice.seq>(latest.get(key)?.seq??0))latest.set(key,choice)
 }
 const emails=[...new Set([...people.keys(),...[...latest.values()].map(choice=>choice.email)])].sort()
 return Promise.all(emails.map(async email=>{
  const hash=await digest(email),person=people.get(email)
  const marketing=(channel:Choice['channel'])=>{
   const choice=latest.get(`${email} ${channel}`),no=refused.has(`${hash} ${channel}`),answer=no?'no':choice?.subscribed?'yes':'unknown'
   if(!choice||answer==='unknown')return {[channel+'Marketing']:answer}
   const proof=choice.proof_json?JSON.parse(choice.proof_json):null
   return {[channel+'Marketing']:answer,[channel+'MarketingAt']:proof?.at??choice.created_at,[channel+'MarketingFrom']:proof?.source??choice.source}
  }
  return {email,name:person?.name,tags:person?.tags,...marketing('email'),...marketing('sms')}
 }))
}

/** Orders that were already closed in another shop and came here as history. */
export async function pastOrderRows(db:D1Database):Promise<Row[]> {
 return (await historyBusinessRecords(db)).map(({email,value})=>({
  ...value,email,source:value.source.system,recordId:value.source.recordId,
  refundedCents:value.refunds.filter(refund=>refund.status==='succeeded').reduce((sum,refund)=>sum+refund.amountCents,0),
 }))
}
