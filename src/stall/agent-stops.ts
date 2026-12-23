import surface from '../../agent-surface.json'
import type { Bindings } from '../auth.server'
import { defineTool, ToolRefusal, type ToolContext, type ToolDefinition } from '../modules/agent-door/index.ts'
import { audit, commit, live, personalAgentById } from './access'
import { businessActor, commerceRefusal, type BusinessDoor } from './agent-authority'
import { readStops, STOP_CALLS } from './customers/company-stops'
import { addStops, stopsSince, tellForErased } from './customers/stops'
import { fail, type Actor } from './model'
import { personalAgentPrefix } from './personal-grants'

const read = surface.tools.find(tool => tool.name === 'stall.stops.read')!
const take = surface.tools.find(tool => tool.name === 'stall.stops.take')!
const classify: ToolDefinition['classify'] = () => [{ class: 'standard', facts: { measure: 1 } }]

/** A shop without a Business has the owner's personal credential for this. */
async function carrier(env: Bindings, door: BusinessDoor, ctx: ToolContext, tool: typeof read): Promise<Actor> {
 if (!ctx.agent.id.startsWith(personalAgentPrefix)) return businessActor(door, ctx, tool)
 const grant = await personalAgentById(env.DB, ctx.agent.id.slice(personalAgentPrefix.length), ctx.person.id)
 if (!grant) throw new ToolRefusal('insufficient_scope', 'Use a current credential.')
 return { ...grant, agent: true }
}

export function stopTools(env: Bindings, door: BusinessDoor) {
 return [
  defineTool({
   ...read, classes: ['standard'], classify, untrusted: true, inputSchema: STOP_CALLS.read.input as ToolDefinition['inputSchema'], outputSchema: STOP_CALLS.read.output,
   async run({ since }, ctx) {
    const actor = await carrier(env, door, ctx, read)
    try {
     await live(env, actor)
     return { result: await stopsSince(env, since as string | undefined) }
    } catch (error) { commerceRefusal(error) }
   },
  }),
  defineTool({
   ...take, classes: ['standard'], classify, untrusted: true, inputSchema: STOP_CALLS.take.input as ToolDefinition['inputSchema'], outputSchema: STOP_CALLS.take.output,
   summary: ({ stops }) => ({ items: [`Send no marketing mail to ${(stops as unknown[]).length} people who said stop`] }),
   async run({ stops: rows, since }, ctx) {
    const actor = await carrier(env, door, ctx, take)
    const { stops, unreadable } = readStops(rows as unknown[], Date.now())
    const given = new Map(readStops(rows as unknown[], Infinity).stops.map(stop => [stop.email, stop.at]))
    try {
     await live(env, actor)
     if (!await tellForErased(env, stops)) fail('RELAY_UNAVAILABLE', 'The company’s mail relay did not answer, and one of these stops can only be kept there. Nothing was recorded. Repeat the call later with a new idempotency_key.', 503)
     const answer = await addStops(env, stops.map(stop => ({ ...stop, given: given.get(stop.email) })), 'stop', ctx.operationId, statements =>
      commit(env.DB, actor, stops.length ? [...statements, audit(env.DB, actor, ctx.operationId, 'customer.stops-taken')] : []))
     return { result: { ...answer, unreadable, ...(since === undefined ? {} : await stopsSince(env, since as string, stops.map(stop => stop.email))) } }
    } catch (error) { commerceRefusal(error) }
   },
  }),
 ]
}
