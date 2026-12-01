import type { Bindings } from '../auth.server'
import { publishedCollections } from './collections'
import { handleOf } from './listing-checks'
import { publishedProducts } from './shop-pages'
import { collectionUrl, productUrl, storefrontOrigin } from './storefront-urls'

const sitemapPath = '/sitemap.xml'
const xmlText = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&apos;')

export async function storefrontCrawlResponse(request: Request, env: Bindings): Promise<Response | null> {
 const { pathname } = new URL(request.url)
 if (pathname !== sitemapPath && pathname !== '/robots.txt') return null
 if (request.method !== 'GET' && request.method !== 'HEAD') return null
 const reply = (body: string, type: string, status = 200) => new Response(request.method === 'HEAD' ? null : body, {
  status, headers: { 'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-store' },
 })
 const origin = storefrontOrigin(env.AUTH_ORIGIN)
 if (!origin) return reply('Storefront origin is unavailable.', 'text/plain', 503)
 if (pathname === '/robots.txt') return reply(`User-agent: *\nDisallow:\nSitemap: ${origin}${sitemapPath}\n`, 'text/plain')

 const [products, collections] = await Promise.all([publishedProducts(env.DB), publishedCollections(env.DB)])
 const urls = new Set([
  ...products.map(({ value }) => productUrl(origin, handleOf(value))),
  ...collections.map(({ value }) => collectionUrl(origin, value.handle)),
 ])
 const entries = [...urls].map(url => `  <url><loc>${xmlText(url)}</loc></url>`)
 return reply(['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">', ...entries, '</urlset>', ''].join('\n'), 'application/xml')
}
