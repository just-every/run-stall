import { createFileRoute } from '@tanstack/react-router'
import { productHead, productSeo } from '../stall/product-seo'
import { contactProductHandle } from '../stall/shop-paths'
import { ProductPage } from '../stall/ui/product-page'

export const Route = createFileRoute('/shop_/contact_/product')({
 loader: () => productSeo({ data: contactProductHandle }), head: productHead,
 component: () => <ProductPage handle={contactProductHandle} reviews={Route.useLoaderData().reviews} />,
})
