import { createServerFn } from '@tanstack/react-start'
import { setResponseHeader } from '@tanstack/react-start/server'
import { isPolicySlug } from './policy-content'

export const storefrontPolicy = createServerFn({ method: 'GET' })
 .validator((slug: string) => isPolicySlug(slug) ? slug : null)
 .handler(async ({ data: slug }) => {
  setResponseHeader('cache-control', 'no-store')
  if (!slug) return null
  const { readStorefrontPolicy } = await import('./policy-page.server')
  return readStorefrontPolicy(slug)
 })
