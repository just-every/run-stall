import { storefrontTheme } from '../stall/theme-loader'
import { createFileRoute } from '@tanstack/react-router'
import { Shop } from '../stall/ui/shop'
import { storeStyles } from '../stall/ui/styles'
import { shopTitle } from '../stall/storefront-brand'
export const Route = createFileRoute('/shop')({
  loader: () => storefrontTheme(),
  headers: () => ({ 'cache-control': 'no-store', 'referrer-policy': 'same-origin' }),
  head: () => ({ meta: [{ title: shopTitle('Shop') }], links: storeStyles }),
  component: Shop,
})
