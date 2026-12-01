import { env } from 'cloudflare:workers'
import { runtimeBindings, type Bindings } from '../auth.server'
import { publishedCollections } from './collections'
import { handleOf } from './listing-checks'
import { aggregateReviews,publishedReviews } from './reviews/store'
import { collectionUrl, productUrl, storefrontOrigin } from './storefront-urls'

export async function publicCollectionCanonical(handle: string) {
 const bindings = runtimeBindings(env as Bindings), origin = storefrontOrigin(bindings.AUTH_ORIGIN)
 if (!origin || !handle) return null
 const collection = (await publishedCollections(bindings.DB)).find(({ value }) => value.handle === handle)
 return collection ? collectionUrl(origin, collection.value.handle) : null
}

export async function publicProductSeo(handle:string) {
 const bindings = runtimeBindings(env as Bindings), origin = storefrontOrigin(bindings.AUTH_ORIGIN)
 const found=await publishedReviews(bindings.DB,handle)
 if(!found)return {title:'Product · Stall',description:'',reviews:[],structuredData:null,canonical:null}
 const {product,reviews}=found,aggregate=aggregateReviews(reviews)
 return {title:product.value.details?.seo?.title??product.value.name,description:product.value.details?.seo?.description??product.value.description,reviews,
  canonical: origin ? productUrl(origin, handleOf(product.value)) : null,
  structuredData:{'@context':'https://schema.org','@type':'Product',name:product.value.name,sku:product.value.sku,description:product.value.description,
   ...(aggregate?{aggregateRating:{'@type':'AggregateRating',...aggregate,bestRating:5,worstRating:1}}:{}),
   review:reviews.map(review=>({'@type':'Review',name:review.title||`${review.rating} of 5 stars`,reviewBody:review.body,datePublished:review.date,author:{'@type':'Person',name:review.reviewerName},reviewRating:{'@type':'Rating',ratingValue:review.rating,bestRating:5,worstRating:1},...(review.imported?{isBasedOn:{'@type':'CreativeWork',name:`Imported from ${review.source}`}}:{}),...(review.media.some(file=>file.kind==='image')?{image:review.media.filter(file=>file.kind==='image').map(file=>file.url)}:{})})),
  },
 }
}
