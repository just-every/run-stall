import { createFileRoute } from '@tanstack/react-router'
import { productHead, productSeo } from '../stall/product-seo'
import { ProductPage } from '../stall/ui/product-page'
export const Route = createFileRoute('/shop_/$handle')({
 loader: ({ params }) => productSeo({ data: params.handle }), head: productHead,
 component: () => <ProductPage handle={Route.useParams().handle} reviews={Route.useLoaderData().reviews} />,
})
