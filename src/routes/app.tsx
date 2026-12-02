import { createFileRoute } from '@tanstack/react-router'
import { titled } from '../stall/brand'
import { ShopDesk } from '../stall/ui/app'
import { deskStyles } from '../stall/ui/styles'
export const Route = createFileRoute('/app')({ head: () => ({ meta: [{ title: titled('Shop desk') }], links: deskStyles }), component: ShopDesk })
