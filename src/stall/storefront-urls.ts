export function storefrontOrigin(configured: string) {
 const url = URL.parse(configured)
 return url && (url.protocol === 'https:' || url.protocol === 'http:') ? url.origin : null
}

export const productUrl = (origin: string, handle: string) => `${origin}/shop/${encodeURIComponent(handle)}`
export const collectionUrl = (origin: string, handle: string) => `${origin}/shop?collection=${encodeURIComponent(handle)}`
