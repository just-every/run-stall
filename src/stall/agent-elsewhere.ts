import surface from '../../agent-surface.json'
import type { Bindings } from '../auth.server'
import { defineTool } from '../modules/agent-door/index.ts'
import { businessActor, commerceRefusal, type BusinessDoor } from './agent-authority'
import { withConnections } from './connections'
import { sellElsewhere, type ElsewhereSale } from './elsewhere'
import { authorizeCommand } from './permissions'

const words = (maxLength: number) => ({ type: 'string', minLength: 1, maxLength })
const sold = { sku: words(100), quantity: { type: 'integer', minimum: 1, maximum: 1000 } }
const items = (properties: Record<string, object>) => ({ type: 'array', minItems: 1, maxItems: 100, items: { type: 'object' as const, additionalProperties: false, required: Object.keys(properties), properties } })

export function elsewhereTool(env: Bindings, door: BusinessDoor) {
 const tool = surface.tools.find(entry => entry.name === 'stall.sale.elsewhere')!
 return defineTool({
  ...tool, classes: ['standard'], classify: () => [{ class: 'standard', facts: { measure: 1 } }],
  target: args => ({ kind: 'sale', id: `${args.place} ${args.reference}` }),
  inputSchema: { type: 'object', additionalProperties: false, required: ['place', 'reference', 'items'], properties: { place: words(40), reference: words(80), items: items(sold), sent: { type: 'boolean' } } },
  outputSchema: { type: 'object', additionalProperties: false, required: ['place', 'reference', 'alreadyRecorded', 'status', 'items'], properties: {
   place: words(40), reference: words(80), alreadyRecorded: { type: 'boolean' }, status: { enum: ['set_aside', 'sent', 'short', 'cancelled'] }, items: items({ ...sold, left: { type: 'number', minimum: 0 } }) } },
  summary: args => ({ target: { id: `${args.place} ${args.reference}` }, items: (args.items as ElsewhereSale['items']).map(item => `Take ${item.quantity} × ${item.sku} off the shelf`) }),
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
