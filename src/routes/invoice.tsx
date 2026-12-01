import { createFileRoute } from '@tanstack/react-router'
import { InvoicePage } from '../stall/ui/invoice'
import { storeStyles } from '../stall/ui/styles'

export const Route = createFileRoute('/invoice')({
 head: () => ({ meta: [{ title: 'Invoice · Stall' }], links: storeStyles }),
 headers: () => ({ 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex, nofollow' }),
 component: InvoicePage,
})
