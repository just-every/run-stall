import { createFileRoute } from '@tanstack/react-router'
import { productLinkedFromContact } from '../stall/product-seo'
import { Contact } from '../stall/ui/contact'
import { storeStyles } from '../stall/ui/styles'

export const Route = createFileRoute('/shop_/contact')({
 loader: () => productLinkedFromContact(),
 head: () => ({ meta: [{ title: 'Contact the shop · Stall' }], links: storeStyles }),
 component: () => <Contact productName={Route.useLoaderData()} />,
})
