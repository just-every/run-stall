import surface from '../../agent-surface.json'
import type { Bindings } from '../auth.server'
import { defineTool, ToolRefusal, type JsonSchema } from '../modules/agent-door/index.ts'
import { digest } from './access'
import { entryPage, orderEntries } from './agent-sales-export'
import { reportWindow } from './analytics/report'
import type { ReportOrder } from './analytics/report-model'
import { Problem } from './model'
import { customerKey } from './promotions/eligibility'
import { promotionCode } from './promotions/model'
import { orders } from './store'
import { localParts } from './workflows/time'

const fields = (properties: Record<string, JsonSchema>, required = Object.keys(properties)) => ({
 type: 'object' as const, additionalProperties: false, required, properties,
})
const list = (items: JsonSchema) => ({ type: 'array', items })
const string = { type: 'string' }, day = { type: 'string', format: 'date' }, amount = { type: 'integer', minimum: 0 }
const money = {
 id: string, codes: list(string), occurredAt: { type: 'string', format: 'date-time' }, mode: { const: 'live' },
 currency: { type: 'string', pattern: '^[A-Z]{3}$' }, cents: amount, tax: { type: ['integer', 'null'], minimum: 0 },
}
type Asked = { code: string; partnerEmails?: string[] }
type Used = { codes: string[]; ownPurchase: boolean | null; buyer: string | null }

/** Stall keeps only a fingerprint of a code, so the caller names the codes it wants. */
async function askedCodes(input: Asked[]) {
 const byHash = new Map<string, Asked>()
 for (const asked of input) {
  let code
  try { code = promotionCode(asked.code) } catch (error) {
   throw error instanceof Problem ? new ToolRefusal('invalid_arguments', error.message) : error
  }
  if (code.includes(',')) throw new ToolRefusal('invalid_arguments', 'Name each code by itself.')
  const hash = await digest(code)
  if (byHash.has(hash)) throw new ToolRefusal('invalid_arguments', `Name ${code} once.`)
  byHash.set(hash, { code, partnerEmails: asked.partnerEmails?.map(email => email.trim().toLowerCase()) })
 }
 return byHash
}

/** A partner's own purchase is known only when the caller says who the partner is and the buyer was not erased. */
async function usedCodes(env: Bindings, order: ReportOrder, byHash: Map<string, Asked>): Promise<Used | null> {
 const used = (order.promotion?.components ?? []).flatMap(({ codeHash }) => codeHash && byHash.get(codeHash) || [])
 if (!used.length) return null
 const email = order.customerEmail?.trim().toLowerCase()
 const named = used.every(({ partnerEmails }) => partnerEmails)
 return {
  codes: used.map(({ code }) => code),
  ownPurchase: !email ? null : used.some(({ partnerEmails }) => partnerEmails?.includes(email)) ? true : named ? false : null,
  buyer: email ? (await customerKey(env, email)).slice(0, 32) : null,
 }
}

/** Goods after discounts and without recorded tax. Postage never counts. */
function goodsMoney(lines: { kind: string; gross: number; tax: number | null }[]) {
 const goods = lines.filter(line => line.kind !== 'shipping'), taxed = goods.some(line => line.tax !== null)
 const tax = goods.reduce((sum, line) => sum + (line.tax ?? 0), 0)
 return { cents: goods.reduce((sum, line) => sum + line.gross, 0) - tax, tax: taxed ? tax : null }
}

export const codeSalesTool = (env: Bindings) => defineTool({
 ...surface.tools.find(tool => tool.name === 'stall.sales.by_code')!,
 classes: ['standard'],
 inputSchema: {
  ...fields({
   codes: { type: 'array', minItems: 1, maxItems: 100, items: fields({ code: { type: 'string', minLength: 3, maxLength: 64 },
    partnerEmails: { type: 'array', minItems: 1, maxItems: 20, items: { type: 'string', minLength: 3, maxLength: 320 } } }, ['code']) },
   from: day, to: day, cursor: { type: 'string', maxLength: 200, pattern: '^\\d{4}-\\d{2}-\\d{2}_.' },
  }, ['codes']),
  oneOf: [{ required: ['from', 'to'] }, { not: { anyOf: [{ required: ['from'] }, { required: ['to'] }] } }],
 },
 outputSchema: fields({
  period: fields({ from: day, to: day, timeZone: string }),
  sales: list(fields({ ...money, buyer: { type: ['string', 'null'] }, ownPurchase: { type: ['boolean', 'null'] } })),
  refunds: list(fields({ ...money, saleId: string, reason: string })),
  leftOut: list(fields({ kind: { enum: ['sale', 'refund'] }, id: string, codes: list(string), reason: string })),
  unknownCodes: list(string), next: { type: ['string', 'null'] },
 }),
 classify({ from, to }) {
  if (typeof from === 'string' && typeof to === 'string' && from > to) throw new ToolRefusal('invalid_arguments', 'The sales start date is later than the end date.')
  return [{ class: 'standard', facts: { measure: 1 } }]
 },
 async run({ codes, from, to, cursor = '' }, { db }) {
  const byHash = await askedCodes(codes as Asked[])
  const { results } = await db.prepare(`SELECT code_hash FROM st_promotions UNION SELECT code_hash FROM st_promotion_codes
   UNION SELECT code_hash FROM st_promotion_allocations WHERE code_hash IS NOT NULL`).all<{ code_hash: string }>()
  const known = new Set(results.map(row => row.code_hash))
  const query = new URLSearchParams(from === undefined ? {} : { from: String(from), to: String(to) })
  const { period } = await reportWindow(db, query)
  const dayOf = (at: string) => localParts(Date.parse(at), period.timeZone).date
  const entries = (await Promise.all((await orders(db)).map(async order => {
   const used = await usedCodes(env, order, byHash)
   return used ? orderEntries(order, dayOf).map(entry => ({ ...entry, used })) : []
  }))).flat().filter(({ refund }) => refund?.reason !== 'shipping')
  const { page, next } = entryPage(entries, period, String(cursor))
  const common = ({ id, currency, lines }: { id: string; currency: string; lines: Parameters<typeof goodsMoney>[0] }, { at, used }: typeof page[number]) =>
   ({ id, codes: used.codes, occurredAt: new Date(at).toISOString(), mode: 'live', currency, ...goodsMoney(lines) })
  return { result: {
   period: { from: period.from, to: period.to, timeZone: period.timeZone },
   sales: page.flatMap(entry => entry.sale ? { ...common(entry.sale, entry), buyer: entry.used.buyer, ownPurchase: entry.used.ownPurchase } : []),
   refunds: page.flatMap(entry => entry.refund ? { ...common(entry.refund, entry), saleId: entry.refund.saleId, reason: entry.refund.reason } : []),
   leftOut: page.flatMap(({ leftOut, used }) => leftOut ? { ...leftOut, codes: used.codes } : []),
   unknownCodes: [...byHash].flatMap(([hash, { code }]) => known.has(hash) ? [] : code), next,
  } }
 },
})
