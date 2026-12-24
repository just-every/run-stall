import type { Bindings } from '../auth.server'
import { commit } from './access'
import { withConnections } from './connections'
import { sum as exact } from './agent-summary'
import { currencyCode, plainMoney } from './market'
import { elsewherePrefix, fail, integer, Problem, type Actor } from './model'
import { decimal, pierState, SCALE } from './pier'
import { elsewhereWork } from './pier-work'
import { businessTimeZone } from './preferences'
import { localParts } from './workflows/time'

/** The grant that states and reads what a buyer paid in another place. Taking goods off the shelf does not include it. */
export const incomeScope = 'income:elsewhere'
/** Another place can pay the seller in another currency than this shop's. All of these have cents. */
export const placeCurrencies = ['USD', 'AUD', 'NZD', 'CAD', 'EUR', 'GBP']
/** What the buyer paid the seller in the other place: for all pieces of each item together, and for postage. */
export type ToldAmounts = { currency: string; items: { sku: string; name: string; quantity: number; cents: number }[]; shippingCents?: number }
/** Saved before Pier is asked. `at` is when Pier took the order, and with it the day of the sale in the books. */
type Income = { place: string; reference: string; currency: string; items: ToldAmounts['items']; shippingCents: number; toldAt: string; at?: string; refunds: { cents: number; at: string }[] }
export type SoldLine = { itemId: string; quantity: string; cancelled: string; price?: string | null }
export type SoldOrder = { id: string; createdAt?: string; currency?: string; cancelledAt?: string; lines: SoldLine[] }

const prefix = 'elsewhere-income:', maxCents = 100_000_000
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0)
const goodsCents = (income: Pick<Income, 'items'>) => sum(income.items.map(item => item.cents))
const totalCents = (income: Income) => goodsCents(income) + income.shippingCents
const backCents = (income: Income) => sum(income.refunds.map(refund => refund.cents))
const label = ({ place, reference }: Pick<Income, 'place' | 'reference'>) => `${place} ${reference}`

const raw = (db: D1Database, id: string) => db.prepare('SELECT value_json FROM st_operations WHERE key=?').bind(prefix + id).first<{ value_json: string }>()
export async function savedIncome(db: D1Database, id: string): Promise<Income | undefined> {
 const row = await raw(db, id)
 return row ? JSON.parse(row.value_json) : undefined
}

/** The amounts of one call, or undefined when it names none. Half of them would count half the income. */
export function toldAmounts(items: { sku: string; quantity: number; paidCents?: number }[], { shippingCents, currency }: { shippingCents?: number; currency?: string }, nameOf: (sku: string) => string): ToldAmounts | undefined {
 const given = items.filter(item => item.paidCents !== undefined).length
 if (!given && shippingCents === undefined && currency === undefined) return
 if (!given || given !== items.length) fail('ELSEWHERE_AMOUNT', 'Give paidCents for every item of this sale, or for none if you do not know them yet. Nothing was recorded.', 400)
 const told = new Map<string, ToldAmounts['items'][number]>()
 for (const { sku, quantity, paidCents } of items) {
  const before = told.get(sku), cents = integer(paidCents, 'paidCents', 0, maxCents)
  told.set(sku, { sku, name: nameOf(sku), quantity: quantity + (before?.quantity ?? 0), cents: cents + (before?.cents ?? 0) })
 }
 return { currency: (currency ?? currencyCode).toLowerCase(), items: [...told.values()].sort((a, b) => a.sku < b.sku ? -1 : 1), ...(shippingCents === undefined ? {} : { shippingCents: integer(shippingCents, 'shippingCents', 0, maxCents) }) }
}

/** The books may have the first amounts already, so other ones never replace them. */
export function sameAmounts(income: Income, told: ToldAmounts) {
 const same = told.currency === income.currency && told.items.length === income.items.length && told.items.every(({ sku, cents }) => income.items.some(item => item.sku === sku && item.cents === cents))
 if (!same || told.shippingCents !== undefined && told.shippingCents !== income.shippingCents)
  fail('ELSEWHERE_AMOUNT', `${label(income)} is already recorded with ${amounts(income)}. Nothing was changed, because the books may have that amount. If it is wrong, have the owner correct that sale in the books.`)
}
const amounts = (income: Income) => `${plainMoney(goodsCents(income), income.currency)} for the goods and ${income.shippingCents ? plainMoney(income.shippingCents, income.currency) : 'nothing'} for postage`

