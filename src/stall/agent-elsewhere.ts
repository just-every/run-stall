import surface from '../../agent-surface.json'
import type { Bindings } from '../auth.server'
import { defineTool } from '../modules/agent-door/index.ts'
import { businessActor, commerceRefusal, type BusinessDoor } from './agent-authority'
import { withConnections } from './connections'
import { sellElsewhere, type ElsewhereSale } from './elsewhere'
import { sellables } from './listing'
import { authorizeCommand } from './permissions'
import { products } from './store'

const words = (maxLength: number) => ({ type: 'string', minLength: 1, maxLength })
const sold = { sku: words(100), quantity: { type: 'integer', minimum: 1, maximum: 1000 } }
const items = (properties: Record<string, object>) => ({ type: 'array', minItems: 1, maxItems: 100, items: { type: 'object' as const, additionalProperties: false, required: Object.keys(properties), properties } })

/** What the owner reads before they answer a held call. Names come from this shop; a piece it does not offer has only its SKU. */
async function saleSummary(db: D1Database, { place, reference, items, sent }: ElsewhereSale) {
 const named = new Map((await products(db)).flatMap(({ value }) => sellables(value).map(({ sku, label }) => [sku, `${value.name}${label ? `, ${label}` : ''}, ${sku}`])))
 return { target: { id: `${place} ${reference}`, name: `Sold at ${place}, ${reference}` }, items: [
  'A yes takes these goods off the shelf in Pier, so nobody can buy them here. The sale stays out of this shop’s orders and figures.',
  ...items.map(({ sku, quantity }) => `${quantity} × ${named.get(sku) ?? sku}`),
  sent ? 'The goods have already left.' : 'The goods still have to be sent.', 'Until you answer, this shop goes on selling them.'] }
}

export function elsewhereTool(env: Bindings, door: BusinessDoor) {
 const tool = surface.tools.find(entry => entry.name === 'stall.sale.elsewhere')!
 return defineTool({
  ...tool, classes: ['standard'], classify: () => [{ class: 'standard', facts: { measure: 1 } }],
  target: args => ({ kind: 'sale', id: `${args.place} ${args.reference}` }),
  inputSchema: { type: 'object', additionalProperties: false, required: ['place', 'reference', 'items'], properties: { place: words(40), reference: words(80), items: items(sold), sent: { type: 'boolean' } } },
  outputSchema: { type: 'object', additionalProperties: false, required: ['place', 'reference', 'alreadyRecorded', 'status', 'items'], properties: {
   place: words(40), reference: words(80), alreadyRecorded: { type: 'boolean' }, status: { enum: ['set_aside', 'sent', 'short', 'cancelled'] }, items: items({ ...sold, left: { type: 'number', minimum: 0 } }) } },
  summary: (args, { db }) => saleSummary(db, args as unknown as ElsewhereSale),
  async run(args, ctx) {
   const actor = await businessActor(door, ctx, tool)
   authorizeCommand(actor, 'shipment.approve')
   try {
    const connected = env.RER_DEMO === '1' ? env : await withConnections(env)
    return { result: await sellElsewhere(connected, { place: String(args.place), reference: String(args.reference), items: args.items as ElsewhereSale['items'], sent: args.sent === true }) }
   } catch (error) { commerceRefusal(error) }
  },
 })
}
