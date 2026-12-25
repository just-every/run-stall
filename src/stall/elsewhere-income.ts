import type { Bindings } from '../auth.server'
import { commit } from './access'
import { withConnections } from './connections'
import { booksAnswer, currencyWait, enteredBy, keepsSales, piecesBack, saleId, type OutsideSale, type Refusal } from './elsewhere-pier'
import { sum as exact } from './agent-summary'
import { currencyCode, plainMoney } from './market'
import { fail, integer, Problem, type Actor } from './model'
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
export type SoldOrder = { id: string; createdAt?: string; currency?: string; cancelledAt?: string; outsideSale?: OutsideSale; lines: SoldLine[] }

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
 // Pier rounds the price of one piece, so what was paid for all of them is not that price times the pieces.
 if (order.outsideSale?.amounts) return Number(decimal(order.outsideSale.amounts.goods) * 100n / SCALE)
 if (order.lines.some(line => line.price === undefined)) return
 if (order.lines.some(line => line.price === null)) return null
 return Number(order.lines.reduce((total, line) => total + decimal(line.quantity) * decimal(line.price!), 0n) * 100n / (SCALE * SCALE))
}

const canceled = 'Pier shows a cancellation. If the buyer got money back, say how much with stall.sale.income and refundedCents.'
const canceledIn = (order: SoldOrder) => order.lines.some(line => decimal(line.cancelled) > 0n)

type AnswerAbout = { state: unknown; id: string; refused?: Refusal; po: string; parcels: number; before: boolean; late: boolean; amounts: boolean }
/** What the agent reads about the money of one sale, and what it does next. A key without the grant for amounts reads none. */
export async function incomeAnswer(db: D1Database, income: Income | undefined, order: SoldOrder, { state, id, refused, po, parcels, before, late, amounts }: AnswerAbout) {
 const date = localParts(Date.parse(income?.at ?? order.createdAt ?? new Date().toISOString()), await businessTimeZone(db)).date
 const pier = pierGoodsCents(order), pierCurrency = order.currency ?? 'USD', currency = income?.currency.toUpperCase() ?? currencyCode, other = pierCurrency !== currency
 // Neither a price in Pier nor an amount saved here proves that Pantry has the sale.
 const missing = 'Nobody has said what the buyer paid. Check leftOut in stall.sales.export.'
 if (!amounts) return { recorded: !!income, currency, date, parcels, next: [
  income ? 'Stall has the amounts.' : missing,
  `This key neither states nor reads amounts. That needs ${incomeScope}.`,
  'Ask the owner to search Pantry by the first eighteen characters of the Pier order ID and check invoices, hand entries and credits before pricing, entry or Skip. All parcels are one sale.',
  income ? 'Report any money back to the owner.' : 'Have the owner verify any unbooked payment before an authorized agent uses stall.sale.income. Never guess from a list price.',
 ].join(' ') }
 const inPier = pier === undefined ? {} : { pierGoodsCents: pier, pierCurrency }
 const check = [
  `First search Pantry for “${order.id.slice(0, 18)}” (first 18 characters of the Pier order ID), “Your order ${po}” and the export number “${saleId(id).slice(0, 18)}”.`,
  'Verify invoices, hand entries and existing credits before entry, pricing or Skip.',
  parcels > 1 ? `These ${parcels} parcels are one order.` : 'Split parcels count as one order.',
 ].join(' ')
 const kept = booksAnswer(state, order, income, refused, date)
 if (kept) return { recorded: !!income, currency, date, parcels, ...inPier, books: kept.books,
  ...(income ? { goodsCents: goodsCents(income), shippingCents: income.shippingCents, refundedCents: backCents(income) } : {}),
  next: [check, ...kept.next, income && canceledIn(order) && !income.refunds.length ? canceled : ''].filter(Boolean).join(' ') }
 if (!income) return { recorded: false, currency, date, parcels, ...inPier, next: [missing, check,
  typeof pier === 'number' ? `Pier shows ${exact(pier, pierCurrency)}. A list price does not prove payment.` : '',
  'Do not price, enter or skip an unknown sale.',
  before ? 'If already booked, leave it with the owner.' : '',
  'If unbooked, confirm payment with the owner and state it with stall.sale.income using paidCents for each item, shippingCents and currency.',
  'Recheck the original day. Never record the export over a Pier or hand entry.',
 ].filter(Boolean).join(' ') }
 const goods = goodsCents(income), back = backCents(income)
 const next = [`stall.sales.export lists this sale on ${date}.`]
 if (other && typeof pier === 'number') next.push(`Careful, this sale is in ${currency}. Pier shows ${exact(pier, pierCurrency)}. Pier v0.1.11 can post its USD list price without a warning.`)
 else if (pier === null) next.push('Pier has no price for this order.')
 else if (pier === undefined) next.push('Verify the price and currency in Pier.')
 else if (pier !== goods) next.push(`Pier shows ${exact(pier, pierCurrency)} for goods sold for ${exact(goods, currency)}.`)
 if (other) next.push(`Do not type the ${currency} amount in Pier as ${pierCurrency}. Never invent an exchange rate.`)
 else if (currency !== currencyCode) next.push(`Confirm that Pantry recorded the sale in ${currency} before comparing totals.`)
 next.push(check,
  'Check whole days for hand entries and prior Pier invoices before switching.',
  `If using Stall export, ${late ? 'reread the original day and ' : ''}record it first with pantry.sales.record in matching ${currency} books and again after refunds. Never enter it by hand or price it in Pier.`,
  'If Pier enters sales, do not record the export. Check for missing postage, refunds without goods and credits without refunds.')
 if (pier === null || pier === undefined) next.push(
  'On the Pier route, price only an unbooked order in its confirmed currency if supported. Use Skip only if offered (Pier v0.1.12 candidate) and the entire sale is verified in Pantry. If unsure, leave it waiting.')
 next.push('After the last parcel and sync, compare invoices less credits with goods plus postage less refunds. Have the owner correct only the difference. Never void an invoice named by a credit.')
 if (back) next.push('Recheck each refund day and any later returns.')
 if (canceledIn(order) && !back) next.push(canceled)
 return { recorded: true, currency, goodsCents: goods, shippingCents: income.shippingCents, refundedCents: back, date, parcels, ...inPier, next: next.join(' ') }
}

