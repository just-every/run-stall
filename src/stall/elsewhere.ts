import type { Bindings } from '../auth.server'
import { digest } from './access'
import { checkBack, completeIncome, incomeAnswer, pricedLines, sameAmounts, savedIncome, saveIncome, toldAmounts, type SoldLine } from './elsewhere-income'
import { elsewherePrefix, fail, integer, Problem, text, type Actor } from './model'
import { decimal, freeStock, pierCommand, pierOrigin, pierState, SCALE, stockLookup } from './pier'
import { elsewhereWork, intentHash, pierWrite } from './pier-work'
import { shopCurrency } from './market'
import { applyHolds, readHolds } from './stock-holds'

export type ElsewhereSale = { place: string; reference: string; items: { sku: string; quantity: number; paidCents?: number }[]; shippingCents?: number; refundedCents?: number; sent: boolean }
type PierLine = SoldLine & { id: string; reserved: string; dispatched: string }
type PierOrder = { id: string; createdAt: string; channel: string; customerPO?: string; currency?: string; cancelledAt?: string; lines: PierLine[] }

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

/**
 * Take goods sold in another place off the one shelf in Pier. The place and its order number identify the sale,
 * so telling it twice changes nothing. The shop's own orders and sales figures never see it. What the buyer paid goes to the
 * bookkeeping export (elsewhere-income.ts) and to Pier with the order. Without it the goods come off the shelf all the same.
 * A Pier that holds the goods of a buyer who is paying here keeps them for that buyer. With an older one this sale comes first,
 * because it has sold already. A paid order here that Pier has not reserved yet keeps its goods.
 */
export async function sellElsewhere(env: Bindings, actor: Actor, input: ElsewhereSale) {
 const reference = words(input.reference, 'Order number', 80).replace(/^#\s*/, ''), given = `${words(input.place, 'Place', 40)} ${reference}`
 const id = `${elsewherePrefix}${await digest(given.toLowerCase())}`, [work] = await elsewhereWork(env.DB, id), label = work?.orderId ?? given, place = label.slice(0, -reference.length - 1)
 const wanted = new Map<string, number>()
 for (const { sku, quantity } of input.items) wanted.set(sku, (wanted.get(sku) ?? 0) + integer(quantity, 'Quantity', 1, 1000))
 const holds = await readHolds(env.DB), state = await pierState(env), find = stockLookup(env, state), { units } = applyHolds(holds, state)
 const paidHere = (itemId: string) => { const held = units.get(itemId); return held ? held.all - held.unpaid : 0 }
 const lines = [...wanted].sort(([a], [b]) => a < b ? -1 : 1).map(([sku, quantity]) => {
  const item = find(sku) ?? fail('ELSEWHERE_ITEM', `Pier has no item ${sku}, so there is no stock to lower. Find the SKU of the piece with stall.work.list or in Pier.`)
  return { sku, quantity, ...item }
 })
 const names = new Map((state.items as { sku: string; name: string }[]).map(item => [item.sku, item.name]))
 const told = toldAmounts(input.items, input.shippingCents, sku => names.get(sku) ?? sku), before = await savedIncome(env.DB, id)
 let income = before
 const save = async () => { if (told) income ??= await saveIncome(env.DB, actor, id, { place, reference }, told) }
 if (before && told) sameAmounts(before, told)
 if (input.refundedCents !== undefined) {
  const known = before ?? told ?? fail('ELSEWHERE_AMOUNT', `Nobody has said what the buyer paid for ${label}. Give paidCents for every item with refundedCents. Nothing was recorded.`, 400)
  checkBack({ currency: shopCurrency, refunds: [], ...before, place, reference }, known.items.reduce((sum, item) => sum + item.cents, known.shippingCents ?? 0), input.refundedCents)
 }
 const send = async (command: Parameters<typeof pierWrite>[2]) => pierWrite(env, { orderId: label, pierOrigin: pierOrigin(env), pierCustomerId: env.PIER_CUSTOMER_ID!, providerCorrelation: label }, command, async original => (await pierCommand(env, original)).result, () => pierState(env))
 const different = () => fail('ELSEWHERE_DIFFERENT', `${label} is already recorded with other pieces or quantities. Nothing was changed. Compare the order at ${place} with this order in Pier.`)
 let order: PierOrder | undefined = work?.providerId ? state.orders?.find((entry: PierOrder) => entry.id === work.providerId) : undefined
 if (order) {
  const recorded = new Map<string, bigint>()
  for (const line of order.lines) recorded.set(line.itemId, (recorded.get(line.itemId) ?? 0n) + decimal(line.quantity))
  if (recorded.size !== lines.length || lines.some(line => recorded.get(line.itemId) !== BigInt(line.quantity) * SCALE)) different()
 } else {
  // A lost answer is asked for again under the same command. Pier may have set the goods aside already.
  if (!work) {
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
  order = await send(withoutAmount ? plain : create(priced))
   .catch(error => error instanceof Problem && error.code === 'IDEMPOTENCY' ? different() : Promise.reject(error)) as PierOrder
 }
 const parcel = order.lines.filter(line => decimal(line.reserved) > 0n).map(line => ({ orderLineId: line.id, quantity: line.reserved }))
 if (input.sent && parcel.length) await send({ commandId: `${id}-sent`, type: 'dispatch.create', payload: { orderId: order.id, shipmentReference: label, lines: parcel } })
 await save()
 if (income) income = await completeIncome(env.DB, actor, id, order.createdAt ?? new Date().toISOString(), input.refundedCents)
 const heldNow = await readHolds(env.DB), now = await pierState(env), after = freeStock(env, now, heldNow), latest: PierOrder = now.orders?.find((entry: PierOrder) => entry.id === order.id) ?? order, current = latest.lines
 const status = current.some(line => left(line) > decimal(line.reserved)) ? 'short' : current.some(line => left(line) > 0n) ? 'set_aside' : current.some(line => decimal(line.dispatched) > 0n) ? 'sent' : 'cancelled'
 return { place, reference, alreadyRecorded: !!work, status, items: lines.map(({ sku, quantity }) => ({ sku, quantity, left: Number(after(sku)!.available) })),
  income: await incomeAnswer(env.DB, income, latest, { before: !!work, late: !!work && !before }) }
}
