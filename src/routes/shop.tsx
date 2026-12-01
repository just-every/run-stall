import { createFileRoute } from '@tanstack/react-router'
import { Shop } from '../stall/ui/shop'
import { storeStyles } from '../stall/ui/styles'
import { shopTitle } from '../stall/storefront-brand'
export const Route = createFileRoute('/shop')({ head: () => ({ meta: [{ title: shopTitle('Shop') }], links: storeStyles }), component: Shop })
