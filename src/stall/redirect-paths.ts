import { sha256 } from '../modules/import-kit/src/d1/index'
import { contactProductPath } from './shop-paths'

const reserved = new Set([
 'api', 'app', 'assets', 'auth', 'brand', 'docs', 'exports', 'fonts', 'health', 'order', 'setup',
 'signin', 'site', 'stall', 'apple-touch-icon.png', 'favicon.ico', 'rer-theme.css', 'robots.txt', 'sitemap.xml',
])

/** A handle from another shop, written the way Stall addresses need it. The same source always gives the same handle. */
export function legacyHandle(source: string): string {
 const handle = source.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-/, '').slice(0, 80).replace(/-$/, '')
 return handle || `product-${sha256(source).slice(0, 12)}`
}

export const collectionPath = (handle: string) => `/shop?collection=${handle}`
/** Squarespace keeps a product at /<store page>/p/<slug>. The store page is often called shop. */
const squarespaceProduct = /^\/[^/]+\/p\/([^/]+)$/
/** What a product or collection address of Shopify, WooCommerce or Squarespace pointed at, from a canonical path. */
export function legacyPath(path: string): { kind: 'product' | 'collection'; name: string } | null {
 // A WooCommerce category address names its parents first: /product-category/bags/panniers.
 const collection = /^\/collections(?:\/([^/]+))?$/.exec(path) ?? /^\/product-category(?:\/[^/]+)*?\/([^/]+)$/.exec(path)
 const product = collection ? null : /^(?:(?:\/collections\/[^/]+)?\/products|\/product)\/([^/]+)$/.exec(path) ?? squarespaceProduct.exec(path)
 return product ? { kind: 'product', name: decodeURIComponent(product[1]) } : collection ? { kind: 'collection', name: decodeURIComponent(collection[1] ?? 'all') } : null
}

/** Canonical local pathname, with no URL authority, query, fragment or ambiguous segments. */
export function redirectPath(value: string): string | null {
 if (value.length > 300 || !value.startsWith('/') || /[\\?#\s]/u.test(value)) return null
 const segments = value.replace(/\/$/, '').slice(1).split('/')
 try {
  const decoded = segments.map(decodeURIComponent)
  if (decoded.some(segment => !segment || segment === '.' || segment === '..' || /[/\\%?#\s\u0000-\u001f\u007f]/u.test(segment))) return null
  const path = '/' + decoded.map(encodeURIComponent).join('/')
  return path.length <= 300 ? path : null
 } catch { return null }
}

export function productRedirectHandle(path: string): string | undefined {
 if (path === contactProductPath) return 'contact'
 return /^\/shop\/([a-z0-9]+(?:-[a-z0-9]+)*)$/.exec(path)?.[1]
}

export function reservedRedirectSource(path: string): boolean {
 const segment = decodeURIComponent(path.split('/')[1]).toLowerCase()
 return reserved.has(segment) || segment.startsWith('.') || segment.startsWith('_') ||
  (segment === 'shop' && (path === '/shop/contact' || path === contactProductPath || !(productRedirectHandle(path) || squarespaceProduct.test(path))))
}
