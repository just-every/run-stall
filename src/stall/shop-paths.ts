export const contactProductHandle = 'contact'
export const contactProductPath = '/shop/contact/product'

export function productPath(handle: string) {
 return handle === contactProductHandle ? contactProductPath : `/shop/${handle}`
}
