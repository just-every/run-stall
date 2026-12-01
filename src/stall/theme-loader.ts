import { createServerFn } from '@tanstack/react-start'
import type { Bindings } from '../auth.server'

/** Public storefront documents receive only the currently published theme. */
export const storefrontTheme = createServerFn({ method: 'GET' }).handler(async () => {
  const [{ env }, { publishedTheme }] = await Promise.all([import('cloudflare:workers'), import('./theme.server')])
  return publishedTheme((env as Bindings).DB)
})
