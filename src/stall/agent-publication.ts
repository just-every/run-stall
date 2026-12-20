import surface from '../../agent-surface.json'
import type { Bindings } from '../auth.server'
import { defineTool, ToolRefusal, type ToolDefinition } from '../modules/agent-door/index.ts'
import { withConnections } from './connections'
import { listingState } from './listing'
import { Problem, type Actor, type ProductValue } from './model'
import { authorizeCommand } from './permissions'
import { productCommand, readyForPublication } from './products'

const sku = { type: 'string', minLength: 1, maxLength: 100, pattern: '^\\S(?:.*\\S)?$' }
const revision = { type: 'string', format: 'uuid' }
const target: ToolDefinition['target'] = args => ({ kind: 'product', id: String(args.sku) })
const publication = surface.tools.find(tool => tool.name === 'stall.catalog.publish')!

export function publicationTools(env: Bindings) {
 return [
  defineTool({
   ...surface.tools.find(tool => tool.name === 'stall.catalog.inspect')!,
   classes: ['standard'], classify: () => [{ class: 'standard', facts: { measure: 1 } }], target, untrusted: true,
   inputSchema: { type: 'object', additionalProperties: false, required: ['sku'], properties: { sku } },
   outputSchema: {
    type: 'object', additionalProperties: false, required: ['sku', 'revision', 'ready', 'status', 'draft', 'publishedRevision'],
    properties: { sku, revision, ready: { type: 'boolean' }, status: { enum: ['draft', 'archived', 'scheduled', 'published'] },
     draft: { anyOf: [{ type: 'object' }, { type: 'null' }] }, publishedRevision: { anyOf: [{ type: 'string' }, { type: 'null' }] } },
   },
   async run({ sku }, { db }) {
    const row = await db.prepare('SELECT id,value_json,revision FROM st_products WHERE id=?').bind(sku)
     .first<{ id: string; value_json: string; revision: string }>()
    if (!row) throw new ToolRefusal('not_found', 'No product matches this SKU.')
    const value: ProductValue = JSON.parse(row.value_json)
    const status = listingState(value)
    return { result: { sku, revision: row.revision, status, draft: value.draft ?? null,
     ready: await readyForPublication(db, { ...row, value }),
     publishedRevision: status === 'published' ? value.approval!.revision : null } }
   },
  }),
  defineTool({
   ...publication, classes: ['external'], target,
   classify: () => [{ class: 'external', facts: { measure: 1, counterparty: 'public' } }],
   inputSchema: { type: 'object', additionalProperties: false, required: ['sku', 'revision'], properties: { sku, revision } },
   outputSchema: { type: 'object', additionalProperties: false, required: ['sku', 'publishedRevision', 'revision', 'status'],
    properties: { sku, publishedRevision: revision, revision, status: { const: 'published' } } },
   summary: args => ({ target: { id: String(args.sku) }, items: ['Publish draft ' + args.revision + ' on the public storefront'] }),
   async run(args, ctx) {
    const { db, person, agent, consent } = ctx
    if (!consent || ctx.door !== 'mcp' || !ctx.scopes.includes(publication.scope))
     throw new ToolRefusal('insufficient_scope', 'Publication requires explicit Business consent.')
    // The door persists the decision before execution, including for held calls.
    // A retrospective review is insufficient for a public listing.
    const decision = await db.prepare(`SELECT json_extract(row,'$.revision') AS revision, json_extract(envelope,'$.seq') AS seq,
     json_extract(row,'$.decision') AS disposition, json_array_length(row,'$.ignored_arguments') AS extras
     FROM agent_door_audit a JOIN agent_door_state d ON d.id=1 JOIN bs_settings b ON b.singleton=1
     WHERE a.id=? AND a.agent=? AND json_extract(row,'$.tool')=?
     AND json_extract(b.document,'$.business')=json_extract(d.envelope,'$.business')`)
     .bind(ctx.operationId, agent.id, publication.name).first<{ revision: number; seq: number; disposition: string; extras: number }>()
    if (!decision?.revision || !(decision.disposition === 'autonomous' || (decision.disposition === 'approval' && ctx.approvers.length)))
     throw new ToolRefusal('person_required', 'Have a person review and publish this revision in Stall.')
    if (decision.extras) throw new ToolRefusal('invalid_arguments', 'Supply only SKU, revision and idempotency key.')
    const sponsor = await db.prepare("SELECT version FROM oa_operators WHERE id=? AND role='owner' AND status='active'")
     .bind(person.id).first<{ version: number }>()
    if (!sponsor) throw new ToolRefusal('sponsor_unavailable', 'The sponsoring owner is no longer available.')
    const actor: Actor = { id: person.id, role: person.role, email: person.email, version: sponsor.version,
     agent: true, grantId: agent.id, businessConsent: consent }
    authorizeCommand(actor, 'product.approve')
    try {
     const connected = env.RER_DEMO === '1' ? env : await withConnections(env)
     const product = await productCommand(connected, actor, 'product.approve', args, decision)
     return { result: { sku: product.id, publishedRevision: args.revision, revision: product.revision, status: 'published' } }
    } catch (error) {
     if (error instanceof Problem) throw new ToolRefusal(error.code.toLowerCase(), error.message)
     if (error instanceof Error && error.message.includes('CHECK constraint failed'))
      throw new ToolRefusal('changed', 'Draft or authority changed during publication. Inspect again.')
     throw error
    }
   },
  }),
 ]
}
