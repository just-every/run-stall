import { createFileRoute } from '@tanstack/react-router'
import { productHead, productPageData } from '../stall/product-seo'
import { contactProductHandle } from '../stall/shop-paths'
import { ProductPage } from '../stall/ui/product-page'

export const Route = createFileRoute('/shop_/contact_/product')({
 loader: () => productPageData(contactProductHandle), head: productHead,
 headers: () => ({ 'cache-control': 'no-store', 'referrer-policy': 'same-origin' }),
 component: () => <ProductPage handle={contactProductHandle} data={Route.useLoaderData()} />,
})
