import { storefrontTheme } from '../stall/theme-loader'
import { createFileRoute } from '@tanstack/react-router'
import { productSeo } from '../stall/product-seo'
import { ProductPage } from '../stall/ui/product-page'
import { storeStyles } from '../stall/ui/styles'
import { shopTitle } from '../stall/storefront-brand'
export const Route = createFileRoute('/shop_/$handle')({
  loader: async ({ params }) => {
    const [seo, theme] = await Promise.all([productSeo({ data: params.handle }), storefrontTheme()])
    return { ...seo, theme }
  },
  headers: () => ({ 'cache-control': 'no-store', 'referrer-policy': 'same-origin' }),
  head: ({ loaderData }) => ({ meta: [{ title: loaderData?.title ?? shopTitle('Product') }, ...(loaderData?.description ? [{ name: 'description', content: loaderData.description }] : [])], scripts: loaderData?.structuredData ? [{ type: 'application/ld+json', children: JSON.stringify(loaderData.structuredData).replace(/</g, '\\u003c') }] : [], links: storeStyles }),
  component: ProductPage,
})
