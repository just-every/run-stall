import type { Bindings } from '../auth.server'
import { sum } from './agent-summary'
import { elsewherePrefix, fail, Problem } from './model'
import { decimal, pierCommand, pierState, SCALE } from './pier'
import type { PierWriteCommand } from './pier-work'

// Pier from v0.1.12 on keeps a sale made in another place under one id and worth what the buyer paid, with the postage. It takes
// the amount late, takes refunds, and says who enters the sale in the books. Money it takes only after the owner has let this shop
// say it. An older Pier has no `sales` in its state and refuses these commands. There everything stays as elsewhere.ts and
// elsewhere-income.ts do it.

type Entry = { enteredBy: 'pier' | 'stall-export' | null; status: string }
type Amounts = { currency: string; lines: { itemId: string; paid: string }[]; postage: string | null }
export type OutsideSale = { id: string; amounts: (Amounts & { goods: string }) | null; refunds: { id: string; amount: string }[]; entry?: Entry }
type SaleOrder = { id: string; createdAt?: string; outsideSale?: OutsideSale }
export type PaidIncome = { currency: string; items: { sku: string; cents: number }[]; shippingCents: number; refunds: { cents: number }[] }
/** Why Pier keeps another amount than the one recorded here, as Pier's own code. */
export type Refusal = 'SALE_REFUNDED' | 'SALE_POSTED' | 'SALE_PRICED_IN_PIER' | 'SALE_PERMISSION' | 'REFUND_CONFLICT' | 'REFUND_AMOUNT' | 'SALE_AMOUNT_UNKNOWN' | 'STALL_KEY'
const refusals: string[] = ['SALE_REFUNDED', 'SALE_POSTED', 'SALE_PRICED_IN_PIER', 'SALE_PERMISSION', 'REFUND_CONFLICT', 'REFUND_AMOUNT', 'SALE_AMOUNT_UNKNOWN', 'STALL_KEY'] satisfies Refusal[]

export const checkOriginalSale = 'Do not resubmit. Ask the owner to check the original sale in Pier by place and order number, including any parcels and refunds.'

/** Only after a command was attempted. Pier's own refusals carry its code. */
export class UnconfirmedSale extends Problem {}
export function saleCommandFailure(error: unknown): never {
 if (error instanceof Problem && !error.pier && error.status >= 500 &&
  ['PIER_UNAVAILABLE', 'PIER_RESPONSE', 'PIER_REFUSED'].includes(error.code))
  throw new UnconfirmedSale(error.code, error.message, error.status)
 throw error
}

/** One id for the sale here, in Pier and in the books. The books show its first eighteen characters, so they come from the digest and not from the prefix. */
export const saleId = (id: string) => `E-${id.slice(elsewherePrefix.length, elsewherePrefix.length + 32)}`
export const keepsSales = (state: any) => state?.sales?.contract === 1
const maySayMoney = (state: any) => state.sales.mayTellAmounts === true
/** Pier's order for this sale, whatever words entered it. An older Pier still shows the id that a newer one put there. */
export const saleOrder = (state: any, id: string) => state.orders?.find((order: SaleOrder) => order.outsideSale?.id === saleId(id))

/** Who enters this sale in the books. Undefined with an older Pier, which does not say. */
export function enteredBy(state: any, order: SaleOrder): Entry['enteredBy'] | undefined {
 if (!keepsSales(state)) return
 // Entered before Pier kept sale ids. Pier decides by the day it took the order, in UTC.
 const day = order.createdAt?.slice(0, 10) ?? '', { enteredBy: choice, exportDays } = state.sales
 const route = order.outsideSale?.entry?.enteredBy
 if (choice === null || route === null) return null
 const covered = !!day && (exportDays as { from: string | null; until: string | null }[]).some(({ from, until }) => (!from || day >= from) && (!until || day <= until))
 // A previous period can belong to the export even after the owner switches back.
 // A shipment already invoiced by Pier never belongs in it.
 if (route === 'pier') return 'pier'
 if (route === 'stall-export' && !covered) return null
 return covered ? 'stall-export' : 'pier'
}

