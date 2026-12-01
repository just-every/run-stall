import { collections } from './collections'
import { merchandising, type MenuItem } from './merchandising'
import { handleOf } from './listing-checks'
import { listingState } from './listing'
import { isPolicySlug, policyPath, policySlugs } from './policy-content'
import { publishedPolicy } from './shop-pages'
import { products } from './store'

export type Link = { label: string; href: string; children?: Link[] }
/** Menus as links shoppers can follow: a destination that is no longer published is left out, not shown broken. */
export async function menuLinks(db: D1Database, origin: string): Promise<{ main: Link[]; footer: Link[] }> {
 const now = Date.now()
 const [{ value }, lists, listed, policies] = await Promise.all([
  merchandising(db), collections(db), products(db),
  Promise.all(policySlugs.map(async slug => ({ slug, page: await publishedPolicy(db, slug, now) }))),
 ])
 const open = new Set(lists.filter(entry => entry.value.published).map(entry => entry.id)), live = new Set(listed.filter(product => listingState(product.value) === 'published').map(product => handleOf(product.value)))
 const livePolicies = new Set(policies.filter(({ page }) => page).map(({ slug }) => slug))
 const policySlugInLink = (href: string) => {
  try {
   const url = new URL(href, origin)
   if (url.origin !== origin) return
   const match = /^\/shop\/pages\/([^/]+)\/?$/i.exec(url.pathname)
   if (match) return decodeURIComponent(match[1])
  } catch { /* Unrecognized paths keep the generic link behavior. */ }
 }
 const link = (item: MenuItem): Link | null => {
  const href = item.to.type === 'link' ? item.to.href : item.to.type === 'collection' ? open.has(item.to.handle) ? `/shop?collection=${encodeURIComponent(item.to.handle)}` : null : live.has(item.to.handle) ? `/shop/${item.to.handle}` : null
  const slug = href && policySlugInLink(href)
  if (slug && !(isPolicySlug(slug) && livePolicies.has(slug))) return null
  const children = item.children?.map(link).filter((child): child is Link => !!child)
  return href ? { label: item.label, href, ...(children?.length ? { children } : {}) } : null
 }
 const build = (items: MenuItem[]) => items.map(link).filter((entry): entry is Link => !!entry)
 const footer = build(value.menus.footer)
 const configuredPolicies = new Set(footer.flatMap(item => [item, ...(item.children ?? [])]).map(item => policySlugInLink(item.href)))
 for (const { slug, page } of policies) {
  if (page && !configuredPolicies.has(slug)) footer.push({ label: page.title, href: policyPath(slug) })
 }
 return { main: build(value.menus.main), footer }
}
