import type { Bindings } from '../auth.server'
import { handleOf } from './listing-checks'
import { listingState } from './listing'
import { products } from './store'
import { contactProductHandle, contactProductPath, productPath } from './shop-paths'
import type { ProductValue } from './model'
import { collectionPath, legacyHandle, legacyPath, productRedirectHandle, redirectPath, reservedRedirectSource } from './redirect-paths'
import { collections } from './collections'

const moved = (location: string) => new Response(null, { status: 301, headers: { location, 'cache-control': 'no-store' } })
async function collectionRedirect(db: D1Database, handle: string) {
 if (handle === 'all') return moved('/shop')
 const found = (await collections(db)).find(row => row.value.published && row.id === handle)
 return found ? moved(collectionPath(found.id)) : null
}

/**
 * The bare address of a shop with something to sell is its shop. Before the first
 * product is published it stays the Lobby, and a shop on this computer keeps it
 * for the local owner entry.
 */
export async function shopFront(request: Request, env: Bindings): Promise<Response | null> {
 const url = new URL(request.url)
 if (url.pathname !== '/' || !['GET', 'HEAD'].includes(request.method) || env.AUTH_LOCAL === 'true' || env.RER_DEMO === '1' || url.origin !== env.AUTH_ORIGIN) return null
 // When the store cannot be read, the Lobby is the page that says so.
 if (!(await products(env.DB).catch(() => [])).some(row => listingState(row.value) === 'published')) return null
 return new Response(null, { status: 302, headers: { location: '/shop' + url.search, 'cache-control': 'no-store' } })
}

/** Legacy links lead straight to the current, published product or collection. A saved redirect decides first. */
export async function shopRedirect(request: Request, env: Bindings): Promise<Response | null> {
 if (request.method !== 'GET' && request.method !== 'HEAD') return null
 const source = redirectPath(new URL(request.url).pathname)
 if (!source || reservedRedirectSource(source)) return null
 const target = await env.DB.prepare(`SELECT r.product_id AS saved,p.value_json FROM st_shop_redirects r
  LEFT JOIN st_products p ON p.id=r.product_id WHERE r.from_path=?`).bind(source).first<{ saved: string; value_json: string | null }>()
 // Without a saved row, a product or collection address from the old shop finds the same handle here.
 if (!target) {
  const old = legacyPath(source)
  if (!old) return null
  if (old.kind === 'collection') return collectionRedirect(env.DB, old.name === 'all' ? 'all' : legacyHandle(old.name))
  const product = await publishedProduct(env.DB, legacyHandle(old.name))
  return product ? moved(productPath(handleOf(product.value))) : null
 }
 if (!target.value_json) return target.saved.startsWith('/shop') ? collectionRedirect(env.DB, target.saved === '/shop' ? 'all' : target.saved.slice(collectionPath('').length)) : null
 const product: ProductValue = JSON.parse(target.value_json)
 if (listingState(product) !== 'published') return null
 const handle = handleOf(product)
 const destination = productPath(handle)
 if (productRedirectHandle(destination) !== handle || destination === source) return null
 const sourceHandle = productRedirectHandle(source)
 if (sourceHandle && (await products(env.DB)).some(row =>
  listingState(row.value) === 'published' && handleOf(row.value) === sourceHandle)) return null
 return moved(destination)
}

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
