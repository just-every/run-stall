import type { Bindings } from '../auth.server'
import { digest } from './access'
import { checkBack, completeIncome, incomeAnswer, pricedLines, sameAmounts, savedIncome, saveIncome, toldAmounts, type SoldLine, type ToldAmounts } from './elsewhere-income'
import { checkOriginalSale, enterSale, keepsSales, saleCommandFailure, saleOrder, tellAmounts, tellRefunds, type OutsideSale } from './elsewhere-pier'
import { elsewherePrefix, fail, integer, Problem, text, type Actor } from './model'
import { decimal, freeStock, pierCommand, pierOrigin, pierState, SCALE, stockLookup } from './pier'
import { elsewhereWork, intentHash, pierWrite } from './pier-work'
import { applyHolds, readHolds } from './stock-holds'

type Told = { place: string; reference: string; shippingCents?: number; refundedCents?: number; currency?: string }
export type ElsewhereSale = Told & { items: { sku: string; quantity: number; paidCents?: number }[]; sent: boolean }
export type ElsewhereAmounts = Told & { items?: { sku: string; paidCents: number }[] }
type PierLine = SoldLine & { id: string; reserved: string; dispatched: string }
type PierOrder = { id: string; createdAt: string; channel: string; customerPO?: string; currency?: string; cancelledAt?: string; outsideSale?: OutsideSale; lines: PierLine[] }

const words = (value: unknown, name: string, max: number) => text(value, name, max).replace(/\s+/g, ' ')
const left = (line: PierLine) => decimal(line.quantity) - decimal(line.dispatched) - decimal(line.cancelled)

/** Pier's order for this sale that did not come from here: a person or an agent entered it there, under the same place and number.
 * The number alone says too little. Another customer's order can carry it, and then this sale would stay on the shelf. */
const enteredInPier = (orders: PierOrder[] | undefined, label: string, itemIds: string[]) => orders?.find(order => typeof order.customerPO === 'string'
 && order.customerPO.trim().replace(/\s+/g, ' ').toLowerCase() === label.toLowerCase() && order.lines.some(line => itemIds.includes(line.itemId) && decimal(line.cancelled) < decimal(line.quantity)))

/** Sales recorded for other places: where, which parcels nobody has marked as sent, and what sold there since a day. */
export async function otherPlaces(db: D1Database, orders: PierOrder[], since: string) {
 const label = new Map((await elsewhereWork(db)).map(work => [work.providerId, work.orderId])), sales = orders.filter(order => label.has(order.id))
 return { places: [...new Set(sales.map(order => order.channel))].sort(), notSent: sales.filter(order => order.lines.some(line => left(line) > 0n)).map(order => label.get(order.id)!),
  soldItems: new Set(sales.filter(order => order.createdAt >= since).flatMap(order => order.lines.map(line => line.itemId))) }
}

