import type { Bindings } from '../auth.server'
import { checkListingIdentity } from './listing-checks'
import { fail, text, type Product } from './model'
import { productFields, unpublishedProduct } from './products'

export async function applyFirstRun({DB: db}: Bindings, content: Record<string, unknown>) {
 const input = content.products
 if (input === undefined || (Array.isArray(input) && !input.length)) return
 if (await db.prepare('SELECT 1 FROM st_products LIMIT 1').first()) return
 if (!Array.isArray(input) || input.length > 50) fail('INPUT', 'Give a list of at most 50 product drafts.', 400)

 const products: Product[] = []
 for (const entry of input) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) fail('INPUT', 'Each product draft must be an object.', 400)
  const sku = text(entry.sku, 'Pier SKU', 100)
  if (sku !== entry.sku || products.some(product => product.id === sku)) fail('INPUT', 'Give each draft one exact, unique Pier SKU.', 400)
  const draft = {sku, ...productFields({...entry, description: entry.description ?? ''}), active: true}
  checkListingIdentity(draft, products)
  products.push({id: sku, revision: crypto.randomUUID(), value: unpublishedProduct(draft)})
 }

 // The stock check runs at the existing publication door. Here the exact SKU is kept on an inactive listing.
 const audit = products.map(product => ({id: crypto.randomUUID(), sku: product.id}))
 await db.batch([
  db.prepare(`INSERT INTO st_products (id,value_json,revision)
   SELECT value->>'id',value->'value',value->>'revision' FROM json_each(?)
   WHERE NOT EXISTS (SELECT 1 FROM st_products)`).bind(JSON.stringify(products)),
  db.prepare(`INSERT INTO st_audit (id,subject,actor,action,at)
   SELECT value->>'id',value->>'sku','installer','product.prepared',? FROM json_each(?) WHERE changes()>0`)
   .bind(new Date().toISOString(), JSON.stringify(audit)),
 ])
}
