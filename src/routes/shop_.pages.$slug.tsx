import { createFileRoute, notFound } from '@tanstack/react-router'
import { HydrationUnit } from '../base/hydration/unit'
import { storefrontPolicy } from '../stall/policy-page'
import { FooterMenu } from '../stall/ui/menus'
import { PolicyArticle } from '../stall/ui/policy-article'
import { Chrome } from '../stall/ui/primitives'
import { storeStyles } from '../stall/ui/styles'

export const Route = createFileRoute('/shop_/pages/$slug')({
 loader: async ({ params }) => {
  const page = await storefrontPolicy({ data: params.slug })
  if (!page) throw notFound()
  return page
 },
 head: ({ loaderData }) => ({ meta: [{ title: loaderData ? `${loaderData.title} · Stall` : 'Policy not found · Stall' }], links: storeStyles }),
 headers: () => ({ 'cache-control': 'no-store' }),
 notFoundComponent: () => <PolicyLayout><HydrationUnit><section className="st-stack">
  <h1>Policy not found</h1><p>This page is unavailable.</p><a href="/shop">Back to the shop</a>
 </section></HydrationUnit></PolicyLayout>,
 component: () => <PolicyLayout><HydrationUnit><PolicyArticle content={Route.useLoaderData()} /></HydrationUnit></PolicyLayout>,
})

function PolicyLayout({ children }: { children: React.ReactNode }) {
 return <div className="st-app st-store"><Chrome /><main id="main" className="st-store-main">
  {children}<HydrationUnit><FooterMenu /></HydrationUnit>
 </main></div>
}
