import { contactProductPath } from './shop-paths'

const reserved = new Set([
 'api', 'app', 'assets', 'auth', 'brand', 'docs', 'exports', 'fonts', 'health', 'order', 'setup',
 'signin', 'site', 'stall', 'apple-touch-icon.png', 'favicon.ico', 'rer-theme.css', 'robots.txt', 'sitemap.xml',
])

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
  (segment === 'shop' && (path === '/shop/contact' || path === contactProductPath || !productRedirectHandle(path)))
}
