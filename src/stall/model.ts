import type { Country,Currency } from './market'
import type { DigitalFile } from './listing'
import type { IncludedTax } from './included-tax'
import type { TaxSnapshot } from './tax/commerce-provider'
import type { TaxRefundAllocation } from './tax/transactions'
import type { ShopperDetails } from './customers/checkout-details'
import type { StaffRole } from './permissions'
import type { ProductDetails } from './product-details'
import type { PromotionSnapshot } from './promotions/model'
import type { AnalyticsSnapshot } from './analytics/model'
import type { MailRefusal } from './order-notices'
import type { AddressChange } from './address-change'
export class Problem extends Error {
 /** `pier` is Pier's own refusal: its code and what it says about the goods. */
 constructor(public code:string, message:string, public status=409, public pier?:{code:string;details?:any}) { super(message) }
}
/** As much of an address as the owner's routing in Pier looks at. */
export type PierPlace={country:string;state?:string;postalCode?:string}
/** Whether Pier has the stock of a canceled order back: yes, not answered yet, refused because goods have left, or left to a person there. */
export type StockReturn={status:'returned'|'due'|'sent'|'by_hand';at:string}
export function fail(code:string,message:string,status=409):never { throw new Problem(code,message,status) }
export type Actor={id:string;email:string;role:string;version:number;sessionId?:string;agent:boolean;grantId?:string;businessConsent?:string;businessTool?:string;businessGuards?:D1PreparedStatement[];staffRole?:StaffRole;scopeRevision?:string;refundLimitCents?:number;separateApproval?:boolean}
export type ProductValue={details?:ProductDetails;publishAt?:string;archived?:true;sku:string;name:string;description:string;unitCents:number;active:boolean;draft?:Omit<ProductValue,'draft'>;approval?:Approval}
export type Product={id:string;value:ProductValue;revision:string}
export type Approval={scopeRevision?:string;by:string;version:number;at:string;revision:string}
export type Personalized={key:string;label:string;type:'text'|'choice'|'file';value:string;addOnCents:number;fileId?:string;fileName?:string}
export type Line={productSku?:string;variant?:Record<string,string>;personalization?:Personalized[];addOnCents?:number;description?:string;sku:string;name:string;quantity:number;unitCents:number} & ({itemId:string;digitalFile?:undefined}|{itemId?:undefined;digitalFile:DigitalFile})
export const physicalLines=(lines:Line[])=>lines.filter(line=>!line.digitalFile)
export type RefundKind='lines'|'shipping'|'goodwill'|'address_change'|'cancellation'
export type Refund={kind?:RefundKind;returnCaseId?:string;taxTreatment?:'no_tax_recorded'|'original_tax_allocated'|'goodwill_tax_unchanged'|'proportional_tax_reversed'|'sale_never_recorded';taxAllocation?:TaxRefundAllocation;taxReversalId?:string;accountingCategory?:'merchandise'|'shipping'|'goodwill'|'address_change'|'cancellation';id:string;lines:{sku:string;quantity:number}[];amountCents:number;reason:string;status:'draft'|'pending'|'succeeded'|'failed'|'canceled';preparedBy:string;approval?:Approval;startedAt?:string;stripeId?:string;source?:'staff'|'store_credit';label?:string;cause?:'lost_parcel';
 /** Stripe's code for why it refused this refund or why it failed. `failedAt` is there when it had been recorded as paid before that. */
 refusal?:string;failedAt?:string;
 /** Stripe Tax took the tax of this refund out of the sale and, once the refund failed, put it back with this transaction. */
 taxRestoredId?:string}
/** Money Stripe took off an order's payment that the order does not have: someone refunded it in Stripe itself, or with
 * `dispute` the customer's bank took it back. A dispute is `pending` until the bank decides.
 * `failed` is Stripe's code when a refund did not reach the customer after all. */
