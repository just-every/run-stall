import { createFileRoute } from '@tanstack/react-router'
import { OrderReturn } from '../stall/ui/order-return'
import { storeStyles } from '../stall/ui/styles'
import { shopTitle } from '../stall/storefront-brand'
export const Route = createFileRoute('/order')({ head: () => ({ meta: [{ title: shopTitle('Order') }], links: storeStyles }), component: OrderReturn })
