import { createFileRoute } from '@tanstack/react-router'
import { collectionCanonical } from '../stall/storefront-seo'
import { Shop } from '../stall/ui/shop'
import { storeStyles } from '../stall/ui/styles'
export const Route = createFileRoute('/shop')({
  loaderDeps: ({ search }) => ({ collection: 'collection' in search ? search.collection : undefined }),
  loader: ({ location }) => {
    // Use the literal slug, as browse does, even when the router parses it as a number or boolean.
    const handle = new URLSearchParams(location.searchStr).get('collection')
    return handle ? collectionCanonical({ data: handle }) : null
  },
  head: ({ loaderData }) => ({
    meta: [{ title: 'Shop · Stall' }],
    links: loaderData ? [...storeStyles, { rel: 'canonical', href: loaderData }] : storeStyles,
  }),
  component: Shop,
})
