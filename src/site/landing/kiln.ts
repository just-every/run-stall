// The homepage's one story: Fog & Clay, a ceramics studio in Asheville, North
// Carolina, through one kiln batch in October 2026. Every section reads its
// records from here, so an order, a mug or a dollar figure is the same
// wherever it appears. Weekdays follow the 2026 calendar; times are Eastern,
// 12-hour. All money is USD cents. No sales tax is drawn: Stall adds none
// until the owner turns it on. An order's code is the start of its ID, four characters on
// the shop's screens and eight in the shopper's account.

export const usd = (cents: number) => `${cents < 0 ? '−' : ''}$${(Math.abs(cents) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
/** Whole dollars, as a storefront prints them: $38. */
export const dollars = (cents: number) => usd(cents).replace('.00', '')
/** A separator that never starts or ends a line: no-break spaces on both sides. */
export const SEP = '\u00a0·\u00a0'
/** Words that stay on one line together: their spaces become no-break spaces. */
const nb = (words: string) => words.replaceAll(' ', '\u00a0')

export const shop = { name: 'Fog & Clay', domain: 'fogandclay.com' }

export type Glaze = 'fog' | 'speckle' | 'cobalt'
/** Kiln batch 12: three mugs, one glaze and one photo each; stock as listed. */
export const mugs: Record<Glaze, { name: string; price: number; stock: number; weight: string }> = {
  fog: { name: 'Fog mug', price: 3800, stock: 16, weight: '0.9 lb' },
  speckle: { name: 'Speckle mug', price: 3800, stock: 24, weight: '0.9 lb' },
  cobalt: { name: 'Cobalt mug', price: 4200, stock: 8, weight: '0.9 lb' },
}
export const glazes: Glaze[] = ['fog', 'speckle', 'cobalt']

/** The hero's shop page on the booth wall, Tuesday afternoon: three Fog mugs left (08). */
export const heroMug = { glaze: 'fog' as Glaze, left: 3 }

// 02 · Sunday, Oct 11: the move from Shopify, by its export files. One redirect
// file holds up to 200 rows. The preview names a product that has no SKU.
export const importFiles = ['products_export.csv', 'customers_export.csv', 'orders_export.csv', 'redirects_export.csv']
export const imported = [
  { label: 'Products', count: 86 },
  { label: 'Variants', count: 241 },
  { label: 'Customers', count: 1412 },
  { label: 'Orders', count: 3906 },
  { label: 'Redirects', count: 184 },
]
export const importCheck = { noSku: 3 }
// The one start line every Run Edit Run page shows, and the alternative for people who already have Node.
export const startLine = 'curl -fsSL https://runeditrun.com/install.sh | sh -s -- dev just-every/run-stall'
export const npxLine = 'npx -y @runeditrun/rer dev just-every/run-stall'

// 03 · Friday, Oct 16, 9:40 PM: the batch is listed and scheduled.
export const batch = { name: 'Kiln batch 12', publishes: `Publishes Fri, Oct\u00a016${SEP}10:00\u00a0PM\u00a0ET` }

// 04 · Friday 10:00 PM: the drop opens, and Ana P.'s checkout is its first order.
const FIRSTFIRE = 0.1
function order(lines: number, shipping: number) {
  const discount = Math.round(lines * FIRSTFIRE)
  return { lines, discount, shipping, total: lines - discount + shipping }
}
export const checkout = { glaze: 'speckle' as Glaze, code: 'FIRSTFIRE', service: 'USPS Ground Advantage', ...order(mugs.speckle.price, 685) }

// 05 · Friday 10:43 PM: the last Cobalt sells. Dana R. asked for a reminder, so
// a day later the link brings back the basket without it.
export const basket = { name: 'Dana R.', kept: 'fog' as Glaze, gone: 'cobalt' as Glaze }

// 06 · Overnight: 38 orders; the reader shows a Fog and a Cobalt mug to Black
// Mountain, NC with FIRSTFIRE, USPS Ground Advantage.
export const overnight = { orders: 38, ...order(mugs.fog.price + mugs.cobalt.price, 875) }

// 07 · Saturday, Oct 17, 8:00 AM: packing day. The tracking numbers are the ones
// the shop types in, in a carrier's form.
export const parcels = [
  { code: '7F3A', to: 'Ana P., Asheville\u00a0NC', items: 'Speckle mug', tracking: '9400 1118 9956 2041 7731 05' },
  { code: '2C91', to: 'June K., Portland\u00a0OR', items: 'Fog mug', tracking: '9400 1118 9956 2041 7731 12' },
  { code: 'B4E8', to: 'Sam L., Brooklyn\u00a0NY', items: 'Fog mug', tracking: '9400 1118 9956 2041 7731 29', fix: { was: '14 Elm St, Apt ?', now: 'Apt 3B\u00a0·\u00a0corrected' } },
  { code: '5D0C', to: 'Maya R., Denver\u00a0CO', items: 'Speckle mug × 3', tracking: '9400 1118 9956 2041 7731 36' },
  { code: 'A17E', to: 'Theo M., Austin\u00a0TX', items: 'Cobalt mug', tracking: '1Z 999 AA1 01 2345 6784' },
]
export const packing = { day: 'Sat, Oct\u00a017', count: 38 }

export const substitutionOrder = { code: '9D3E', name: 'Lena P.' }
// Each row is one line wherever the log is drawn at full size. Where a phone wraps a row, it breaks only between the
// groups below: every "·" stays mid-line between its neighbours, and no amount, name or last word is left alone.
export const agentLog = [
  { time: '2:14 PM', text: `Payment confirmed\u00a0· Speckle mug ${nb('sold out')}`, kind: 'alert' },
  { time: '2:15 PM', text: `Proposed Fog mug\u00a0· ${nb(`${heroMug.left} in stock`)}\u00a0· ${dollars(mugs.fog.price)}, ${nb('same price')}`, kind: 'step' },
  { time: '2:16 PM', text: 'You approved the offer for Lena', kind: 'you' },
  { time: '2:19 PM', text: 'You told Lena about the offer', kind: 'you' },
  { time: '2:31 PM', text: 'Lena accepted on her private order page', kind: 'reply' },
  { time: '2:32 PM', text: 'Stock rechecked and shipment draft prepared', kind: 'done' },
] as const
export const theoOrder = { name: 'Theo M.', city: 'Austin TX 78704' }

// 09 · June K.'s return: delivered Thursday, Oct 22; returned the next week.
export const juneReturn = {
  code: parcels[1].code, accountCode: '2c91f4a8', delivered: 'Oct 22', reason: 'Changed my mind', note: 'Still unused, in its box.', refund: mugs.fog.price, stripe: 're_3Q8x',
  steps: [
    { title: 'Accepted', detail: 'Oct 27' },
    { title: 'Received', detail: 'Oct 30' },
    { title: 'Inspected', detail: 'Resellable' },
    { title: 'Refunded', detail: usd(mugs.fog.price) },
  ],
}

// 10 · Saturday, Oct 31: month end. Stripe fees are 2.9% + 30¢ on each of
// October's 270 orders, on what was collected.
const books = { sales: 841260, discounts: -51240, refunds: -14106, shipping: 140285, orders: 270 }
const collected = books.sales + books.discounts + books.shipping
const fees = Math.round(collected * 0.029 + books.orders * 30)
export const report = {
  month: 'October',
  orders: books.orders,
  rows: [
    { label: 'Gross item sales', cents: books.sales },
    { label: 'Discounts', cents: books.discounts },
    { label: 'Refunds', cents: books.refunds },
    { label: 'Shipping collected', cents: books.shipping },
    { label: 'Net collected', cents: collected + books.refunds },
    { label: 'Payment fees', cents: fees },
  ],
}
/** The downloads under Settings, Business exports, that a bookkeeper takes. */
export const downloads = [
  { label: 'Orders', file: 'stall-orders.csv' },
  { label: 'Order lines', file: 'stall-lines.csv' },
  { label: 'Payments', file: 'stall-payments.csv' },
  { label: 'Refunds', file: 'stall-refunds.csv' },
]
