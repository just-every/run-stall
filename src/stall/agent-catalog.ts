import surface from '../../agent-surface.json'
import { ToolRefusal, defineTool, type ToolDefinition } from '../modules/agent-door/index.ts'
import type { ProductValue } from './model'

type ProductRow = { id: string; value_json: string; revision: string }
const sku = { type: 'string', minLength: 1, maxLength: 100 } as const
const productSchema = {
 type: 'object',
 additionalProperties: false,
 required: ['sku', 'name', 'unitCents', 'revision', 'hasDraft'],
 properties: {
  sku, name: { type: 'string' }, unitCents: { type: 'integer' },
  revision: { type: 'string' }, hasDraft: { type: 'boolean' },
 },
} as const

function summarize(row: ProductRow) {
 const value: ProductValue = JSON.parse(row.value_json)
 const { name, unitCents } = value.draft ?? value
 return { sku: row.id, name, unitCents, revision: row.revision, hasDraft: Boolean(value.draft) }
}

export function catalogTools() {
 const list = surface.tools.find(tool => tool.name === 'stall.catalog.list')!
 const read = surface.tools.find(tool => tool.name === 'stall.catalog.read')!
 const classify: ToolDefinition['classify'] = () => [{ class: 'standard', facts: { measure: 1 } }]
 return [
  defineTool({
   ...list, classes: ['standard'], classify, untrusted: true,
   inputSchema: {
    type: 'object', additionalProperties: false,
    properties: { after: sku, limit: { type: 'integer', minimum: 1, maximum: 50 } },
   },
   outputSchema: {
    type: 'object', additionalProperties: false, required: ['products'],
    properties: { products: { type: 'array', items: productSchema }, nextCursor: sku },
   },
   async run(args, { db }) {
    const limit = Number(args.limit ?? 25)
    const { results } = await db.prepare('SELECT id,value_json,revision FROM st_products WHERE id>? ORDER BY id LIMIT ?')
     .bind(args.after ?? '', limit + 1).all<ProductRow>()
    const products = results.slice(0, limit).map(summarize)
    return { result: { products, ...(results.length > limit ? { nextCursor: products.at(-1)!.sku } : {}) } }
   },
  }),
  defineTool({
   ...read, classes: ['standard'], classify, untrusted: true,
   inputSchema: { type: 'object', additionalProperties: false, required: ['sku'], properties: { sku } },
   outputSchema: productSchema,
   target: args => ({ kind: 'product', id: String(args.sku) }),
   async run(args, { db }) {
    const row = await db.prepare('SELECT id,value_json,revision FROM st_products WHERE id=?').bind(args.sku).first<ProductRow>()
    if (!row) throw new ToolRefusal('not_found', 'No product matches this SKU.')
    return { result: summarize(row) }
   },
  }),
 ]
}
