import { createFileRoute } from '@tanstack/react-router'
import { productHead, productPageData } from '../stall/product-seo'
import { ProductPage } from '../stall/ui/product-page'
export const Route = createFileRoute('/shop_/$handle')({
  loader: async ({ params }) => {
    return productPageData(params.handle)
  },
  headers: () => ({ 'cache-control': 'no-store', 'referrer-policy': 'same-origin' }),
  head: productHead,
  component: () => <ProductPage handle={Route.useParams().handle} data={Route.useLoaderData()} />,
})
