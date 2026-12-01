import type { Bindings } from '../auth.server'
import { handleOf } from './listing-checks'
import { listingState } from './listing'
import { products } from './store'

export async function publishedProducts(db: D1Database) {
 const now = Date.now()
 return (await products(db)).filter(product => listingState(product.value, now) === 'published')
}

export async function publishedProduct(db: D1Database, handle: string) {
 return (await publishedProducts(db)).find(product => handleOf(product.value) === handle)
}

/** An unknown or unpublished product handle is a real 404 document, not a 200 page that says so. */
export async function unknownProductPage(request: Request, env: Bindings): Promise<boolean> {
 const match = request.method === 'GET' && /^\/shop\/([^/]+)\/?$/.exec(new URL(request.url).pathname)
 if (!match) return false
 let handle: string
 try { handle = decodeURIComponent(match[1]) } catch { return true }
 return !(await publishedProduct(env.DB, handle).catch(() => undefined))
}
