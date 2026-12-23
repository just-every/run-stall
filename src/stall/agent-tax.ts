import surface from '../../agent-surface.json'
import type { Bindings } from '../auth.server'
import { defineTool, ToolRefusal, type JsonSchema, type ToolContext, type ToolDefinition } from '../modules/agent-door/index.ts'
import { businessActor, commerceRefusal, type BusinessDoor } from './agent-authority'
import { reportWindow } from './analytics/report'
import { analyticsTestOrder } from './analytics/test-mode'
import { withConnections } from './connections'
import { orders } from './store'
import { prepareTaxConfiguration, reviewTaxPreparation, type TaxPreparation } from './tax/agent-configuration'
import type { TaxAddress } from './tax/configuration'
import { taxLiability, type TaxAmounts } from './tax/reports'
import { taxSetup } from './tax/setup'
import { shiftDate } from './workflows/time'

const fields = (properties: Record<string, JsonSchema>, required = Object.keys(properties)) => ({
 type: 'object' as const, additionalProperties: false, required, properties,
})
const list = (items: JsonSchema, more = {}) => ({ type: 'array', items, ...more })
const string = { type: 'string' }, orNull = { type: ['string', 'null'] }, day = { type: 'string', format: 'date' }
const count = { type: 'integer', minimum: 0 }, cents = { type: 'integer' }, uuid = { type: 'string', format: 'uuid' }
const line = (maxLength: number) => ({ type: 'string', minLength: 1, maxLength })
const revision = { anyOf: [uuid, { const: 'unsaved' }] }
const shipFrom = fields({
 line1: line(200), line2: line(200), city: line(100), state: { type: 'string', pattern: '^[A-Z]{2}$' },
 postal_code: { type: 'string', pattern: '^\\d{5}(-\\d{4})?$' }, country: { const: 'US' },
}, ['line1', 'city', 'state', 'postal_code', 'country'])
const taxCode = fields({ sku: line(100), taxCode: { type: 'string', pattern: '^txcd_\\d{8}$' } })
const target: ToolDefinition['target'] = () => ({ kind: 'storefront', id: 'shop' })
const standard: ToolDefinition['classify'] = () => [{ class: 'standard', facts: { measure: 1 } }]
const named = (name: string) => surface.tools.find(tool => tool.name === name)!
const prepare = named('stall.tax.prepare')

const ownerDecides = 'Only the owner turns taxed sales on or off, at this address after they sign in. No agent tool does it. Give the owner this address with what is still missing, the price, what was not tried and what stays theirs.'
const owed = 'Tax collected is owed to the state. It is not income. The owner files each return and pays the state; Stall does neither.'
const address = (value: TaxAddress) => [value.line1, value.line2, value.city, `${value.state} ${value.postal_code}`, 'US'].filter(Boolean).join(', ')

/** Sales first and tax after them, so that no reader adds the two into income. */
const amounts = {
 salesCents: { ...cents, description: 'Goods sold, before tax and shipping.' },
 taxableSalesCents: cents, nonTaxableSalesCents: cents, exemptSalesCents: cents,
 shippingCents: { ...cents, description: 'Shipping charged on these sales, before tax.' },
 refundedSalesCents: { ...cents, description: 'Goods refunded, before tax. Zero or negative.' },
 refundedShippingCents: { ...cents, description: 'Shipping refunded, before tax. Zero or negative.' },
 taxCollectedCents: { ...cents, description: 'Sales tax buyers paid.' },
 refundedTaxCents: { ...cents, description: 'Sales tax given back in refunds. Zero or negative.' },
 netTaxCents: { ...cents, description: 'Sales tax held for the state: collected, less given back.' },
}
const amountsOf = (value: TaxAmounts) => ({
 salesCents: value.grossSalesCents, taxableSalesCents: value.taxableSalesCents, nonTaxableSalesCents: value.nonTaxableSalesCents, exemptSalesCents: value.exemptSalesCents,
 shippingCents: value.shippingSalesCents, refundedSalesCents: value.refundGrossCents, refundedShippingCents: value.shippingCents - value.shippingSalesCents,
 taxCollectedCents: value.taxCollectedCents, refundedTaxCents: value.refundTaxCents, netTaxCents: value.taxCents,
})

export function taxSupportTools(env: Bindings) {
 return [inspectTool(env), reportTool(env)]
}

const decideAt = (env: Bindings) => new URL('/app#taxed-sales', env.AUTH_ORIGIN).href