const plain = (cents: number) => (cents / 100).toFixed(2)
const cents = (amount: string): number => Number(decimal(amount) * 100n / SCALE)
function amountsOf(state: any, income: PaidIncome): Amounts {
 const itemOf = (sku: string): string => state.items.find((item: { sku: string }) => item.sku === sku)?.id ?? fail('ELSEWHERE_ITEM', `Pier no longer has an item ${sku}, so it cannot be told what was paid for it. Give the piece this SKU again in Pier, then repeat this call.`)
 return { currency: income.currency.toUpperCase(), lines: income.items.map(({ sku, cents }) => ({ itemId: itemOf(sku), paid: plain(cents) })), postage: plain(income.shippingCents) }
}
const same = (held: Amounts | null | undefined, told: Amounts) => !!held && held.currency === told.currency && cents(held.postage ?? '0') === cents(told.postage ?? '0')
 && held.lines.length === told.lines.length && told.lines.every(({ itemId, paid }) => held.lines.some(line => line.itemId === itemId && cents(line.paid) === cents(paid)))

/** Enters the sale under its id, with its amount or as "nobody knows yet". The sale decides, not the words: a lost answer, a call
 * that knew less and an order from before the ids all lead to the order Pier has. The caller compares the pieces. */
export async function enterSale(env: Bindings, state: any, { commandId, payload }: Extract<PierWriteCommand, { type: 'order.create' }>, wanted: { itemId: string; quantity: number }[], income: PaidIncome | undefined) {
 const { customerId, channel, customerPO } = payload
 try {
  return (await pierCommand(env, { commandId, type: 'order.create', payload: { customerId, channel, customerPO, lines: wanted.map(({ itemId, quantity }) => ({ itemId, quantity: String(quantity), price: null })),
   outsideSale: { id: saleId(commandId), amounts: income && maySayMoney(state) ? amountsOf(state, income) : null } } })).result
 } catch (error) {
  const known = error instanceof Problem && error.pier?.code === 'SALE_CONFLICT' ? (error.pier.details as { orderId?: string } | undefined)?.orderId : undefined
  const order = known && (await pierState(env)).orders?.find((order: SaleOrder) => order.id === known)
  if (!order) throw error
  return order
 }
}

type Told = { order: SaleOrder; refused?: Refusal }
/** What Pier says no to for good is an answer for the owner. Anything else is an error, and the same call goes on from there. */
async function settled(state: any, order: SaleOrder, command: Parameters<typeof pierCommand>[1], env: Bindings): Promise<Told> {
 if (!maySayMoney(state)) return { order, refused: 'SALE_PERMISSION' }
 try {
  const { result } = await pierCommand(env, command)
  if (result?.id !== order.id) fail('PIER_RESPONSE', 'Pier did not confirm the original order for this sale.', 502)
  return { order: result }
 } catch (error) {
  if (error instanceof Problem && refusals.includes(error.pier?.code ?? '')) return { order, refused: error.pier!.code as Refusal }
  saleCommandFailure(error)
 }
}

/** Tells Pier what the buyer paid when it does not have it, so that it enters that and never its own price. */
export async function tellAmounts(env: Bindings, state: any, id: string, order: SaleOrder, income: PaidIncome | undefined): Promise<Told> {
 if (!income || !keepsSales(state)) return { order }
 const amounts = amountsOf(state, income)
 if (same(order.outsideSale?.amounts, amounts)) return { order }
 // The amounts of a sale never change here, so one command id is enough for them.
 return settled(state, order, { commandId: `${id}-amounts`, type: 'order.outsideAmounts', payload: { orderId: order.id, saleId: saleId(id), amounts } }, env)
}

/** Tells Pier each refund it does not have yet, in order and under the id that the sales export gives it. */
export async function tellRefunds(env: Bindings, state: any, id: string, { order, refused }: Told, income: PaidIncome | undefined): Promise<Refusal | undefined> {
 if (refused || !income || !keepsSales(state)) return refused
 for (const [index, { cents: back }] of income.refunds.entries()) {
  const known = order.outsideSale?.refunds[index], refund = { id: `R-${saleId(id)}-${index + 1}`, amount: plain(back), currency: income.currency.toUpperCase() }
  if (known && cents(known.amount) === back) continue
  const told = known ? { order, refused: 'REFUND_CONFLICT' as const } : await settled(state, order, { commandId: `${id}-refund-${index + 1}`, type: 'order.outsideRefund', payload: { orderId: order.id, saleId: saleId(id), refund } }, env)
  if (told.refused) return told.refused
  order = told.order
 }
}

/** Pieces of this sale that came back in Pier. Goods say nothing about money, and an older Pier does not show them. */
export const piecesBack = (state: any, order: SaleOrder) => (state?.returns ?? []).filter((back: { orderId: string }) => back.orderId === order.id)
 .reduce((sum: number, back: { quantity: string }) => sum + Number(decimal(back.quantity)) / Number(SCALE), 0)

