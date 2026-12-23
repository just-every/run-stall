/** Units of one item that buyers at the payment hold, and when the last of them ends. */
export type Held = { quantity: number; until: string }

/** What the next buyer reads when the goods are with someone else at the payment. */
export function heldMessage({ quantity, until }: Held, now = Date.now()) {
 const minutes = Math.max(1, Math.ceil((Date.parse(until) - now) / 60000))
 return `${quantity === 1 ? 'Another buyer is paying for the last one' : `Other buyers are paying for the last ${quantity}`} right now. ${minutes > 60 ? 'Try again later.'
  : `If they do not finish, you can buy it in about ${minutes} minute${minutes === 1 ? '' : 's'}.`}`
}
/** The stock line of a physical item in the shop. */
export const stockLabel = (item: { available?: string; held?: Held }) => Number(item.available) > 0 ? `${item.available} available` : item.held ? 'On hold' : 'Sold out'