export type StripeRefund={stripeId:string;amountCents:number;at:string;pending?:true;failed?:string;dispute?:true}
type StripeSide=Pick<Order,'stripeRefunds'>
export const unrecordedRefunds=(order:StripeSide)=>(order.stripeRefunds??[]).filter(refund=>!refund.failed)
export const unrecordedCents=(order:StripeSide)=>unrecordedRefunds(order).reduce((sum,refund)=>sum+refund.amountCents,0)
/** The customer's bank took money of this payment back: `open` until it decides, then `lost` until a person records it. */
export const disputeOf=(order:StripeSide)=>{const found=unrecordedRefunds(order).filter(refund=>refund.dispute);return found.some(refund=>refund.pending)?'open' as const:found.length?'lost' as const:undefined}
/** Every refund of this payment for a sum of money: the order's own, and those made in Stripe that nobody has recorded yet.
 * What these were for is not known, so they name no goods. */
export const moneyBack=(order:Pick<Order,'refunds'|'stripeRefunds'>):Refund[]=>[...order.refunds,...unrecordedRefunds(order).map(({stripeId,amountCents,at,pending}):Refund=>
 ({id:stripeId,stripeId,kind:'goodwill',lines:[],amountCents,reason:'',status:pending?'pending':'succeeded',preparedBy:'',startedAt:at}))]
/** What the customer has back, recorded on the order or not. A pending refund is not there yet. */
export const refundedCents=(order:{refunds:{status:string;amountCents:number}[]}&StripeSide)=>
 [...order.refunds.filter(refund=>refund.status==='succeeded'),...unrecordedRefunds(order).filter(refund=>!refund.pending)].reduce((sum,refund)=>sum+refund.amountCents,0)
/** Canceled here after part of it had left. Nothing more is sent, so what the customer gets back is decided like after a whole shipment. */
export const canceledPartly=(order:Pick<Order,'shipment'|'stockReturn'>)=>order.shipment?.status==='partial'&&!!order.stockReturn
/** The shop keeps nothing of this payment. */
export const paidBack=(order:Parameters<typeof refundedCents>[0]&{totalCents:number})=>order.totalCents>0&&refundedCents(order)>=order.totalCents
/** Money or goods leave only once the order agrees with Stripe, so nobody is refunded twice. */
export function refuseUnrecorded(order:Pick<Order,'stripeRefunds'>) {
 if(disputeOf(order)) fail('STRIPE_DISPUTE',disputeOf(order)==='open'?'The customer’s bank took this payment back and has not decided yet. Nothing can be sent or refunded until the dispute in Stripe is closed.':'The customer’s bank took this payment back for good. Record it on the order first.')
 if(unrecordedCents(order)) fail('STRIPE_REFUND','Stripe shows a refund of this payment that this order does not. Record it on the order first.')
}
/** `unanswered` marks an uncertain try that is over. Without it the answer may still come. */
export type TrackingNotice={refusal?:MailRefusal;status:'queued'|'submitted'|'failed'|'uncertain'|'suppressed';at:string;unanswered?:true;providerMessageId?:string}
/** One mail about money or an accepted return. `id` is the refund or the return case, so each has one mail.
 * `refund_failed` takes back a refund mail. Its `id` is `failed-` and the refund. */