function inspectTool(env: Bindings) {
 return defineTool({
  ...named('stall.tax.inspect'), classes: ['standard'], target, classify: standard, untrusted: true,
  summary: () => ({ target: { id: 'shop' }, items: ['The agent reads what live sales tax still needs: your Stripe Tax setup, ship-from address and tax codes, and the paid orders whose tax is open.', 'Nothing changes in Stall or Stripe.'] }),
  inputSchema: fields({}),
  outputSchema: fields({
   checkedAt: { type: 'string', format: 'date-time' }, currency: string, supported: { type: 'boolean' },
   taxedSales: fields({ state: { enum: ['on', 'off', 'review'] }, reviewedAt: orNull, why: orNull }),
   decision: fields({ by: { const: 'owner' }, at: string, text: string }),
   ready: { type: 'boolean', description: 'Nothing is missing. It does not mean that taxed sales are on.' },
   missing: list(fields({ id: string, by: { enum: ['owner', 'agent'] }, text: string, tool: { const: prepare.name } }, ['id', 'by', 'text'])),
   stripe: fields({ connected: { type: 'boolean' }, mode: { enum: ['live', 'test', null] }, accountId: orNull,
    states: list(string, { description: 'States with an active registration in Stripe. Orders to other states get no sales tax.' }), problem: orNull }),
   configurationRevision: revision, shipFrom: { anyOf: [shipFrom, { type: 'null' }] }, taxCodes: list(taxCode),
   goods: fields({ onSale: count, withoutCode: list(fields({ sku: string, name: string }), { description: 'At most 200. While taxed sales are on, these cannot be bought.' }) }),
   openOrders: list(fields({ orderId: uuid, code: string, message: string, since: string, refundId: uuid }, ['orderId', 'code', 'message', 'since']), { description: 'At most 50 paid orders whose tax Stripe does not hold yet, oldest first. stall.work.list says who does what.' }),
   quoteFailures: { anyOf: [fields({ code: string, message: string, since: string, at: string, count }), { type: 'null' }], description: 'Buyers who could not pay because the tax could not be calculated.' },
   price: string, notTried: string, staysYours: list(string), stallDoesNot: string, trial: list(string), limits: list(string),
  }),
  async run() {
   const { missing, configurationRevision, open, ...setup } = await taxSetup(env.RER_DEMO === '1' ? env : await withConnections(env))
   return { result: { ...setup, decision: { by: 'owner', at: decideAt(env), text: ownerDecides }, openOrders: open,
    configurationRevision: configurationRevision ?? 'unsaved', missing: missing.map(step => step.by === 'agent' ? { ...step, tool: prepare.name } : step) } }
  },
 })
}

