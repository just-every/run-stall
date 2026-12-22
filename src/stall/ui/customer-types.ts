import type { Country } from '../market'
import type { customerOrder } from '../customers/account'
import type { ReviewLine } from '../reviews/model'

import type { PickupSummary } from '../pickup'
export type Address = {name:string;line1:string;line2?:string;city:string;state:string;postal_code:string;country:string}
export type OwnOrder = {receiptAvailable?:boolean;pickup?:PickupSummary;substitution?:ReturnType<typeof customerOrder>['substitution'];imported?:boolean;paid?:boolean;source?:{system:string;recordId:string};id:string;createdAt:string;status:string;currency:string;totalCents:number;lines:{sku:string;name:string;quantity:number;unitCents:number;digital?:boolean;personalization?:{key:string;value:string;label:string}[]}[];reviewLines?:ReviewLine[];shippingDetails?:{name:string;address:Address};shipment?:{status:string;dispatches?:{shippedAt:string;deliveryStatus?:string;tracking?:{trackingCode?:string;trackingUrl?:string;carton?:number}[]}[]};refunds:{id:string;status:string;amountCents:number}[]}
export type ReturnCase = {mayDelegate?:boolean;id:string;orderId:string;kind:string;state:string;lines:{sku:string;name:string;quantity:number;reason?:string;toSku?:string;toName?:string}[];note:string|null;createdAt:string;decidedAt:string|null;decision:string|null;replacementReserved:boolean;goodsReceivedAt?:string|null;inspectedAt?:string|null;refund?:{amountCents:number;currency?:string;status:'succeeded';source:'stripe'|'staff';lines:{sku:string;quantity:number}[]}|null;attachments?:{id:string;name:string;size:number}[];progress:{at:string;text:string}[]}
export type AccountData = {email:string;returnCases:ReturnCase[];orders:OwnOrder[];addresses:{id:string;revision:string;address:Address}[];requests:{id:string;orderId:string;kind:string;createdAt:string;goodsReceivedAt?:string}[];giftBalanceStatus:string}
export type BasketChanges = {quantityChanges?:{sku:string;previousQuantity:number;currentQuantity:number}[];omissions:{sku:string;reason:string}[];priceChanges:{sku:string;previousUnitCents:number;currentUnitCents:number}[]}
export type ReorderNotice = BasketChanges & {sourceOrderId:string;requiresCheckoutReview:true}
export type CartLine = {sku:string;quantity:number;personalization?:Record<string,string>}
export type CartShopper = {address?:Address;answers?:Record<string,string>;fieldsRevision?:string;note?:string;giftMessage?:string;giftReceipt?:boolean}
export type CartShipping = {service:string;quote:string;country?:Country;postalCode?:string}
export type CartValue = {lines:CartLine[];paymentMethod?:'store_credit'|'bank_transfer';customerEmail:string;promotionCode?:string;shopper?:CartShopper;shipping?:CartShipping;taxQuoteId?:string;taxTotalCents?:number;reorder?:ReorderNotice;recovery?:BasketChanges}
export type Cart = {id:string;revision:string;locked:boolean;orderId:string|null;value:CartValue}