/** Money given back so far, all of it together. The same number twice is one refund. */
export function checkBack(income: Pick<Income, 'place' | 'reference' | 'currency' | 'refunds'>, total: number, refundedCents: number) {
 const back = sum(income.refunds.map(refund => refund.cents)), cents = integer(refundedCents, 'refundedCents', 0, maxCents)
 if (cents > total) fail('ELSEWHERE_REFUND', `The buyer paid ${plainMoney(total, income.currency)} for ${label(income)}, so more than that cannot have gone back. Nothing was recorded.`, 400)
 if (cents < back) fail('ELSEWHERE_REFUND', `${plainMoney(back, income.currency)} is already recorded as given back for ${label(income)}. refundedCents is all of it together, so it never goes down. Nothing was changed.`)
 return cents - back
}

/** The first call with amounts wins. Two calls at once with different ones: the later is refused. */
export async function saveIncome(db: D1Database, actor: Actor, id: string, sale: { place: string; reference: string }, told: ToldAmounts) {
 const income: Income = { ...sale, currency: told.currency, items: told.items, shippingCents: told.shippingCents ?? 0, toldAt: new Date().toISOString(), refunds: [] }
 await commit(db, actor, [db.prepare('INSERT OR IGNORE INTO st_operations(key,value_json) VALUES(?,?)').bind(prefix + id, JSON.stringify(income))])
 const saved = (await savedIncome(db, id))!
 sameAmounts(saved, told)
 return saved
}

/** Adds the day Pier took the order and what else went back to the buyer. The same call twice at once adds it once. */
export async function completeIncome(db: D1Database, actor: Actor, id: string, at: string, refundedCents?: number): Promise<Income> {
 for (let tries = 0; tries < 5; tries++) {
  const { value_json: before } = (await raw(db, id))!, income: Income = JSON.parse(before)
  const more = refundedCents === undefined ? 0 : checkBack(income, totalCents(income), refundedCents)
  if (income.at && !more) return income
  const next: Income = { ...income, at: income.at ?? at, refunds: more ? [...income.refunds, { cents: more, at: new Date().toISOString() }] : income.refunds }
  await commit(db, actor, [db.prepare('UPDATE st_operations SET value_json=? WHERE key=? AND value_json=?').bind(JSON.stringify(next), prefix + id, before)])
 }
 return fail('CHANGED', 'This sale is being changed by another call. Make this call again.')
}

/** Pier multiplies a price by its quantity, so a line that does not divide becomes two. It takes amounts in US dollars only, and nothing here converts one. */
export function pricedLines(lines: { itemId: string; sku: string; quantity: number }[], income: Income | undefined) {
 if (!income || income.currency !== 'usd') return
 return lines.flatMap(({ itemId, sku, quantity }) => {
  const { cents } = income.items.find(item => item.sku === sku)!, unit = Math.floor(cents / quantity), extra = cents % quantity
  return [[quantity - extra, unit], [extra, unit + 1]].filter(([pieces]) => pieces > 0).map(([pieces, price]) => ({ itemId, quantity: String(pieces), price: (price / 100).toFixed(2) }))
 })
}

/** What Pier would enter for the goods, in the order's own currency: null when a line has no price, undefined when Pier does not show prices. */
function pierGoodsCents(order: SoldOrder): number | null | undefined {
 if (order.lines.some(line => line.price === undefined)) return
 if (order.lines.some(line => line.price === null)) return null
 return Number(order.lines.reduce((total, line) => total + decimal(line.quantity) * decimal(line.price!), 0n) * 100n / (SCALE * SCALE))
}

const canceledIn = (order: SoldOrder) => order.lines.some(line => decimal(line.cancelled) > 0n)

