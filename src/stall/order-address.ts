import type { Bindings } from '../auth.server'
import { addressDiffers } from './address-change'
import { exactRevision } from './fulfilment'
import { postalKey, validPlace } from './market'
import { actorLabel, fail, requirePerson, text, type Actor, type Order } from './model'
import { observeShipment } from './shipment-sync'
import { readOrder, saveOrder } from './store'

const line = ({ name, address }: NonNullable<Order['shippingDetails']>) => [name, address.line1, address.line2, `${address.city}, ${address.state} ${address.postal_code}`].filter(Boolean).join(', ')

/** The postal code may only go back to the one postage was worked out for, when the customer typed another at Stripe. */
function place(order: Order, p: Record<string, unknown>) {
 if (p.postal_code === undefined || !addressDiffers(order)) return {}
 const country = order.shippingDetails!.address.country, state = text(p.state, 'State', 60), postal_code = text(p.postal_code, 'Postal code', 20)
 if (postal_code === order.shippingDetails!.address.postal_code) return {}
 if (postalKey(country, postal_code) !== order.shipping!.postalCode || !validPlace({ state, postal_code, country })) fail('ADDRESS_QUOTE', `Postage was worked out for ${order.shipping!.postalCode}. The parcel can go there, or to the address the customer paid with.`, 400)
 return { state: state.toUpperCase(), postal_code }
}
/** A person mends a mistyped address while the goods are still here. Postage and tax were settled for the
 * country, state and postal code, so those stay. A note keeps the address the customer paid with. */
export async function correctAddress(env: Bindings, actor: Actor, p: Record<string, unknown>): Promise<Order> {
 requirePerson(actor)
 const before = await readOrder(env.DB, text(p.orderId, 'Order'))
 exactRevision(before, p)
 if (before.erasedAt) fail('ERASED', 'An erased order has no address to correct.')
 const order = await observeShipment(env, actor, before), paid = order.shippingDetails
 if (!paid || order.pickup || order.shipping && order.shipping.service.kind !== 'ship' || !['paid', 'reserved', 'shortfall'].includes(order.status)) fail('ADDRESS_FIXED', 'Only a paid order that is still to be shipped has an address to correct.')
 if (order.shipment && (order.shipment.status !== 'draft' || order.shipment.dispatches?.length)) fail('ALREADY_SHIPPED', 'A parcel of this order has left or is leaving. Ask the carrier to redirect it.')
 if (order.tax) fail('TAX_ADDRESS', 'Sales tax was calculated for this address. Refund the order and let the customer check out again.')
 const shippingDetails = { name: text(p.name, 'Customer name', 200), address: { ...paid.address, line1: text(p.line1, 'Address line 1', 200), line2: p.line2 ? text(p.line2, 'Address line 2', 200) : '', city: text(p.city, 'City', 200), ...place(order, p) } }
 if (line(shippingDetails) === line(paid)) fail('UNCHANGED', 'This is already the delivery address.', 400)
 const note = { id: crypto.randomUUID(), text: `Delivery address corrected. The customer paid with: ${line(paid)}`, by: actorLabel(actor), at: new Date().toISOString() }
 return saveOrder(env, { ...order, shippingDetails, notes: [...(order.notes ?? []), note] }, 'order.address-corrected', actor)
}