/** The currency of the books as Pier last read it, or null when Pier does not say. Pier reads it again before it sends anything, and that check decides. */
const booksCurrency = (state: any): string | null => state?.sales?.bookCurrency ?? null
/** Why Pier enters nothing of a sale in this currency: it posts US dollars into US dollar books and converts nothing. */
export function currencyWait(state: unknown, currency: string) {
 const held = booksCurrency(state)
 if (currency !== 'USD') return `it is in ${currency}, Pier posts only USD${held ? ` and the books are in ${held}` : ''}`
 if (held && held !== 'USD') return `it is in USD, the books are in ${held} and Pier converts nothing`
}

/** The route is known before sync. Only the merchant can verify what actually reached Pantry. */
export function booksAnswer(state: unknown, order: SaleOrder, income: PaidIncome | undefined, refused: Refusal | undefined, date: string) {
 const by = enteredBy(state, order)
 if (by === undefined) return
 const status = order.outsideSale?.entry?.status, next: string[] = [], back = piecesBack(state, order), held = booksCurrency(state)
 if (!income) next.push('Stall has no receipt amount. Never infer it from a list price, enter zero or Skip an unknown sale. If unbooked, confirm payment and use stall.sale.income with paidCents for each item, shippingCents and currency.')
 if (by === null) next.push('No confirmed Books route for this day. Stall leaves the sale out. Check the connection, export days and any earlier entries in Pier and Pantry, then read the original day again.')
 else if (by === 'stall-export') {
  next.push(`Use stall.sales.export for ${date}. Pier handles stock and cost. Never price this order in Pier or enter the same money by hand.`)
  const currency = income?.currency.toUpperCase()
  if (currency && held && held !== currency) next.push(`The books are in ${held}, so Pantry refuses this ${currency} sale and it is missing until the owner enters it once under the export number, at their own rate. Its refunds are refused too: enter each once. Never invent a rate.`)
  else if (currency) next.push(`Record the sale first with pantry.sales.record in matching ${currency} books, then reread each refund day. If the currencies differ, stop and ask the bookkeeper.`)
 } else {
  next.push('Pier handles this sale. Stall leaves it out of the export.')
  if (refused === 'SALE_PERMISSION') next.push('Leave it waiting. Do not price, enter, correct or skip it while approval is pending.')
  else if (income) {
   const currency = income.currency.toUpperCase(), paid = income.items.reduce((n, item) => n + item.cents, income.shippingCents), waits = currencyWait(state, currency)
   const given = income.refunds.reduce((n, refund) => n + refund.cents, 0)
   if (status === 'person' || refused) next.push('Pier may have a previous price, posting or manual decision. Have the owner reconcile it in Pantry, including later refunds. Do not price it again.')
   else if (!paid) next.push('The buyer paid nothing. No income is due.')
   else if (waits && (status === 'sent' || status === 'posted')) next.push(`Pier has sent this sale, or a part of it, but now ${waits}. Later parcels and refunds wait. If the books were changed by mistake, connect the USD books again: Pier then enters what waits, once. Otherwise have the owner settle each line in Pantry.`)
   else if (waits) next.push(`This sale waits in Pier and nothing of it is sent: ${waits}. If it is not in Pantry and no export will bring it, the owner enters the whole sale once, with postage, under the export number, ${held === currency ? `in ${currency}` : 'at their own rate'}, credits what was paid back, and then chooses Skip in Pier for each of its lines. Never invent a rate.${currency === 'USD' ? ' If the wrong books are connected, connect the USD books instead: Pier then enters the sale itself.' : ''}`)
   else next.push(`Sync Books after dispatch. Pier includes postage on the first parcel and credits reported refunds.${held ? '' : ' Pier does not say which currency the books are in, so it is unknown whether it will enter this USD sale. After the sync read its line in Pier under Books, Review queue.'}`)
   // At the owner's own rate the total in the books is another one, so there is no difference to correct.
   if (!waits || held === currency) next.push(`After the last parcel and sync, compare all invoices less credits with ${sum(paid, currency)} including postage less ${sum(given, currency)} refunded. Correct only the remaining difference.`)
   next.push('Never void an invoice named by a credit.')
  }
 }
 if (refused === 'SALE_PERMISSION') next.push('Pier has not accepted these amounts or refunds. For permission the owner opens Channels in Pier, chooses the Stall connection and selects “Let Stall say what was paid”. Then repeat this call with amount access and sync Books before comparing totals.')
 if (back && !income?.refunds.length) next.push('Goods came back in Pier. Report refundedCents only for money actually given back.')
 return { books: { enteredBy: by, ...(status ? { status } : {}), currency: held }, next }
}
