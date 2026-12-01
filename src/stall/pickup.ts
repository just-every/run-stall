import type { Order, OrderShipping } from './model'

export const pickupLabels = {
 awaiting_payment: 'Awaiting payment',
 preparing: 'Preparing for pickup',
 ready: 'Ready for pickup',
 picked_up: 'Picked up',
} as const

/** Shopper-safe projection of the order's saved location and progress. */
export function pickupSummary(order: Pick<Order, 'shipping'|'payment'|'pickup'|'shipment'|'erasedAt'>) {
 if(order.erasedAt||order.shipping?.service.kind!=='pickup'||['partial','shipped'].includes(order.shipment?.status??'')) return
 const {name,address,hours,instructions}=order.shipping.place??{}
 const status: keyof typeof pickupLabels=order.pickup?.collection?.completedAt?'picked_up' : order.pickup?'ready' : order.payment?'preparing' : 'awaiting_payment'
 return {status,name,address,hours,instructions}
}

export type PickupSummary = NonNullable<ReturnType<typeof pickupSummary>>
export type PickupLocation = Pick<NonNullable<OrderShipping['place']>, 'name'|'address'|'hours'|'instructions'>