export type CustomerNotice={id:string;kind:'refund'|'cancellation'|'return'|'refund_failed';day:string;amountCents:number;status:TrackingNotice['status'];at:string;unanswered?:true;byAgent?:true;off?:true;restored?:true;refusal?:MailRefusal}
/** Who found an unclear mail among the sent messages of the mail service, and when. */
export type MailCheck={notice:'confirmation'|'pickup'|'tracking'|CustomerNotice['kind'];dispatchId?:string;noticeId?:string;by:string;at:string}
export type ShipmentLine={orderLineId:string;itemId:string;quantity:string}
export type ParcelTracking={trackingCode:string;trackingUrl?:string}
export type PierDispatch={id:string;reference:string;shippedAt?:string;deliveryStatus?:string;tracking:{carton?:number;trackingCode?:string;trackingUrl?:string}[];trackingNotice?:TrackingNotice;lines?:ShipmentLine[];recordedBy?:'agent';parcel?:{id:string;preparedBy:string;approval:Approval;batchId?:string;tracking?:ParcelTracking}}
/** Stall's own agent sent the parcel, or an agent recorded it in Pier. Agents do not mail customers. */
export const sentByAgent=(dispatch:Pick<PierDispatch,'recordedBy'|'parcel'>)=>dispatch.recordedBy==='agent'||!!dispatch.parcel?.approval.by.startsWith('agent:')
export type Shipment={id:string;reference:string;status:'draft'|'pending'|'partial'|'shipped';preparedBy:string;approval?:Approval;batchId?:string;pierShipmentId?:string;dispatches?:PierDispatch[];fulfilledSkus?:string[];lines?:ShipmentLine[];tracking?:ParcelTracking}
export const shipmentStarted=(shipment?:Shipment)=>!!shipment&&(shipment.status!=='draft'||!!shipment.dispatches?.length)
/** Pier command ID of a sale made in another place, such as Etsy or a market. */
export const elsewherePrefix='stall-elsewhere-'
/** Who the order is for. A pickup order has no delivery details, only the name given at checkout. */
export const customerName=(order:{shippingDetails?:{name?:string};shopper?:{address?:{name?:string}}})=>order.shippingDetails?.name??order.shopper?.address?.name
/** The shop accepted a cancellation and its whole payment went back before anything was sent. */
export const canceledOrder=(order:Pick<Order,'refunds'|'shipment'>)=>!shipmentStarted(order.shipment)&&order.refunds.some(r=>r.kind==='cancellation'&&r.status==='succeeded')
/** A case refund awaiting approval. A cancellation draft lapses once goods have left. */
export const caseRefundDraft=(order:Pick<Order,'refunds'|'shipment'>)=>order.refunds.some(r=>r.returnCaseId&&r.status==='draft'&&!(r.kind==='cancellation'&&shipmentStarted(order.shipment)))
/** The whole refund Stall drafts when a paid order finds too little stock. It is a proposal: any other way out replaces it. */
export const shortageDraft=(refund:Pick<Refund,'status'|'preparedBy'>)=>refund.status==='draft'&&refund.preparedBy==='stall'
/** A paid order whose goods Pier has not set aside. The minute's run asks Pier again, once Stripe holds its sales tax. */
export const asksPierAgain=(order:Pick<Order,'hold'|'tax'>)=>!!order.hold&&(!order.tax||!!order.tax.transactionId)
export { shopCurrency,homeCountry as shopCountry } from './market'
export type DeliveryEstimate={earliest:string;latest:string}
export type OrderShipping={service:{code:string;name:string;kind:'ship'|'pickup'|'delivery'|'digital'};country?:Country;postalCode?:string;quote:string;profiles:{id:string;name:string;revision:string}[];estimate?:DeliveryEstimate;place?:{name?:string;address?:string;hours?:string;instructions?:string;zipPrefixes?:string[];feeCents?:number;minimumCents?:number}}
export type OrderPickup={
 ready:{by:string;at:string;mailedAt?:string;refusal?:MailRefusal;notice:'pending'|'sent'|'failed'|'uncertain'|'off'}
 collection?:Approval & {completedAt?:string;dispatchId?:string}
}
export type Assignment={id:string;assigneeId:string|null;by:string;at:string}
export type OrderNote={id:string;text:string;by:string;at:string;redaction?:{by:string;at:string;reason:string}}
export type ManualPayment={label:string;method:'cash'|'check'|'bank_transfer'|'other';amountCents:number;receivedOn:string;reference?:string;by:string;at:string}
/** `feeCents` is what Stripe kept, read from Stripe after the payment; null when it took the fee in another currency. */
export type Payment={source?:'stripe';sessionId:string;intentId:string;paidAt:string;feeCents?:number|null}|{source:'staff';label:string;sessionId?:never;intentId?:never;paidAt:string}|{source:'store_credit';remainingCreditCents:number;sessionId?:never;intentId?:never;paidAt:string}
export type SubstitutionLine=Pick<Extract<Line, {itemId:string}>,'sku'|'itemId'|'name'|'quantity'|'unitCents'>
export type SubstitutionChange={original:SubstitutionLine;replacement:SubstitutionLine}
export type Substitution={
 id:string;proposedBy:string;observedAt:string;changes:SubstitutionChange[];
} & (
 | {status:'proposed'}
 | {status:'offered';approval:Approval}
 | {status:'accepted';approval:Approval;acceptedAt:string;shipmentDraft:{id:string;offerId:string;lines:SubstitutionLine[];stockCheckedAt:string}}
)
/** Why Stripe does not hold this order's sales tax, or the tax of one of its refunds, yet. */
export type OpenTax={code:string;message:string;since:string;refundId?:string}
/** A paid order another shop took and this one fulfils. Its tax and discount are what the customer paid there. */
export type MovedFrom={system:string;recordId?:string;discountCents:number;taxCents:number|null}
export type Order={movedFrom?:MovedFrom;bankTransfer?:true;bankTransferArchived?:true;draftId?:string;analytics?:AnalyticsSnapshot;analyticsExcluded?:'test'|'imported';tax?:TaxSnapshot;taxOpen?:OpenTax;includedTax?:IncludedTax;shopper?:ShopperDetails;promotion?:PromotionSnapshot;confirmation?:{status:'uncertain'|'sent'|'failed';at:string;unanswered?:true;code?:'mail_off'|'not_sent';refusal?:MailRefusal};customerNotices?:CustomerNotice[];mailChecked?:MailCheck[];trackingMailRestored?:true;notes?:OrderNote[];tags?:string[];channel?:'online'|'manual'|'checkout_link'|'buy_button';manualPayment?:ManualPayment;taxTreatment?:'no_tax_recorded';assignments?:Assignment[];id:string;revision:string;customerEmail:string|null;erasedAt?:string;lines:Line[];totalCents:number;shippingCents?:number;shipping?:OrderShipping;pickup?:OrderPickup;currency:Currency;status:'checkout_pending'|'awaiting_payment'|'paid'|'shortfall'|'reserved'|'shipped'|'picked_up';createdAt:string;taxBillingAddress?:{line1:string;line2:string;city:string;state:string;postal_code:string;country:string};shippingDetails?:{name:string;address:{line1:string;line2:string;city:string;state:string;postal_code:string;country:string}};requestDigest:string;checkoutKey:string;pierOrigin?:string;pierCustomerId?:string;checkout?:{id:string;url:string};checkoutExpiredAt?:string;hold?:{until:string;bank?:true;pier?:{id:string;shipTo?:PierPlace}};stockReturn?:StockReturn;addressChange?:AddressChange;payment?:Payment;reservation?:{id:string;reference:string;lines:any[]};shipment?:Shipment;substitution?:Substitution;refunds:Refund[];stripeRefunds?:StripeRefund[]}
// Imported history, staff-recorded sales and store-credit orders carry no processor payment confirmation.
export function hasReceipt(order: Order): order is Order & { payment: Extract<Payment, { sessionId: string }> } {
 return !!order.payment && typeof order.payment.sessionId === 'string'
}
export const text=(v:unknown,name:string,limit=160):string=>typeof v==='string'&&v.trim()&&v.length<=limit?v.trim():fail('INPUT',`${name} is required (at most ${limit} characters).`,400)
export function canOfferSubstitution(order:Pick<Order,'payment'|'customerEmail'|'erasedAt'|'shipment'|'refunds'|'lines'|'shipping'>&{status:string}) {
 return !!order.payment&&order.shipping?.service.kind!=='pickup'&&physicalLines(order.lines).length>0&&!!order.customerEmail&&!order.erasedAt&&!order.shipment&&['paid','shortfall'].includes(order.status)
  &&!order.refunds.some(refund=>['draft','pending','succeeded'].includes(refund.status)&&!shortageDraft(refund))
}
export const integer=(v:unknown,name:string,min=0,max=100000000):number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=min&&v<=max?v:fail('INPUT',`${name} must be a whole number between ${min} and ${max}.`,400)
export const supplier=(a:Actor)=>['owner','admin'].includes(a.role)||!!a.staffRole
export function requireSupplier(a:Actor) { if(!supplier(a)) fail('FORBIDDEN','Only an owner or administrator may manage the shop.',403) }
export function requirePerson(a:Actor) { if(a.agent) fail('PERSON_REQUIRED','Agents prepare drafts; a person must approve this exact revision.',403) }
export const actorLabel=(a:Actor)=>a.agent?`agent:${a.grantId}`:a.id
export const approval=(a:Actor,revision:string):Approval=>({by:a.id,version:a.version,...(a.scopeRevision?{scopeRevision:a.scopeRevision}:{}),at:new Date().toISOString(),revision})
export function email(value:unknown) { const e=text(value,'Customer email',254).toLowerCase(); if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) fail('INPUT','Enter a valid customer email.',400); return e }
