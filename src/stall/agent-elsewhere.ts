import surface from '../../agent-surface.json'
import type { Bindings } from '../auth.server'
import { defineTool, ToolRefusal, type ToolDefinition } from '../modules/agent-door/index.ts'
import { businessActor, commerceRefusal, type BusinessDoor } from './agent-authority'
import { sum } from './agent-summary'
import { withConnections } from './connections'
import { sellElsewhere, stateIncome, type ElsewhereAmounts, type ElsewhereSale } from './elsewhere'
import { incomeScope, placeCurrencies } from './elsewhere-income'
import { UnconfirmedSale } from './elsewhere-pier'
import { sellables } from './listing'
import { authorizeCommand } from './permissions'
import { products } from './store'

const words = (maxLength: number) => ({ type: 'string', minLength: 1, maxLength })
const sold = { sku: words(100), quantity: { type: 'integer', minimum: 1, maximum: 1000 } }
const cents = { type: 'integer', minimum: 0, maximum: 100_000_000 }
const items = (properties: Record<string, object>, required = Object.keys(properties)) => ({ type: 'array', minItems: 1, maxItems: 100, items: { type: 'object' as const, additionalProperties: false, required, properties } })
const code = { type: 'string', pattern: '^[A-Z]{3}$' }
const paid = { ...cents, description: 'What the buyer paid the seller for all pieces of this item together, in cents: after discounts and before the fees of that place. Leave out sales tax that the place collects and pays itself.' }
const amounts = {
 shippingCents: { ...cents, description: 'Postage the buyer paid the seller, in cents. Give it in the same call as paidCents.' },
 currency: { enum: placeCurrencies, description: 'The currency of paidCents and shippingCents, when it is not this shop’s own. Give the amounts as that place shows them and convert nothing.' },
 refundedCents: { ...cents, description: 'All money given back to the buyer so far, together, in cents, in the currency of the sale.' },
}
const income = { type: 'object', additionalProperties: false, required: ['recorded', 'currency', 'date', 'parcels', 'next'], properties: {
 recorded: { type: 'boolean' }, currency: code, date: { type: 'string', format: 'date' }, parcels: { type: 'integer', minimum: 0 }, goodsCents: cents, shippingCents: cents, refundedCents: cents,
 pierGoodsCents: { type: ['integer', 'null'], minimum: 0 }, pierCurrency: code,
 books: { type: 'object', additionalProperties: false, required: ['enteredBy'], properties: { enteredBy: { enum: ['pier', 'stall-export', null] }, status: { type: 'string' }, currency: { type: ['string', 'null'], pattern: '^[A-Z]{3}$', description: 'The currency of the books as Pier last read it. Null means unknown.' } } }, next: { type: 'string' } } }

type Item = { sku: string; quantity?: number; paidCents?: number }
type Asked = { place: string; reference: string; items?: Item[]; shippingCents?: number; refundedCents?: number; currency?: string }
const statesMoney = ({ items = [], shippingCents, refundedCents, currency }: Asked) => [shippingCents, refundedCents, currency, ...items.map(item => item.paidCents)].some(value => value !== undefined)

/** What the owner reads before they answer a held call. Names come from this shop; a piece it does not offer has only its SKU. */
async function askLines(db: D1Database, { place, reference, items = [], shippingCents, refundedCents, currency }: Asked, first: string[], last: string[]) {
 const named = new Map((await products(db)).flatMap(({ value }) => sellables(value).map(({ sku, label }) => [sku, `${value.name}${label ? `, ${label}` : ''}, ${sku}`])))
 return { target: { id: `${place} ${reference}`, name: `Sold at ${place}, ${reference}` }, items: [...first,
  ...items.map(({ sku, quantity, paidCents }) => `${quantity === undefined ? '' : `${quantity} × `}${named.get(sku) ?? sku}${paidCents === undefined ? '' : `, sold for ${sum(paidCents, currency)}`}`),
  ...(shippingCents === undefined ? [] : [`Postage the buyer paid: ${sum(shippingCents, currency)}`]),
  // The amount alone does not say its currency when the sale was recorded earlier in another one.
  ...(refundedCents === undefined ? [] : [`Given back to the buyer so far: ${items.some(item => item.paidCents !== undefined) ? sum(refundedCents, currency) : `${(refundedCents / 100).toFixed(2)}, in the currency of the sale`}`]), ...last] }
}
const forTheBooks = 'These amounts go to your books as the income of this sale. No money moves. They cannot be changed here afterwards.'

