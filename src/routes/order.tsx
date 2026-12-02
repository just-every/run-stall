import { createFileRoute } from '@tanstack/react-router'
import { titled } from '../stall/brand'
import { OrderReturn } from '../stall/ui/order-return'
import { storeStyles } from '../stall/ui/styles'
export const Route = createFileRoute('/order')({ head: () => ({ meta: [{ title: titled('Order') }], links: storeStyles }), component: OrderReturn })
