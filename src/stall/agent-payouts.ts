import surface from '../../agent-surface.json'
import type { Bindings } from '../auth.server'
import { defineTool, ToolRefusal, type JsonSchema, type ToolDefinition } from '../modules/agent-door/index.ts'
import { withConnections } from './connections'
import { Problem } from './model'
import { stripe } from './stripe'

// Stripe lists 100 at a time, and a bookkeeping call takes 500 lines of one payout.
const PAGE = 100, LINES = 500
const fields = (properties: Record<string, JsonSchema>, required = Object.keys(properties)) => ({
 type: 'object' as const, additionalProperties: false, required, properties,
})
const list = (items: JsonSchema) => ({ type: 'array', items })
const string = { type: 'string' }, integer = { type: 'integer' }, day = { type: 'string', format: 'date' }
const payoutId = { type: 'string', pattern: '^po_[A-Za-z0-9_]+$', maxLength: 200 }
const optional = (schema: string) => ({ type: [schema, 'null'] })
const payout = { id: payoutId, object: { const: 'payout' }, amount: integer, currency: string, arrival_date: integer, created: integer, status: string, automatic: { type: 'boolean' }, livemode: { type: 'boolean' } }
const source = { id: string, object: string, currency: string, charge: string, payment_intent: string, metadata: fields({ stall_order_id: string, stall_refund_id: string }, []) }
const transaction = {
 id: string, type: string, reporting_category: string, created: integer, currency: string, amount: integer, fee: integer, net: integer,
 fee_details: list(fields({ type: string, amount: integer })), source: { anyOf: [fields(source, ['id']), { type: 'null' }] }, description: optional('string'),
}
const standard: ToolDefinition['classify'] = () => [{ class: 'standard', facts: { measure: 1 } }]

const pick = (value: any, keys: string[]) => Object.fromEntries(keys.flatMap(key => value?.[key] === undefined || value[key] === null ? [] : [[key, value[key]]]))
const idOf = (value: any) => typeof value === 'object' && value ? value.id : value
/** Only what books a line. Card details, receipts and the shopper's name stay at Stripe. */
function sourceView(value: any) {
 if (!value) return null
 if (typeof value === 'string') return { id: value }
 const metadata = pick(value.metadata, ['stall_order_id', 'stall_refund_id'])
 return { ...pick({ ...value, charge: idOf(value.charge), payment_intent: idOf(value.payment_intent) }, ['id', 'object', 'currency', 'charge', 'payment_intent']),
  ...(Object.keys(metadata).length ? { metadata } : {}) }
}
const aboutShopper = ['charge', 'payment', 'refund', 'payment_refund', 'refund_failure', 'payment_failure_refund']
const transactionView = (row: any) => ({
 ...pick(row, ['id', 'type', 'reporting_category', 'created', 'currency', 'amount', 'fee', 'net']),
 fee_details: (row.fee_details ?? []).map((fee: any) => pick(fee, ['type', 'amount'])),
 source: sourceView(row.source), description: aboutShopper.includes(row.type) ? null : row.description ?? null,
})
const payoutView = (row: any) => pick(row, Object.keys(payout))

export function payoutTools(env: Bindings) {
 async function read(path: string) {
  try { return await stripe(await withConnections(env), path) } catch (error) {
   if (!(error instanceof Problem)) throw error
   throw new ToolRefusal('payouts_not_read', 'Stripe did not return this. Nothing was changed.', {
    next: 'Try once more. If it fails again, ask the owner to check Stripe on Stall’s Settings. A restricted key also needs read access to Balance and Payouts.',
   })
  }
 }
 /** Every row or a refusal: part of a payout would never add up to what the bank received. */
 async function every(path: string, query: URLSearchParams, limit: number, tooMany: string) {
  const rows: any[] = []
  for (;;) {
   const page = await read(path + '?' + query)
   if (!Array.isArray(page?.data) || typeof page.has_more !== 'boolean') throw new ToolRefusal('payouts_not_read', 'Stripe did not return a complete list. Nothing was changed.')
   rows.push(...page.data)
   if (rows.length > limit || page.has_more && !page.data.length) throw new ToolRefusal('too_many', tooMany, { next: 'Ask the owner for Stripe’s itemised payout reconciliation report as CSV.' })
   if (!page.has_more) return rows
   query.set('starting_after', rows.at(-1).id)
  }
 }
 function live() {
  if (env.RER_DEMO === '1') throw new ToolRefusal('no_payouts', 'A demo shop has no payouts.')
 }
 return [
  defineTool({
   ...surface.tools.find(tool => tool.name === 'stall.payout.list')!, classes: ['standard'],
   inputSchema: fields({ from: day, to: day }), outputSchema: fields({ payouts: list(fields(payout)) }),
   classify(args, ctx) {
    if (String(args.from) > String(args.to)) throw new ToolRefusal('invalid_arguments', 'The start date is later than the end date.')
    return standard(args, ctx)
   },
   async run({ from, to }) {
    live()
    // Stripe gives the arrival as midnight UTC on the day the bank receives it.
    const at = (date: unknown) => String(Date.parse(date + 'T00:00:00Z') / 1000)
    const query = new URLSearchParams({ 'arrival_date[gte]': at(from), 'arrival_date[lte]': at(to), limit: String(PAGE) })
    const rows = await every('/payouts', query, LINES, 'There are more than 500 payouts in this period.')
    return { result: { payouts: rows.map(payoutView).sort((a, b) => a.arrival_date - b.arrival_date) } }
   },
  }),
  defineTool({
   ...surface.tools.find(tool => tool.name === 'stall.payout.read')!, classes: ['standard'], classify: standard,
   inputSchema: fields({ payoutId }), outputSchema: fields({ payout: fields(payout), transactions: list(fields(transaction)) }),
   async run({ payoutId }) {
    live()
    const found = payoutView(await read('/payouts/' + encodeURIComponent(String(payoutId))))
    if (!found.automatic) throw new ToolRefusal('manual_payout', 'The owner paid this amount out by hand, and Stripe does not say which payments are in it.', { next: 'Record it as money moved from Stripe to the bank.' })
    const query = new URLSearchParams({ payout: String(payoutId), limit: String(PAGE), 'expand[]': 'data.source' })
    const rows = (await every('/balance_transactions', query, LINES + 1, 'This payout has more than 500 lines.')).filter(row => row.type !== 'payout')
    if (rows.reduce((sum, row) => sum + row.net, 0) !== found.amount) throw new ToolRefusal('payout_does_not_add_up', 'The lines Stripe returned do not add up to this payout.', { next: 'Try again later. Do not record it in part.' })
    return { result: { payout: found, transactions: rows.map(transactionView) } }
   },
  }),
 ]
}
