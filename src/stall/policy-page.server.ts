import { env } from 'cloudflare:workers'
import type { Bindings } from '../auth.server'
import type { PolicySlug } from './policy-content'
import { publishedPolicy } from './shop-pages'

export async function readStorefrontPolicy(slug: PolicySlug) {
 const page = await publishedPolicy((env as Bindings).DB, slug)
 return page && { title: page.title, body: page.body }
}
