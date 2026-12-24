import surface from '../../agent-surface.json'
import type { Bindings } from '../auth.server'
import { defineTool } from '../modules/agent-door/index.ts'
import { businessActor, commerceRefusal, type BusinessDoor } from './agent-authority'
import { sum } from './agent-summary'
import { withConnections } from './connections'
import { sellElsewhere, type ElsewhereSale } from './elsewhere'
import { sellables } from './listing'
import { authorizeCommand } from './permissions'
import { products } from './store'

const words = (maxLength: number) => ({ type: 'string', minLength: 1, maxLength })
const sold = { sku: words(100), quantity: { type: 'integer', minimum: 1, maximum: 1000 } }
const cents = { type: 'integer', minimum: 0, maximum: 100_000_000 }
const items = (properties: Record<string, object>, required = Object.keys(properties)) => ({ type: 'array', minItems: 1, maxItems: 100, items: { type: 'object' as const, additionalProperties: false, required, properties } })
const paid = { ...cents, description: 'What the buyer paid the seller for all pieces of this item together, in cents: after discounts and before the fees of that place. Leave out sales tax that the place collects and pays itself.' }
const income = { type: 'object', additionalProperties: false, required: ['recorded', 'currency', 'date', 'next'], properties: {
 recorded: { type: 'boolean' }, currency: { type: 'string', pattern: '^[A-Z]{3}$' }, date: { type: 'string', format: 'date' }, goodsCents: cents, shippingCents: cents, refundedCents: cents,
 pierGoodsCents: { type: ['integer', 'null'], minimum: 0 }, next: { type: 'string' } } }

/** What the owner reads before they answer a held call. Names come from this shop; a piece it does not offer has only its SKU. */
async function saleSummary(db: D1Database, { place, reference, items, shippingCents, refundedCents, sent }: ElsewhereSale) {
 const named = new Map((await products(db)).flatMap(({ value }) => sellables(value).map(({ sku, label }) => [sku, `${value.name}${label ? `, ${label}` : ''}, ${sku}`])))
 return { target: { id: `${place} ${reference}`, name: `Sold at ${place}, ${reference}` }, items: [
  'A yes takes these goods off the shelf in Pier, so nobody can buy them here. The sale stays out of this shop’s orders and figures.',
  ...items.map(({ sku, quantity, paidCents }) => `${quantity} × ${named.get(sku) ?? sku}${paidCents === undefined ? '' : `, sold for ${sum(paidCents)}`}`),
  ...(shippingCents === undefined ? [] : [`Postage the buyer paid: ${sum(shippingCents)}`]), ...(refundedCents === undefined ? [] : [`Given back to the buyer so far: ${sum(refundedCents)}`]),
  ...(items.some(item => item.paidCents !== undefined) ? ['The sales export for your books lists what the buyer paid.'] : []),
  sent ? 'The goods have already left.' : 'The goods still have to be sent.', 'Until you answer, this shop goes on selling them.'] }
}

export function elsewhereTool(env: Bindings, door: BusinessDoor) {
 const tool = surface.tools.find(entry => entry.name === 'stall.sale.elsewhere')!
 return defineTool({
  ...tool, classes: ['standard'], classify: () => [{ class: 'standard', facts: { measure: 1 } }],
  target: args => ({ kind: 'sale', id: `${args.place} ${args.reference}` }),
  inputSchema: { type: 'object', additionalProperties: false, required: ['place', 'reference', 'items'], properties: { place: words(40), reference: words(80), items: items({ ...sold, paidCents: paid }, Object.keys(sold)), sent: { type: 'boolean' },
   shippingCents: { ...cents, description: 'Postage the buyer paid the seller, in cents. Give it in the same call as paidCents.' },
   refundedCents: { ...cents, description: 'All money given back to the buyer so far, together, in cents.' } } },
  outputSchema: { type: 'object', additionalProperties: false, required: ['place', 'reference', 'alreadyRecorded', 'status', 'items', 'income'], properties: {
   place: words(40), reference: words(80), alreadyRecorded: { type: 'boolean' }, status: { enum: ['set_aside', 'sent', 'short', 'cancelled'] }, items: items({ ...sold, left: { type: 'number', minimum: 0 } }), income } },
  summary: (args, { db }) => saleSummary(db, args as unknown as ElsewhereSale),
  async run(args, ctx) {
   const actor = await businessActor(door, ctx, tool)
   authorizeCommand(actor, 'shipment.approve')
   try {
    const connected = env.RER_DEMO === '1' ? env : await withConnections(env)
    return { result: await sellElsewhere(connected, actor, { ...args as unknown as ElsewhereSale, sent: args.sent === true }) }
   } catch (error) { commerceRefusal(error) }
  },
 })
}
