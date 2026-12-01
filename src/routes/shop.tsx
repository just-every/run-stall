import { storefrontTheme } from '../stall/theme-loader'
import { createFileRoute } from '@tanstack/react-router'
import { Shop } from '../stall/ui/shop'
import { storeStyles } from '../stall/ui/styles'
export const Route = createFileRoute('/shop')({
  loader: () => storefrontTheme(),
  headers: () => ({ 'cache-control': 'no-store', 'referrer-policy': 'same-origin' }),
  head: () => ({ meta: [{ title: 'Shop · Stall' }], links: storeStyles }),
  component: Shop,
})