type AnswerAbout = { po: string; parcels: number; before: boolean; late: boolean; amounts: boolean }
/** What the agent reads about the money of one sale, and what it does next. A key without the grant for amounts reads none. */
export async function incomeAnswer(db: D1Database, income: Income | undefined, order: SoldOrder, { po, parcels, before, late, amounts }: AnswerAbout) {
 const date = localParts(Date.parse(income?.at ?? order.createdAt ?? new Date().toISOString()), await businessTimeZone(db)).date
 const pier = pierGoodsCents(order), pierCurrency = order.currency ?? 'USD', currency = income?.currency.toUpperCase() ?? currencyCode, other = pierCurrency !== currency
 const missing = 'Nobody has said what the buyer paid, so this income is missing from stall.sales.export.'
 if (!amounts) return { recorded: !!income, currency, date, parcels, next: [income ? 'What the buyer paid is recorded for the books.' : missing,
  !income && typeof pier === 'number' ? `Pier put its own list price in ${pierCurrency} on this order, and may enter that in the books.` : '',
  `This key neither states nor reads amounts: that needs ${incomeScope}. ${income ? 'If money went back to the buyer, tell the owner.' : 'Tell the owner, so that what the buyer paid is stated with stall.sale.income.'}`].filter(Boolean).join(' ') }
 const inPier = pier === undefined ? {} : { pierGoodsCents: pier, pierCurrency }
 // Pier makes one invoice for each parcel, so only all of them together can be compared with what the buyer paid.
 const invoices = `${parcels > 1 ? `its ${parcels} invoices` : 'its invoice'} in the books by the note “Your order ${po}”${parcels > 1 ? ', one for each parcel, add them up' : ''}`, wait = 'wait until every parcel has left'
 const wrong = other && typeof pier === 'number' ? `Careful: this sale is in ${currency}, and Pier did not get its amount. Pier holds ${exact(pier, pierCurrency)} from its own price list. If Pier enters this shop’s sales, it books ${(pier / 100).toFixed(2)} for these goods without a warning. Then ${wait}, have the owner find ${invoices} and correct the sale once to what the buyer paid. Use no exchange rate that the owner did not give.` : ''
 if (!income) return { recorded: false, currency, date, parcels, ...inPier, next: [missing,
  pier === null ? 'Pier has no price for it either.' : pier === undefined ? '' : other ? wrong : `Pier took ${exact(pier, pierCurrency)} from its price list, which may not be what the buyer paid.`,
  before ? 'If the owner has booked this income already, leave it. If not, ask what the buyer paid' : 'Ask the owner what the buyer paid',
  'and state it with stall.sale.income: paidCents for every item, and shippingCents for postage.'].filter(Boolean).join(' ') }
 const goods = goodsCents(income), back = backCents(income), next = [`stall.sales.export lists this income on ${date}.${late ? ' If you carried that day to the books before, read it again.' : ''}`,
  `If the owner has Pier enter this shop’s sales instead, do not record the export as well.${income.shippingCents ? ' Pier enters the goods without the postage.' : ''}`]
 if (back) next.push('What went back to the buyer is listed on the day you recorded it. If Pier enters this shop’s sales, it credits only goods that came back, at its own price: the owner enters the rest by hand.')
 if (wrong) next.push(wrong)
 else if (pier === null) next.push(other ? `Pier has no price for this order and did not get the amount, because it is in ${currency}. It enters no income. Do not type the ${currency} amount in Pier, which takes it as ${pierCurrency}: if Pier enters this shop’s sales, the owner enters this one in the books by hand.`
  : 'Pier has no price for this order: the owner opens it there and selects Price this order.')
 else if (pier !== undefined && pier !== goods) next.push(`Pier keeps ${exact(pier, pierCurrency)} for the goods and cannot change it. Only if Pier enters this shop’s sales: ${wait}, find ${invoices} and have ${exact(Math.abs(goods - pier), currency)} ${goods < pier ? 'credited' : 'billed on top'}, once.`)
 else if (pier === undefined && other) next.push(`Pier did not get the amount, because it is in ${currency}. If Pier enters this shop’s sales, have the owner find ${invoices} and compare with what the buyer paid.`)
 // Pier writes no currency in the books. Only a shop that sells in the same one can expect books in it.
 if (!other && pierCurrency !== currencyCode && typeof pier === 'number') next.push(`If Pier enters this shop’s sales, it books ${(pier / 100).toFixed(2)} without saying ${pierCurrency}: have the owner correct that once if the books are in another currency.`)
 if (canceledIn(order) && !back) next.push('Pier shows a cancellation. If the buyer got money back, say how much with stall.sale.income and refundedCents.')
 return { recorded: true, currency, goodsCents: goods, shippingCents: income.shippingCents, refundedCents: back, date, parcels, ...inPier, next: next.join(' ') }
}

type BookRecord = { id: string; number: string; date: string; at: string; currency: string; reference: string; lines: { kind: 'goods' | 'shipping' | 'other'; description: string; quantity: number; gross: number }[]; total: number }
export type ElsewhereEntry = { key: string; at: string } & ({ sale: BookRecord } | { refund: BookRecord & { saleId: string; saleNumber: string } } | { leftOut: { kind: 'sale' | 'refund'; id: string; reason: string } })

