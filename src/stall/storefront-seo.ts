import { createServerFn } from '@tanstack/react-start'

/** A public projection: unpublished revisions never enter document metadata. */
export const productSeo = createServerFn({ method: 'GET' })
 .validator((handle: string) => typeof handle === 'string' && handle.length <= 100 ? handle : '')
 .handler(async ({ data }) => {
  const { publicProductSeo } = await import('./storefront-seo.server')
  return publicProductSeo(data)
 })

export const collectionCanonical = createServerFn({ method: 'GET' })
 .validator((handle: string) => typeof handle === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(handle) && handle.length <= 80 ? handle : '')
 .handler(async ({ data }) => {
  const { publicCollectionCanonical } = await import('./storefront-seo.server')
  return publicCollectionCanonical(data)
 })
