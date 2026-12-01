import { createRouter, defaultParseSearch, defaultStringifySearch } from '@tanstack/react-router'
import { routeTree } from './routeTree.gen'

export function getRouter() {
  return createRouter({
    routeTree,
    scrollRestoration: true,
    parseSearch: search => {
      const parsed = defaultParseSearch(search)
      // Browse uses the first literal handle, including handles such as "1e2".
      const collection = new URLSearchParams(search).get('collection')
      return collection === null ? parsed : { ...parsed, collection }
    },
    stringifySearch: search => {
      const serialized = defaultStringifySearch(search)
      if (typeof search.collection !== 'string') return serialized
      const params = new URLSearchParams(serialized)
      params.set('collection', search.collection)
      return `?${params}`
    },
  })
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof getRouter>
  }
}
