export const policySlugs = ['shipping', 'returns'] as const
export type PolicySlug = typeof policySlugs[number]
export const policyTitles: Record<PolicySlug, string> = { shipping: 'Shipping policy', returns: 'Returns policy' }
export const policyPath = (slug: PolicySlug) => `/shop/pages/${slug}`
export const isPolicySlug = (slug: unknown): slug is PolicySlug => slug === 'shipping' || slug === 'returns'

export const policyTitleLimit = 120
export const policyBodyLimit = 12000
export type PolicyContent = { title: string; body: string }
export type PolicyPublication = PolicyContent & { publishAt: number }
export type PolicyPage = {
 slug: PolicySlug
 draft: PolicyContent
 revision: string | null
 published: PolicyPublication | null
 scheduled: PolicyPublication | null
 checkedAt: number
}
