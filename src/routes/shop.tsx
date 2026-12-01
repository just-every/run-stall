import { createFileRoute } from '@tanstack/react-router'
import { collectionCanonical } from '../stall/storefront-seo'
import { Shop } from '../stall/ui/shop'
import { storeStyles } from '../stall/ui/styles'
export const Route = createFileRoute('/shop')({
  loaderDeps: ({ search }) => ({ collection: 'collection' in search && typeof search.collection === 'string' ? search.collection : undefined }),
  loader: ({ deps: { collection } }) => collection ? collectionCanonical({ data: collection }) : null,
  head: ({ loaderData }) => ({
    meta: [{ title: 'Shop · Stall' }],
    links: loaderData ? [...storeStyles, { rel: 'canonical', href: loaderData }] : storeStyles,
  }),
  component: Shop,
})