/** The place and its order number are the sale. The first call decides how both are written. */
async function theSale(db: D1Database, input: Told) {
 const reference = words(input.reference, 'Order number', 80).replace(/^#\s*/, ''), given = `${words(input.place, 'Place', 40)} ${reference}`
 const id = `${elsewherePrefix}${await digest(given.toLowerCase())}`, [work] = await elsewhereWork(db, id), label = work?.orderId ?? given
 return { id, work, label, reference, place: label.slice(0, -reference.length - 1) }
}
const itemNames = (state: any) => { const names = new Map((state.items as { sku: string; name: string }[]).map(item => [item.sku, item.name])); return (sku: string) => names.get(sku) ?? sku }
const parcels = (state: any, order: PierOrder) => (state.shipments ?? []).filter((shipment: { orderId: string }) => shipment.orderId === order.id).length

/** Amounts already recorded for this sale. Fails before anything is written when the new ones do not go with them. */
async function amountsBefore(db: D1Database, { id, label, place, reference }: Awaited<ReturnType<typeof theSale>>, told: ToldAmounts | undefined, refundedCents: number | undefined) {
 const before = await savedIncome(db, id)
 if (before && told) sameAmounts(before, told)
 if (refundedCents !== undefined) {
  const known = before ?? told ?? fail('ELSEWHERE_AMOUNT', `Nobody has said what the buyer paid for ${label}. Give paidCents for every item with refundedCents. Nothing was recorded.`, 400)
  checkBack({ currency: known.currency, refunds: [], ...before, place, reference }, known.items.reduce((sum, item) => sum + item.cents, known.shippingCents ?? 0), refundedCents)
 }
 return before
}

/** What the buyer paid or got back for a sale that is recorded already. It moves no goods. A Pier that keeps these sales gets the amounts too. */
export async function stateIncome(env: Bindings, actor: Actor, input: ElsewhereAmounts) {
 const sale = await theSale(env.DB, input), { id, work, label, place, reference } = sale
 if (!work?.providerId) return fail('ELSEWHERE_UNKNOWN', work ? `Pier has not confirmed ${label}. This call recorded no income. ${checkOriginalSale} Check stall.sales.export and leftOut for the sale and refund days.`
  : `No sale ${label} was recorded with stall.sale.elsewhere. Check the place and its order number, or record the sale there first. Nothing was recorded.`, 404)
 const state = await pierState(env), order: PierOrder = state.orders?.find((entry: PierOrder) => entry.id === work.providerId) ?? fail('ELSEWHERE_UNKNOWN', `Pier no longer shows the order for ${label}. Nothing was recorded.`, 404)
 const pieces = new Map<string, bigint>()
 for (const line of order.lines) pieces.set(line.itemId, (pieces.get(line.itemId) ?? 0n) + decimal(line.quantity))
 const items = (input.items ?? []).map(({ sku, paidCents }) => {
  const itemId = state.items.find((item: { sku: string }) => item.sku === sku)?.id, quantity = pieces.get(itemId)
  if (!pieces.delete(itemId)) fail('ELSEWHERE_DIFFERENT', `${label} has no ${sku}, or you gave it twice. Give each SKU of that sale once. Nothing was recorded.`)
  return { sku, paidCents, quantity: Number(quantity! / SCALE) }
 })
 if (items.length && pieces.size) fail('ELSEWHERE_AMOUNT', `${label} has more items than you gave. Give paidCents for every item of this sale. Nothing was recorded.`, 400)
 const told = toldAmounts(items, input, itemNames(state)), before = await amountsBefore(env.DB, sale, told, input.refundedCents)
 const inPier = await tellAmounts(env, state, id, order, before ?? await saveIncome(env.DB, actor, id, { place, reference }, told!))
 const income = await completeIncome(env.DB, actor, id, order.createdAt, input.refundedCents), refused = await tellRefunds(env, state, id, inPier, income)
 const now = keepsSales(state) ? await pierState(env) : state, latest: PierOrder = now.orders?.find((entry: PierOrder) => entry.id === order.id) ?? order
 return { place, reference, income: await incomeAnswer(env.DB, income, latest, { state: now, id, refused, po: label, parcels: parcels(now, latest), before: true, late: !before, amounts: true }) }
}

/**
 * Take goods sold in another place off the one shelf in Pier. The place and its order number identify the sale,
 * so telling it twice changes nothing. The shop's own orders and sales figures never see it. What the buyer paid goes to the
 * bookkeeping export (elsewhere-income.ts) and to Pier with the order. Without it the goods come off the shelf all the same.
 * A Pier that holds the goods of a buyer who is paying here keeps them for that buyer. With an older one this sale comes first,
 * because it has sold already. A paid order here that Pier has not reserved yet keeps its goods.
 * `amounts` says that the caller may state and read amounts of money.
 */
export async function sellElsewhere(env: Bindings, actor: Actor, input: ElsewhereSale, amounts: boolean) {
 const sale = await theSale(env.DB, input), { id, work, label, place, reference } = sale
 const wanted = new Map<string, number>()
 for (const { sku, quantity } of input.items) wanted.set(sku, (wanted.get(sku) ?? 0) + integer(quantity, 'Quantity', 1, 1000))
 const holds = await readHolds(env.DB), state = await pierState(env), find = stockLookup(env, state), { units } = applyHolds(holds, state)
 const paidHere = (itemId: string) => { const held = units.get(itemId); return held ? held.all - held.unpaid : 0 }
 const lines = [...wanted].sort(([a], [b]) => a < b ? -1 : 1).map(([sku, quantity]) => {
  const item = find(sku) ?? fail('ELSEWHERE_ITEM', `Pier has no item ${sku}, so there is no stock to lower. Find the SKU of the piece with stall.work.list or in Pier.`)
  return { sku, quantity, ...item }
 })
 const told = toldAmounts(input.items, input, itemNames(state)), before = await amountsBefore(env.DB, sale, told, input.refundedCents)
 let income = before
 const save = async () => { if (told) income ??= await saveIncome(env.DB, actor, id, { place, reference }, told) }
 const send = async (command: Parameters<typeof pierWrite>[2], as?: () => Promise<PierOrder>) => {
  // The state read before an attempt can fail with the same code as a lost command reply.
  let attempted = false
  try {
   return await pierWrite(env, { orderId: label, pierOrigin: pierOrigin(env), pierCustomerId: env.PIER_CUSTOMER_ID!, providerCorrelation: label }, command, async original => {
    attempted = true
    return as ? as() : (await pierCommand(env, original)).result
   }, () => pierState(env))
  } catch (error) {
   if (attempted) saleCommandFailure(error)
   throw error
  }
 }
 const different = () => fail('ELSEWHERE_DIFFERENT', `${label} is already recorded with other pieces or quantities. Nothing was changed. Compare the order at ${place} with this order in Pier.`)
 let order: PierOrder | undefined = work?.providerId ? state.orders?.find((entry: PierOrder) => entry.id === work.providerId) : undefined
 const samePieces = (order: PierOrder) => {
  const recorded = new Map<string, bigint>()
  for (const line of order.lines) recorded.set(line.itemId, (recorded.get(line.itemId) ?? 0n) + decimal(line.quantity))
  if (recorded.size !== lines.length || lines.some(line => recorded.get(line.itemId) !== BigInt(line.quantity) * SCALE)) different()
 }
 if (order) samePieces(order)
 else {
  // Pier can have this sale under its id although its answer never came, or this shop was restored from before it.
  const held: PierOrder | undefined = saleOrder(state, id)
  if (held) samePieces(held)
  // A lost answer is asked for again under the same command. Pier may have set the goods aside already.
  if (!work && !held) {
   const entered = enteredInPier(state.orders, label, lines.map(line => line.itemId))
   if (entered) fail('ELSEWHERE_IN_PIER', `Pier already has an order for ${label}, entered there and not with this call. Its goods are off the shelf, so nothing was taken off again. Mark that order as sent in Pier.`)
   for (const line of lines) {
    const paid = BigInt(paidHere(line.itemId)) * SCALE, counted = decimal(line.available), free = counted > paid ? counted - paid : 0n
    // Pier keeps these for a buyer who is paying here right now, so it cannot give them to this sale.
    const own = units.get(line.itemId), paying = own?.atPayment && own.atPayment.quantity - own.unpaid
    if (paying && free < BigInt(line.quantity) * SCALE && free + BigInt(paying) * SCALE >= BigInt(line.quantity) * SCALE)
     fail('ELSEWHERE_AT_PAYMENT', `A buyer in this shop is paying for ${line.sku} right now, and Pier keeps it for them until ${own.atPayment!.until} at the latest. Nothing was recorded. Tell this sale again after that. If that buyer pays, one of the two buyers cannot have it.`)
    if (free < BigInt(line.quantity) * SCALE) fail('ELSEWHERE_SOLD_OUT', `Only ${Number(free) / Number(SCALE)} of ${line.sku} is free on the shelf and ${line.quantity} sold at ${place}. Nothing was recorded. A paid order in this shop may have the goods, so one of the two buyers cannot have them.`)
   }
  }
  if (before && (before.items.length !== lines.length || lines.some(line => before.items.find(item => item.sku === line.sku)?.quantity !== line.quantity))) different()
  await save()
  const priced = pricedLines(lines, income), [begun] = await elsewhereWork(env.DB, id)
  const create = (priced?: { itemId: string; quantity: string; price: string }[]) => ({ commandId: id, type: 'order.create' as const, payload: { customerId: env.PIER_CUSTOMER_ID!, channel: place, customerPO: label,
   ...(priced ? { currency: 'USD' } : {}), lines: priced ?? lines.map(line => ({ itemId: line.itemId, quantity: String(line.quantity) })) } })
  // The first call may have gone out without the amount. Then Pier has to be asked again without it.
  const plain = create(), withoutAmount = !priced || begun?.intentHash === await intentHash(plain)
  // A Pier that keeps sales takes the amount beside the order. The record of the call stays the one that an older Pier would get.
  order = await send(withoutAmount ? plain : create(priced), held ? async () => held : keepsSales(state) ? () => enterSale(env, state, plain, lines, amounts ? income : undefined) : undefined)
   .catch(error => error instanceof Problem && error.code === 'IDEMPOTENCY' ? different() : Promise.reject(error)) as PierOrder
  samePieces(order)
 }
 await save()
 const inPier = await tellAmounts(env, state, id, order, amounts ? income : undefined)
 const parcel = order.lines.filter(line => decimal(line.reserved) > 0n).map(line => ({ orderLineId: line.id, quantity: line.reserved }))
 // Every parcel has a command of its own. Under the first one again Pier would answer with that parcel, and the rest would never leave.
 const earlier = parcels(state, order)
 if (input.sent && parcel.length) await send({ commandId: `${id}-sent${earlier ? `-${earlier + 1}` : ''}`, type: 'dispatch.create', payload: { orderId: order.id, shipmentReference: label, lines: parcel } })
 if (income) income = await completeIncome(env.DB, actor, id, order.createdAt ?? new Date().toISOString(), input.refundedCents)
 const refused = await tellRefunds(env, state, id, inPier, amounts ? income : undefined)
 const heldNow = await readHolds(env.DB), now = await pierState(env), after = freeStock(env, now, heldNow), latest: PierOrder = now.orders?.find((entry: PierOrder) => entry.id === order.id) ?? order, current = latest.lines
 const status = current.some(line => left(line) > decimal(line.reserved)) ? 'short' : current.some(line => left(line) > 0n) ? 'set_aside' : current.some(line => decimal(line.dispatched) > 0n) ? 'sent' : 'cancelled'
 return { place, reference, alreadyRecorded: !!work, status, items: lines.map(({ sku, quantity }) => ({ sku, quantity, left: Number(after(sku)!.available) })),
  income: await incomeAnswer(env.DB, income, latest, { state: now, id, refused, po: label, parcels: parcels(now, latest), before: !!work, late: !!work && !before, amounts }) }
}
