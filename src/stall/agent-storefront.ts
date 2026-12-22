import { currencyCode } from './market'
import surface from '../../agent-surface.json'
import type { Bindings } from '../auth.server'
import { defineTool, type ToolDefinition } from '../modules/agent-door/index.ts'
import { businessActor, commerceRefusal, type BusinessDoor } from './agent-authority'
import { bankTransferAvailable } from './bank-transfer'
import { collectionCommand, publishedMembership, type Collection } from './collections'
import { connectionDetails, withConnections } from './connections'
import { authorizeCommand } from './permissions'
import { pierConfigured } from './pier'
import { configureShipping, simpleFlatCents } from './shipping-charge'
import { shippingProfiles } from './shipping-profiles'
import { paymentsReady } from './stripe'
import { refreshStorefront, themeEditorState } from './theme.server'

const handle = { type: 'string', pattern: '^[a-z0-9]+(-[a-z0-9]+)*$', minLength: 1, maxLength: 80 }
const revision = { type: 'string', format: 'uuid' }
const publishedId = { anyOf: [revision, { const: 'original' }] }
const copy = { heroTitle: { type: 'string', minLength: 1, maxLength: 100 }, heroText: { type: 'string', maxLength: 300 } }
const curated = {
 handle, revision, title: { type: 'string', minLength: 1, maxLength: 120 }, description: { type: 'string', maxLength: 1000 },
 skus: { type: 'array', minItems: 1, maxItems: 500, items: { type: 'string', minLength: 1, maxLength: 100 } },
}
const shippingCents = { type: 'integer', minimum: 0, maximum: 99999999 }
const shippingRevision = { anyOf: [revision, { const: 'unsaved' }] }
const flag = { type: 'boolean' }
const selling = {
 type: 'object' as const, additionalProperties: false,
 required: ['pierConnected', 'cardPayments', 'bankTransfer', 'shippingCents', 'shippingRevision'],
 properties: { pierConnected: flag, cardPayments: { enum: ['off', 'test', 'live'] }, bankTransfer: flag,
  shippingCents: { anyOf: [shippingCents, { type: 'null' }] }, shippingRevision },
}
const target: ToolDefinition['target'] = () => ({ kind: 'storefront', id: 'shop' })
const publish: ToolDefinition['classify'] = () => [{ class: 'external', facts: { measure: 1, counterparty: 'public' } }]
const refresh = surface.tools.find(t => t.name === 'stall.storefront.refresh')!
const shipping = surface.tools.find(t => t.name === 'stall.shipping.set')!
const collection = surface.tools.find(t => t.name === 'stall.collection.save')!

/** What a shopper needs before they can buy, without any credential or provider call. */
async function sellingState(env: Bindings) {
 const connected = env.RER_DEMO === '1' ? env : await withConnections(env)
 const [general] = await shippingProfiles(env.DB)
 const { stripe } = await connectionDetails(env, connected)
 return { pierConnected: pierConfigured(connected), cardPayments: paymentsReady(connected) && stripe.mode || 'off',
  bankTransfer: await bankTransferAvailable(env), shippingCents: simpleFlatCents(general.value), shippingRevision: general.revision }
}

export function storefrontTools(env: Bindings, door: BusinessDoor) {
 return [
  defineTool({
   ...surface.tools.find(t => t.name === 'stall.storefront.inspect')!, classes: ['standard'], target, untrusted: true,
   classify: () => [{ class: 'standard', facts: { measure: 1 } }],
   inputSchema: { type: 'object', additionalProperties: false, properties: { handle } },
   outputSchema: { type: 'object', additionalProperties: false, required: ['publishedId', 'hasDraft', 'heroTitle', 'heroText', 'selling'],
    properties: { publishedId, hasDraft: { type: 'boolean' }, ...copy, collection: { type: 'object' }, selling } },
   async run({ handle }, { db }) {
    const { published, draft } = await themeEditorState(db)
    const { heroTitle, heroText } = published.theme
    const row = typeof handle === 'string' && await db.prepare('SELECT revision,value_json FROM st_collections WHERE id=?').bind(handle)
     .first<{ revision: string; value_json: string }>()
    const value: Collection | undefined = row ? JSON.parse(row.value_json) : undefined
    return { result: { publishedId: published.id, heroTitle, heroText, hasDraft: !!draft, selling: await sellingState(env),
     ...(row && value?.published && value.kind === 'manual' &&
      await publishedMembership(db, value.skus ?? []).first('visible')
      ? { collection: { revision: row.revision, handle: value.handle, title: value.title, description: value.description, skus: value.skus ?? [], ...(value.sort ? { sort: value.sort } : {}) } } : {}) } }
   },
  }),
  defineTool({
   ...refresh, classes: ['external'], target, classify: publish,
   inputSchema: { type: 'object', additionalProperties: false, required: ['publishedId', 'heroTitle', 'heroText'], properties: { publishedId, ...copy } },
   outputSchema: { type: 'object', additionalProperties: false, required: ['publishedId'], properties: { publishedId: revision } },
   summary: args => ({ target: { id: String(args.publishedId) }, items: [String(args.heroTitle), String(args.heroText)] }),
   async run(args, ctx) {
    const actor = await businessActor(door, ctx, refresh)
    try {
     return { result: await refreshStorefront(ctx.db, actor, args) }
    } catch (error) { commerceRefusal(error) }
   },
  }),
  defineTool({
   ...shipping, classes: ['external'], classify: publish,
   target: () => ({ kind: 'storefront', id: 'shop' }),
   inputSchema: { type: 'object', additionalProperties: false, required: ['revision', 'shippingCents'],
    properties: { revision: shippingRevision, shippingCents } },
   outputSchema: { type: 'object', additionalProperties: false, required: ['shippingCents', 'revision'], properties: { shippingCents, revision } },
   summary: args => ({ target: { id: 'shop' }, items: ['Set the general flat domestic shipping charge'],
    amount: { value: Number(args.shippingCents) / 100, currency: currencyCode } }),
   async run(args, ctx) {
    const actor = await businessActor(door, ctx, shipping)
    authorizeCommand(actor, 'shipping.configure')
    try {
     return { result: await configureShipping(env, actor, args) }
    } catch (error) { commerceRefusal(error) }
   },
  }),
  defineTool({
   ...collection, classes: ['external'], classify: publish,
   target: args => ({ kind: 'collection', id: String(args.handle) }),
   inputSchema: { type: 'object', additionalProperties: false, required: ['handle', 'title', 'description', 'skus'], properties: curated },
   outputSchema: { type: 'object', additionalProperties: false, required: ['handle', 'revision'], properties: { handle, revision } },
   summary: args => ({ target: { id: String(args.handle), name: String(args.title) },
    items: [args.revision ? 'Update revision ' + args.revision : 'Create public collection', String(args.description), ...(args.skus as string[])] }),
   async run(args, ctx) {
    const actor = await businessActor(door, ctx, collection)
    authorizeCommand(actor, 'collection.save')
    try {
     const result = await collectionCommand(env, actor, 'collection.save', { ...args, kind: 'manual', published: true })
     return { result: { handle: result.id, revision: result.revision } }
    } catch (error) { commerceRefusal(error) }
   },
  }),
 ]
}
