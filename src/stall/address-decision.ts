import type { Bindings } from '../auth.server'
import { addressDiffers, addressUndecided } from './address-change'
import { exactRevision } from './fulfilment'
import { delivers, postalKey } from './market'
import { actorLabel, fail, requirePerson, text, type Actor, type Order } from './model'
import { quoteShipping, type QuoteService } from './shipping-quote'
import { readOrder, saveOrder } from './store'

/** The postage to the paid address: the same service, or the cheapest one that goes there. */
async function postage(db: D1Database, order: Order): Promise<QuoteService | undefined> {
 const { country, postal_code } = order.shippingDetails!.address, postalCode = postalKey(country, postal_code)
 if (!delivers(country) || !postalCode) return undefined
 const { services } = await quoteShipping(db, order.lines, { country, postalCode })
 return services.find(service => service.code === order.shipping!.service.code)
  ?? services.filter(service => service.kind === 'ship').sort((a, b) => a.cents - b.cents)[0]
}

/** Writes down once what the other address means for the postage, before the goods are set aside. */
export async function noteAddressChange(env: Bindings, order: Order, actor?: Actor): Promise<Order> {
 if (order.addressChange || !addressDiffers(order)) return order
 const service = await postage(env.DB, order)
 return saveOrder(env, { ...order, addressChange: {
  chargedCents: (order.shippingCents ?? 0) + (order.promotion?.shippingDiscountCents ?? 0),
  ...(service ? { neededCents: service.cents, service: service.name } : {}), at: new Date().toISOString(),
 } }, 'order.address-differs', actor)
}

/** A person sends the parcel for the postage already paid, or notes that they are asking the customer. Canceling is `order.cancel`. */
export async function decideAddress(env: Bindings, actor: Actor, p: Record<string, unknown>): Promise<Order> {
 requirePerson(actor)
 const order = await readOrder(env.DB, text(p.orderId, 'Order')), choice = p.choice
 exactRevision(order, p)
 if (choice !== 'send' && choice !== 'ask') fail('INPUT', 'Choose send or ask. To cancel, cancel the order.', 400)
 if (!order.addressChange || !addressUndecided(order)) fail('ADDRESS_SETTLED', 'This order has no open question about its address.')
 return saveOrder(env, { ...order, addressChange: { ...order.addressChange, decision: { choice, by: actorLabel(actor), at: new Date().toISOString() } } }, choice === 'send' ? 'order.address-accepted' : 'order.address-asked', actor)
}
