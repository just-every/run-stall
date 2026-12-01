import { createFileRoute } from '@tanstack/react-router'
import { InvoicePage } from '../stall/ui/invoice'
import { storeStyles } from '../stall/ui/styles'

export const Route = createFileRoute('/invoice')({
 head: () => ({ meta: [{ title: 'Invoice · Stall' }, { name: 'robots', content: 'noindex, nofollow' }, { name: 'referrer', content: 'no-referrer' }], links: storeStyles }),
 component: InvoicePage,
})
