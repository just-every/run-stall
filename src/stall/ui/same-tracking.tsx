import type { Order } from './types'
import type { ParcelTracking } from '../model'
import { ordersWithTracking } from '../parcel-tracking'
import { shortId } from './presentation'

/** Two orders in one box may share a number, so this only asks the person to look before a customer is told. */
export function SameTracking({ orders, orderId, reference, tracking }: { orders: Pick<Order, 'id' | 'shipment'>[]; orderId: string; reference: string; tracking?: ParcelTracking }) {
  const others = ordersWithTracking(orders, orderId, reference, tracking)
  return others.length ? <p className="st-short" role="status">Order {others.map(order => shortId(order.id)).join(', ')} has this tracking number too. Check it before you approve the parcel.</p> : null
}
