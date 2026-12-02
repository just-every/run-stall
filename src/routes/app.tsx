import { createFileRoute } from '@tanstack/react-router'
import { ShopDesk } from '../stall/ui/app'
import { deskStyles } from '../stall/ui/styles'
import { shopTitle } from '../stall/storefront-brand'
export const Route = createFileRoute('/app')({ head: () => ({ meta: [{ title: shopTitle('Shop desk') }], links: deskStyles }), component: ShopDesk })
