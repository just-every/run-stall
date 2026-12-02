import { createFileRoute } from '@tanstack/react-router'
import { productSeo } from '../stall/product-seo'
import { titled } from '../stall/brand'
import { ProductPage } from '../stall/ui/product-page'
import { storeStyles } from '../stall/ui/styles'
export const Route = createFileRoute('/shop_/$handle')({ loader: ({ params }) => productSeo({ data: params.handle }), head: ({ loaderData }) => ({ meta: [{ title: loaderData?.title ?? titled('Product') }, ...(loaderData?.description ? [{ name: 'description', content: loaderData.description }] : [])], scripts: loaderData?.structuredData ? [{ type: 'application/ld+json', children: JSON.stringify(loaderData.structuredData).replace(/</g, '\\u003c') }] : [], links: storeStyles }), component: ProductPage })