/** Eighteen characters name a sale in the books, as with this shop's own orders, so they come from the digest and not from its prefix. */
const saleId = (id: string) => `E-${id.slice(elsewherePrefix.length, elsewherePrefix.length + 32)}`

/**
 * Sales made in other places, for the bookkeeping export. One without an amount is named with what is missing, never guessed.
 * Pier says which orders a person canceled there. It cannot say what the buyer got back.
 */
export async function elsewhereEntries(env: Bindings, dayOf: (at: string) => string): Promise<ElsewhereEntry[]> {
 const [works, { results }] = await Promise.all([elsewhereWork(env.DB),
  env.DB.prepare('SELECT key,value_json FROM st_operations WHERE substr(key,1,?)=?').bind(prefix.length, prefix).all<{ key: string; value_json: string }>()])
 const incomes = new Map(results.map(({ key, value_json }) => [key.slice(prefix.length), JSON.parse(value_json) as Income]))
 if (!works.length && !incomes.size) return []
 const orders = await readOrders(env), byId = new Map(works.map(work => [work.id, work]))
 return [...new Set([...byId.keys(), ...incomes.keys()])].flatMap((command): ElsewhereEntry[] => {
  const work = byId.get(command), income = incomes.get(command), order = orders?.find(order => order.id === work?.providerId)
  const id = saleId(command), name = income ? label(income) : work!.orderId
  const at = income?.at ?? order?.createdAt ?? work?.observedAt ?? work?.attemptedAt ?? income!.toldAt, date = dayOf(at)
  const leftOut = (kind: 'sale' | 'refund', reason: string, on = at, part = ''): ElsewhereEntry => ({ key: `${dayOf(on)}_${id}${part}`, at: on, leftOut: { kind, id, reason: `${name}: ${reason}` } })
  if (!income?.at && !work?.providerId) return [leftOut('sale', 'Pier has not confirmed this sale. If it was made, repeat the same stall.sale.elsewhere call, then read this period again.')]
  if (!income) return [leftOut('sale', order?.cancelledAt && !order.lines.some(line => decimal(line.cancelled) < decimal(line.quantity))
   ? 'Canceled in Pier, and nobody has said what the buyer paid. If the money went back, there is nothing to book.'
   : 'Nobody has said what the buyer paid. Unless its income is in the books already, state it with stall.sale.income, then read this period again.')]
  const total = totalCents(income), currency = income.currency.toUpperCase(), number = id.slice(0, 18)
  if (!total) return [leftOut('sale', 'The buyer paid nothing.')]
  const lines: BookRecord['lines'] = [...income.items.map(({ name, quantity, cents }) => ({ kind: 'goods' as const, description: `${name}, sold at ${income.place}`, quantity, gross: cents })),
   ...(income.shippingCents ? [{ kind: 'shipping' as const, description: `Postage, ${income.place}`, quantity: 1, gross: income.shippingCents }] : [])]
  const common = { currency, reference: income.reference }, back = income.refunds.map((refund, index): ElsewhereEntry => {
   const refundId = `R-${id}-${index + 1}`, day = dayOf(refund.at)
   return { key: `${day}_${refundId}`, at: refund.at, refund: { ...common, id: refundId, number: `R-${number}-${index + 1}`, saleId: id, saleNumber: number, date: day, at: refund.at, total: refund.cents,
    lines: refund.cents === total ? lines : [{ kind: 'other', description: `Money back, ${income.place}`, quantity: 1, gross: refund.cents }] } }
  })
  const open = back.length ? [] : !orders ? [leftOut('refund', 'Pier could not be read, so this answer does not know whether the order was canceled there. Read this period again later.', at, '-pier')]
   : order && canceledIn(order) ? [leftOut('refund', 'Pier shows a cancellation, and nobody has said what the buyer got back. If money went back, state it with stall.sale.income and refundedCents, then read this period again.', order.cancelledAt ?? at, '-canceled')] : []
  return [{ key: `${date}_${id}`, at, sale: { ...common, id, number, date, at, lines, total } }, ...back, ...open]
 })
}

/** The rest of the export stands without Pier. */
async function readOrders(env: Bindings): Promise<SoldOrder[] | undefined> {
 try {
  const { orders } = await pierState(env.RER_DEMO === '1' ? env : await withConnections(env))
  return Array.isArray(orders) ? orders : undefined
 } catch (error) {
  if (error instanceof Problem) return
  throw error
 }
}
