import { createFileRoute } from '@tanstack/react-router'
import { Contact } from '../stall/ui/contact'
import { storeStyles } from '../stall/ui/styles'

export const Route = createFileRoute('/shop_/contact')({ head: () => ({ meta: [{ title: 'Contact the shop · Stall' }], links: storeStyles }), component: Contact })