export function taxPrepareTool(env: Bindings, door: BusinessDoor) {
 const preparation = (args: Record<string, unknown>) => ({ ...args, revision: args.revision === 'unsaved' ? null : args.revision }) as TaxPreparation
 const refuse = (error: unknown) => {
  const code = error instanceof Error && 'code' in error ? error.code : undefined
  return commerceRefusal(error, { next: code === 'TAX_IN_USE' ? `Tell the owner what to change. They do it in Settings: ${decideAt(env)}`
   : code === 'TAX_CURRENCY' ? 'Leave taxed sales off in this shop.'
   : code === 'TAX_SKU' ? 'Read the exact SKUs under goods.withoutCode in stall.tax.inspect, or in stall.catalog.list. A product with variants takes one code for each variant SKU.'
   : code === 'INPUT' ? 'Correct what the message names and call again with a new idempotency key.'
   : 'Call stall.tax.inspect again and send its configurationRevision with a new idempotency key.' })
 }
 const reviewed = (args: Record<string, unknown>) => reviewTaxPreparation(env, preparation(args)).catch(refuse)
 return defineTool({
  ...prepare, classes: ['external'], target,
  // Checked before the owner is asked. After their yes the summary checks again, where the door keeps this refusal's own
  // reason. A completed call only returns its receipt.
  async classify(args, ctx, completed) {
   if (completed) return [...completed]
   if (!ctx.approvers.length) await reviewed(args)
   return [{ class: 'external', facts: { measure: 1, counterparty: 'public' } }]
  },
  inputSchema: {
   ...fields({
    revision: { ...revision, description: 'configurationRevision from stall.tax.inspect.' },
    shipFrom: { ...shipFrom, description: 'The US address the goods leave from, exactly as the owner gave it.' },
    taxCodes: list(taxCode, { minItems: 1, maxItems: 200, description: 'The SKUs to change. Codes already saved for other SKUs stay.' }),
   }, ['revision']),
   anyOf: [{ required: ['shipFrom'] }, { required: ['taxCodes'] }],
  },
  outputSchema: fields({ configurationRevision: uuid, shipFrom: { anyOf: [shipFrom, { type: 'null' }] }, taxCodes: list(taxCode), decision: fields({ by: { const: 'owner' }, at: string, text: string }) }),
  async summary(args) {
   const { shipFrom } = preparation(args), { codes, shipFromBefore } = await reviewed(args)
   return { target: { id: 'shop' }, items: [
    'Save tax settings. Taxed sales stay off until the owner turns them on in Settings.',
    ...(shipFrom ? [`Goods leave from ${address(shipFrom)}${shipFromBefore ? `. Now: ${address(shipFromBefore)}` : ''}`] : []),
    ...codes.map(({ sku, name, taxCode, before }) => `${sku} (${name}): Stripe tax code ${taxCode}${before && before !== taxCode ? `. Now: ${before}` : ''}`),
   ] }
  },
  async run(args, ctx: ToolContext) {
   const actor = await businessActor(door, ctx, prepare)
   try {
    const { revision, shipFrom, categories } = await prepareTaxConfiguration(env, actor, preparation(args))
    return { result: { configurationRevision: revision, shipFrom, taxCodes: categories, decision: { by: 'owner', at: decideAt(env), text: ownerDecides } } }
   } catch (error) { return refuse(error) }
  },
 })
}

function reportTool(env: Bindings) {
 return defineTool({
  ...named('stall.tax.report'), classes: ['standard'],
  summary: ({ from, to }) => ({ items: ['The agent reads the sales, shipping and sales tax of each month and state. It sees no customer and no order.',
   from === undefined ? 'For the last 30 days' : `From ${from} to ${to}`, 'Nothing changes, and nothing is filed or paid.'] }),
  inputSchema: {
   ...fields({ from: day, to: { ...day, description: 'The last day, included.' } }, []),
   oneOf: [{ maxProperties: 0 }, { required: ['from', 'to'] }],
  },
  outputSchema: fields({
   period: fields({ from: day, to: day, timeZone: string }), currency: { const: 'USD' },
   months: list(fields({ month: { type: 'string', pattern: '^\\d{4}-\\d{2}$' }, state: string, channel: { enum: ['online', 'marketplace'] }, ...amounts })),
   totals: { ...fields(amounts), description: 'The shop’s own sales. The owner owes this tax.' },
   marketplaceTotals: { ...fields(amounts), description: 'Sales whose tax a marketplace collected and paid itself. The shop does not owe it again.' },
   testTaxCents: { ...cents, description: 'Part of totals.netTaxCents that comes from Stripe test payments. No money moved, and it is owed to nobody. From the first live taxed order on, test payments are left out and this is 0.' },
   openOrders: { ...count, description: 'Paid orders whose tax Stripe does not hold yet, from any date. Their tax may be missing here.' },
   note: string,
  }),
  classify(args, ctx) {
   if (typeof args.from === 'string' && typeof args.to === 'string' && args.from > args.to) throw new ToolRefusal('invalid_arguments', 'The tax start date is later than the end date.')
   return standard(args, ctx)
  },
  async run({ from, to }, { db }) {
   const { period } = await reportWindow(db, new URLSearchParams(from === undefined ? {} : { from: String(from), to: String(to) }))
   const report = await taxLiability(env, new URLSearchParams({ from: period.from, to: shiftDate(period.to, 1) }))
   const test = new Set((await orders(db)).filter(analyticsTestOrder).map(order => order.id))
   return { result: {
    period: { from: period.from, to: period.to, timeZone: period.timeZone }, currency: report.currency,
    months: report.months.map(row => ({ month: row.month, state: row.state, channel: row.channel, ...amountsOf(row) })),
    totals: amountsOf(report.totals), marketplaceTotals: amountsOf(report.marketplaceTotals),
    testTaxCents: report.transactions.reduce((sum, row) => sum + (row.channel === 'online' && test.has(row.orderId) ? row.taxCents : 0), 0),
    openOrders: report.openOrders, note: owed,
   } }
  },
 })
}