const door = (env: Bindings) => env.RER_DEMO === '1' ? env : withConnections(env)
const parts: Pick<ToolDefinition, 'classes' | 'target'> = { classes: ['standard'], target: args => ({ kind: 'sale', id: `${args.place} ${args.reference}` }) }

const checkSale = 'Do not resubmit. Ask the owner to check the original sale in Pier by place and order number, including any parcels and refunds. With sales:export, read stall.sales.export for the sale and refund days and check leftOut.'
function saleRefusal(error: unknown): never {
 return commerceRefusal(error, error instanceof UnconfirmedSale ? { uncertain: true, next: checkSale } : undefined)
}

export function elsewhereTool(env: Bindings, business: BusinessDoor) {
 const tool = surface.tools.find(entry => entry.name === 'stall.sale.elsewhere')!
 return defineTool({
  ...tool, ...parts,
  // Taking goods off the shelf is one grant and stating money another. A call that needs both is refused before anybody is asked.
  classify(args, ctx) {
   if (statesMoney(args as unknown as Asked) && !ctx.scopes.includes(incomeScope)) throw new ToolRefusal('insufficient_scope',
    `paidCents, shippingCents, refundedCents and currency need the scope ${incomeScope}, which this agent's grant does not include. Nothing was recorded.`,
    { scope: incomeScope, next: `Make the call without amounts and with a new idempotency_key now, so that the goods come off the shelf. The owner can grant ${incomeScope}; stall.sale.income then adds the amounts.` })
   return [{ class: 'standard', facts: { measure: 1 } }]
  },
  inputSchema: { type: 'object', additionalProperties: false, required: ['place', 'reference', 'items'], properties: { place: words(40), reference: words(80), items: items({ ...sold, paidCents: paid }, Object.keys(sold)), sent: { type: 'boolean' }, ...amounts } },
  outputSchema: { type: 'object', additionalProperties: false, required: ['place', 'reference', 'alreadyRecorded', 'status', 'items', 'income'], properties: {
   place: words(40), reference: words(80), alreadyRecorded: { type: 'boolean' }, status: { enum: ['set_aside', 'sent', 'short', 'cancelled'] }, items: items({ ...sold, left: { type: 'number', minimum: 0 } }), income } },
  summary: (args, { db }) => askLines(db, args as unknown as Asked,
   ['A yes takes these goods off the shelf in Pier, so nobody can buy them here. The sale stays out of this shop’s orders and figures.'],
   [...(statesMoney(args as unknown as Asked) ? [forTheBooks] : []), args.sent ? 'The goods have already left.' : 'The goods still have to be sent.', 'Until you answer, this shop goes on selling them.']),
  async run(args, ctx) {
   const actor = await businessActor(business, ctx, tool)
   authorizeCommand(actor, 'shipment.approve')
   try {
    return { result: await sellElsewhere(await door(env), actor, { ...args as unknown as ElsewhereSale, sent: args.sent === true }, ctx.scopes.includes(incomeScope)) }
   } catch (error) { saleRefusal(error) }
  },
 })
}

export function elsewhereIncomeTool(env: Bindings, business: BusinessDoor) {
 const tool = surface.tools.find(entry => entry.name === 'stall.sale.income')!
 return defineTool({
  ...tool, ...parts, classify: () => [{ class: 'standard', facts: { measure: 1 } }],
  inputSchema: { type: 'object', additionalProperties: false, required: ['place', 'reference'], anyOf: [{ required: ['items'] }, { required: ['refundedCents'] }],
   properties: { place: words(40), reference: words(80), items: items({ sku: words(100), paidCents: paid }), ...amounts } },
  outputSchema: { type: 'object', additionalProperties: false, required: ['place', 'reference', 'income'], properties: { place: words(40), reference: words(80), income } },
  summary: (args, { db }) => askLines(db, args as unknown as Asked, ['A yes records what the buyer paid or got back for a sale made in another place. The stock stays as it is.'], [forTheBooks]),
  async run(args, ctx) {
   const actor = await businessActor(business, ctx, tool)
   authorizeCommand(actor, 'refund.prepare')
   try {
    return { result: await stateIncome(await door(env), actor, args as unknown as ElsewhereAmounts) }
   } catch (error) { saleRefusal(error) }
  },
 })
}
