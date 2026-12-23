import { homeCountry, money, placeName, postalKey } from './market'
import { fail, type Order } from './model'

// The buyer typed another postal code at Stripe than the one postage was worked out for. The payment is taken, so the
// goods are set aside at once, and a parcel that costs more or that the shop does not deliver waits for a person.

/** `neededCents` is the postage to the address that was paid with, before any discount. Without it, the shop does not deliver there. */
export type AddressChange = { chargedCents: number; neededCents?: number; service?: string; at: string; decision?: { choice: 'send' | 'ask'; by: string; at: string } }
type Shipped = Pick<Order, 'shipping' | 'addressChange'> & { currency: string; shippingDetails?: { address?: { postal_code?: string; country?: string } } }

export function addressDiffers({ shipping, shippingDetails }: Pick<Shipped, 'shipping' | 'shippingDetails'>) {
 const to = shippingDetails?.address
 if (!shipping || !to || ['pickup', 'digital'].includes(shipping.service.kind)) return false
 const { country, postalCode } = shipping
 return !!country && to.country !== country || postalCode !== undefined && postalKey(to.country ?? '', to.postal_code) !== postalCode
}
/** The shop brings local deliveries itself, so another postal code needs another service at any price. */
const local = (order: Shipped) => order.shipping?.service.kind === 'delivery' && order.addressChange?.service !== order.shipping.service.name
/** True while the parcel waits for a person's decision. An address set back to the quoted postal code settles it. */
export const addressUndecided = (order: Shipped) => !!order.addressChange && order.addressChange.decision?.choice !== 'send'
 && (order.addressChange.neededCents === undefined || order.addressChange.neededCents > order.addressChange.chargedCents || local(order)) && addressDiffers(order)

/** What happened, in the words the desk, the owner's mail and an agent share. */
export function addressLine(order: Shipped) {
 const change = order.addressChange
 if (!change || !addressDiffers(order)) return ''
 const to = order.shippingDetails!.address!, quoted = order.shipping!, sum = (cents: number) => money(cents, order.currency)
 const start = `Postage was worked out for ${quoted.postalCode ? placeName(quoted.country ?? homeCountry, quoted.postalCode) : 'another address'}. The customer typed ${to.postal_code} at Stripe.${local(order) && change.service ? ` ${quoted.service.name} does not go there, ${change.service} does.` : ''}`
 if (change.neededCents === undefined) return `${start} The shop does not deliver there.`
 const more = change.neededCents - change.chargedCents
 return `${start} ${more > 0 ? `Postage there is ${sum(change.neededCents)}, so ${sum(more)} is missing.` : `Postage there is ${more ? 'no more than was charged' : 'the same'}.`}`
}
export const addressChoice = 'Send it anyway, ask the customer first, or cancel the order.'

export function refuseUndecided(order: Shipped) {
 if (addressUndecided(order)) fail('ADDRESS_DECISION', `${addressLine(order)} A person decides on the order first: ${addressChoice.toLowerCase()}`)
}
