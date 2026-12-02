import { storefrontTheme } from './theme-loader'
import { shopTitle } from './storefront-brand'
import { createServerFn } from '@tanstack/react-start'
import { storeStyles } from './ui/styles'

/** A public projection: unpublished revisions never enter document metadata. */
export const productSeo = createServerFn({ method: 'GET' })
 .validator((handle: string) => typeof handle === 'string' && handle.length <= 100 ? handle : '')
 .handler(async ({ data }) => {
  const { publicProductSeo } = await import('./product-seo.server')
  return publicProductSeo(data)
 })

export const productLinkedFromContact = createServerFn({ method: 'GET' }).handler(async () => {
 const { contactProductName } = await import('./product-seo.server')
 return contactProductName()
})

export function productHead({ loaderData }: { loaderData?: Awaited<ReturnType<typeof productSeo>> }) {
 return {
  meta: [{ title: loaderData?.title ?? shopTitle('Product') }, ...(loaderData?.description ? [{ name: 'description', content: loaderData.description }] : [])],
  scripts: loaderData?.structuredData ? [{ type: 'application/ld+json', children: JSON.stringify(loaderData.structuredData).replace(/</g, '\\u003c') }] : [],
  links: storeStyles,
 }
}

export async function productPageData(handle: string) {
 const [seo, theme] = await Promise.all([productSeo({ data: handle }), storefrontTheme()])
 return { ...seo, theme }
}
