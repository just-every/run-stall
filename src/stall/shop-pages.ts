import type { Bindings } from '../auth.server'
import { handleOf } from './listing-checks'
import { listingState } from './listing'
import { products } from './store'
import type { ProductValue } from './model'
import { productRedirectHandle, redirectPath, reservedRedirectSource } from './redirect-paths'

/** Legacy links always lead straight to the current, published product URL. */
export async function shopRedirect(request: Request, env: Bindings): Promise<Response | null> {
 if (request.method !== 'GET' && request.method !== 'HEAD') return null
 const source = redirectPath(new URL(request.url).pathname)
 if (!source || reservedRedirectSource(source)) return null
 const target = await env.DB.prepare(`SELECT p.value_json FROM st_shop_redirects r
  JOIN st_products p ON p.id=r.product_id WHERE r.from_path=?`).bind(source).first<{ value_json: string }>()
 if (!target) return null
 const product: ProductValue = JSON.parse(target.value_json)
 if (listingState(product) !== 'published') return null
 const handle = handleOf(product)
 const destination = '/shop/' + handle
 if (productRedirectHandle(destination) !== handle || destination === source) return null
 const sourceHandle = productRedirectHandle(source)
 if (sourceHandle && (await products(env.DB)).some(row =>
  listingState(row.value) === 'published' && handleOf(row.value) === sourceHandle)) return null
 return new Response(null, { status: 301, headers: { location: destination, 'cache-control': 'no-store' } })
}

/** An unknown or unpublished product handle is a real 404 document, not a 200 page that says so. */
export async function unknownProductPage(request: Request, env: Bindings): Promise<boolean> {
 const match = request.method === 'GET' && /^\/shop\/([^/]+)\/?$/.exec(new URL(request.url).pathname)
 if (!match) return false
 let handle: string
 try { handle = decodeURIComponent(match[1]) } catch { return true }
 return !(await products(env.DB).catch(() => [])).some(product => listingState(product.value) === 'published' && handleOf(product.value) === handle)
}
