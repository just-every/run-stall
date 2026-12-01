import { shopTitle } from '../stall/storefront-brand'
import { createFileRoute } from '@tanstack/react-router'
import { productLinkedFromContact } from '../stall/product-seo'
import { Contact } from '../stall/ui/contact'
import { storeStyles } from '../stall/ui/styles'

export const Route = createFileRoute('/shop_/contact')({
 loader: () => productLinkedFromContact(),
 head: () => ({ meta: [{ title: shopTitle('Contact the shop') }], links: storeStyles }),
 component: () => <Contact productName={Route.useLoaderData()} />,
})
