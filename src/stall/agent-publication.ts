import { currencyCode } from './market'
import surface from '../../agent-surface.json'
import type { Bindings } from '../auth.server'
import { defineTool, ToolRefusal, type ToolContext, type ToolDefinition } from '../modules/agent-door/index.ts'
import { businessActor, commerceRefusal, type BusinessDoor } from './agent-authority'
import { withConnections } from './connections'
import { listingState } from './listing'
import type { ProductValue } from './model'
import { authorizeCommand } from './permissions'
import { productCommand, readyForPublication } from './products'

const sku = { type: 'string', minLength: 1, maxLength: 100, pattern: '^\\S(?:.*\\S)?$' }
// Records made here have a UUID. Move in and archives keep other revisions, so the exact text decides.
const revision = { type: 'string', minLength: 1, maxLength: 100, pattern: '^\\S+$' }
const target: ToolDefinition['target'] = args => ({ kind: 'product', id: String(args.sku) })
const publication = surface.tools.find(tool => tool.name === 'stall.catalog.publish')!
const refresh = surface.tools.find(tool => tool.name === 'stall.catalog.refresh')!
const prepare = surface.tools.find(tool => tool.name === 'stall.catalog.prepare')!

export function publicationTools(env: Bindings, door: BusinessDoor) {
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
   async run({ sku }, ctx) {
    const { db } = ctx
    const row = await db.prepare('SELECT id,value_json,revision FROM st_products WHERE id=?').bind(sku)
     .first<{ id: string; value_json: string; revision: string }>()
    if (!row) throw new ToolRefusal('not_found', 'No product matches this SKU.')
    const value: ProductValue = JSON.parse(row.value_json)
    const status = listingState(value)
    return { result: { sku, revision: row.revision, status, draft: value.draft ?? null,
     ready: await readyForPublication(db, { ...row, value }, ctx),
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
    const product = await writeCatalog(env, args, ctx, door, publication)
    return { result: { sku: product.id, publishedRevision: args.revision, revision: product.revision, status: 'published' } }
   },
  }),
  defineTool({
   ...refresh, classes: ['standard'], target,
   classify: () => [{ class: 'standard', facts: { measure: 1 } }],
   inputSchema: { type: 'object', additionalProperties: false, required: ['sku', 'revision', 'description'],
    properties: { sku, revision, description: { type: 'string', minLength: 1, maxLength: 4000 } } },
   outputSchema: { type: 'object', additionalProperties: false, required: ['sku', 'revision'], properties: { sku, revision } },
   summary: args => ({ target: { id: String(args.sku) }, items: ['Draft a replacement description for revision ' + args.revision] }),
   async run(args, ctx) {
    const product = await writeCatalog(env, args, ctx, door, refresh)
    return { result: { sku: product.id, revision: product.revision } }
   },
  }),
  defineTool({
   ...prepare, classes: ['standard'], target,
   classify: () => [{ class: 'standard', facts: { measure: 1 } }],
   inputSchema: { type: 'object', additionalProperties: false, required: ['sku', 'name', 'description', 'unitCents'],
    properties: { sku, revision, name: { type: 'string', minLength: 1, maxLength: 160 },
     description: { type: 'string', maxLength: 4000 }, unitCents: { type: 'integer', minimum: 1, maximum: 100000000 } } },
   outputSchema: { type: 'object', additionalProperties: false, required: ['sku', 'revision'], properties: { sku, revision } },
   summary: args => ({ target: { id: String(args.sku), name: String(args.name) },
    items: [args.revision ? 'Draft against ' + args.revision : 'Draft a new product', String(args.description)],
    amount: { value: Number(args.unitCents) / 100, currency: currencyCode } }),
   async run(args, ctx) {
    const product = await writeCatalog(env, args, ctx, door, prepare)
    return { result: { sku: product.id, revision: product.revision } }
   },
  }),
 ]
}

async function writeCatalog(env: Bindings, args: Record<string, unknown>, ctx: ToolContext, door: BusinessDoor, tool: typeof publication) {
 const actor = await businessActor(door, ctx, tool)
 if (tool !== prepare && !ctx.scopes.includes(publication.scope))
  throw new ToolRefusal('insufficient_scope', 'Publication requires explicit Business consent.')
 const command = tool === publication ? 'product.approve' : 'product.prepare'
 authorizeCommand(actor, command)
 try {
  const connected = tool !== publication || env.RER_DEMO === '1' ? env : await withConnections(env)
  return await productCommand(connected, actor, command, args, { tool: tool.name, operationId: ctx.operationId, scopes: ctx.scopes })
 } catch (error) { commerceRefusal(error) }
}
