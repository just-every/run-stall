import type { Bindings } from '../auth.server'
import { handleOf } from './listing-checks'
import { listingState } from './listing'
import { products } from './store'
import { contactProductHandle, contactProductPath } from './shop-paths'

export async function publishedProduct(db: D1Database, handle: string) {
 return (await products(db)).find(product => listingState(product.value) === 'published' && handleOf(product.value) === handle)
}

/** An unknown or unpublished product handle is a real 404 document, not a 200 page that says so. */
export async function unknownProductPage(request: Request, env: Bindings): Promise<boolean> {
 if (request.method !== 'GET') return false
 const path = new URL(request.url).pathname.replace(/\/$/, '')
 const match = /^\/shop\/([^/]+)$/.exec(path)
 if (!match && path !== contactProductPath) return false
 let handle: string
 try { handle = match ? decodeURIComponent(match[1]) : contactProductHandle } catch { return true }
 if (match && handle === contactProductHandle) return false
 return !(await publishedProduct(env.DB, handle).catch(() => undefined))
}