type BookRecord = { id: string; number: string; date: string; at: string; currency: string; reference: string; lines: { kind: 'goods' | 'shipping' | 'other'; description: string; quantity: number; gross: number }[]; total: number }
export type ElsewhereEntry = { key: string; at: string } & ({ sale: BookRecord } | { refund: BookRecord & { saleId: string; saleNumber: string } } | { leftOut: { kind: 'sale' | 'refund'; id: string; reason: string } })

/**
 * Sales made in other places, for the bookkeeping export. One without an amount is named with what is missing, never guessed.
 * Pier says which orders a person canceled there. It cannot say what the buyer got back.
 * A Pier that keeps these sales also says who enters each one. The export lists only what it is to enter, so none counts twice.
 */
export async function elsewhereEntries(env: Bindings, dayOf: (at: string) => string): Promise<ElsewhereEntry[]> {
 const [works, { results }] = await Promise.all([elsewhereWork(env.DB),
  env.DB.prepare('SELECT key,value_json FROM st_operations WHERE substr(key,1,?)=?').bind(prefix.length, prefix).all<{ key: string; value_json: string }>()])
 const incomes = new Map(results.map(({ key, value_json }) => [key.slice(prefix.length), JSON.parse(value_json) as Income]))
 if (!works.length && !incomes.size) return []
 const state = await readPier(env), orders: SoldOrder[] | undefined = state?.orders, byId = new Map(works.map(work => [work.id, work]))
 return [...new Set([...byId.keys(), ...incomes.keys()])].flatMap((command): ElsewhereEntry[] => {
  const work = byId.get(command), income = incomes.get(command), order = orders?.find(order => order.id === work?.providerId), by = order && enteredBy(state, order)
  const id = saleId(command), name = income ? label(income) : work!.orderId
  const at = income?.at ?? order?.createdAt ?? work?.observedAt ?? work?.attemptedAt ?? income!.toldAt, date = dayOf(at)
  const leftOut = (kind: 'sale' | 'refund', reason: string, on = at, part = ''): ElsewhereEntry => ({ key: `${dayOf(on)}_${id}${part}`, at: on, leftOut: { kind, id, reason: `${name}: ${reason}` } })
  if (!income?.at && !work?.providerId) return [leftOut('sale', 'Pier has not confirmed this sale. If it was made, repeat the same stall.sale.elsewhere call, then read this period again.')]
  if (!income) return [leftOut('sale', order?.cancelledAt && !order.lines.some(line => decimal(line.cancelled) < decimal(line.quantity))
   ? 'Canceled in Pier. Confirm payment and refund with the owner. Search Pantry by the first 18 characters of the Pier order ID and check all invoices and credits before entry or Skip.'
   : 'Nobody has said what the buyer paid. Check Pantry for the first 18 characters of the Pier order ID, hand entries and credits across all parcels before entry or Skip. If unbooked, confirm payment with the owner, state it with stall.sale.income and read this day again.')]
  if (!state) return [leftOut('sale', 'Pier could not be read, so this answer does not know whether Pier enters this sale in the books. Do not record it yet. Read this period again later.')]
  const settled = order?.outsideSale?.entry?.status, waits = currencyWait(state, income.currency.toUpperCase())
  if (keepsSales(state) && by !== 'stall-export') return [leftOut('sale', by === undefined ? 'Pier no longer shows this order, so this answer does not know who enters it in the books. Have the owner look for it in Pier before it is recorded.'
   : by === null ? 'No confirmed Books route for this day. Check the connection, export dates and any previous entries in Pantry before recording anything. Read this period again.'
   : settled === 'person' ? 'A person has priced or settled this sale in Pier. Do not record it from here.'
   : waits && settled !== 'sent' && settled !== 'posted' ? `Pier has this shop’s sales to enter, but this one waits there: ${waits}. Check Pantry for the export number, hand entries and all parcel invoices and credits before entry or Skip. Do not record this sale from here.`
   : `Pier enters this sale in the books. Do not record it as well.${order!.outsideSale?.amounts ? '' : ' Check Pantry first for all invoices, hand entries and credits. Read income.next with stall.sale.elsewhere before adding amounts or choosing Skip.'}`)]
  const total = totalCents(income), currency = income.currency.toUpperCase(), number = id.slice(0, 18)
  if (!total) return [leftOut('sale', 'The buyer paid nothing.')]
  const lines: BookRecord['lines'] = [...income.items.map(({ name, quantity, cents }) => ({ kind: 'goods' as const, description: `${name}, sold at ${income.place}`, quantity, gross: cents })),
   ...(income.shippingCents ? [{ kind: 'shipping' as const, description: `Postage, ${income.place}`, quantity: 1, gross: income.shippingCents }] : [])]
  const common = { currency, reference: income.reference }, back = income.refunds.map((refund, index): ElsewhereEntry => {
   const refundId = `R-${id}-${index + 1}`, day = dayOf(refund.at)
   return { key: `${day}_${refundId}`, at: refund.at, refund: { ...common, id: refundId, number: `R-${number}-${index + 1}`, saleId: id, saleNumber: number, date: day, at: refund.at, total: refund.cents,
    lines: refund.cents === total ? lines : [{ kind: 'other', description: `Money back, ${income.place}`, quantity: 1, gross: refund.cents }] } }
  })
  const open = back.length ? [] : order && canceledIn(order) ? [leftOut('refund', 'Pier shows a cancellation, and nobody has said what the buyer got back. If money went back, state it with stall.sale.income and refundedCents, then read this period again.', order.cancelledAt ?? at, '-canceled')]
   : order && piecesBack(state, order) ? [leftOut('refund', 'Goods of this sale came back in Pier. If the buyer got money back, say how much with refundedCents, then read this period again. If not, there is nothing to book.', at, '-returned')] : []
  return [{ key: `${date}_${id}`, at, sale: { ...common, id, number, date, at, lines, total } }, ...back, ...open]
 })
}

/** The shop's own orders in the export stand without Pier. */
async function readPier(env: Bindings): Promise<{ orders: SoldOrder[] } | undefined> {
 try {
  const state = await pierState(env.RER_DEMO === '1' ? env : await withConnections(env))
  return Array.isArray(state.orders) ? state : undefined
 } catch (error) {
  if (error instanceof Problem) return
  throw error
 }
}
