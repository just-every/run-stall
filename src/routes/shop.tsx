import { createFileRoute } from '@tanstack/react-router'
import { titled } from '../stall/brand'
import { Shop } from '../stall/ui/shop'
import { storeStyles } from '../stall/ui/styles'
export const Route = createFileRoute('/shop')({ head: () => ({ meta: [{ title: titled('Shop') }], links: storeStyles }), component: Shop })
