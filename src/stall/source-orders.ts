import { fail, text, type Order } from './model'
import { currencyCode, currencyWords, shopCurrency } from './market'

export type SourceRef = { system: string; recordId: string }
/** "#1901" in Shopify, "1901" in a spreadsheet and "shopify" in lower case all name one order. */
export const sourceKey = ({ system, recordId }: SourceRef) => `${system.trim().toLowerCase()}\n${recordId.trim().replace(/^#+/, '').toLowerCase()}`
const column = (path: string) => `lower(trim(json_extract(value_json,'$.${path}.system')))||char(10)||ltrim(lower(trim(json_extract(value_json,'$.${path}.recordId'))),'#')`
const guard = 'INSERT INTO st_guard(value) SELECT CASE WHEN NOT EXISTS'

/** Amounts are stored as the source wrote them, so they must be in the shop's own currency. An order that names none is in US dollars. */
export function requireShopCurrency(value: unknown, order: string) {
 const named = value === undefined ? 'USD' : text(value, 'Currency', 3).toUpperCase()
 if (named === currencyCode) return
 fail('CURRENCY_MISMATCH', `${order} is in ${named}${value === undefined ? ', because it names no currency' : ''}. This shop sells in ${currencyWords[shopCurrency]} and converts nothing. ${value === undefined ? `If its amounts are ${currencyCode}, add "currency": "${currencyCode}" to it.` : 'Keep that order in the old shop, or set this shop’s market before it opens.'}`, 400)
}

/** Orders that moved in to be fulfilled here. The same order must not also be imported as history. */
export async function liveSourceOrders(db: D1Database, refs: SourceRef[]) {
 const rows = await db.prepare(`SELECT json_extract(value_json,'$.movedFrom.recordId') AS recordId FROM st_orders
  WHERE json_type(value_json,'$.movedFrom')='object' AND ${column('movedFrom')} IN (SELECT value FROM json_each(?)) ORDER BY 1`)
  .bind(JSON.stringify(refs.map(sourceKey))).all<{ recordId: string }>()
 return rows.results.map(row => row.recordId)
}
export const noLiveSourceOrder = (db: D1Database, refs: SourceRef[]) => db.prepare(`${guard}(SELECT 1 FROM st_orders
 WHERE json_type(value_json,'$.movedFrom')='object' AND ${column('movedFrom')} IN (SELECT value FROM json_each(?))) THEN 1 ELSE 0 END`)
 .bind(JSON.stringify(refs.map(sourceKey)))

export const inHistory = async (db: D1Database, ref: SourceRef) => !!await db.prepare(`SELECT 1 FROM st_customer_order_history WHERE ${column('source')}=?`).bind(sourceKey(ref)).first()
export const notInHistory = (db: D1Database, ref: SourceRef) => db.prepare(`${guard}(SELECT 1 FROM st_customer_order_history WHERE ${column('source')}=?) THEN 1 ELSE 0 END`).bind(sourceKey(ref))

/** The number the customer was given: the old shop's for an order that moved, otherwise the start of our own. */
export const orderNumber = (order: Pick<Order, 'id' | 'movedFrom'>) => order.movedFrom?.recordId ?? order.id.slice(0, 8)

/** For an agent: where a moved order was paid, because that is also where its refund is paid. */
export const movedSchema = { type: 'object' as const, additionalProperties: false, required: ['system', 'refunds'], properties: { system: { type: 'string' }, refunds: { type: 'string' } } }
export const movedView = ({ movedFrom }: Pick<Order, 'movedFrom'>) => movedFrom ? { movedFrom: { system: movedFrom.system, refunds: `The payment is in ${movedFrom.system}. A person pays a refund there; Stall only records it.` } } : {}
