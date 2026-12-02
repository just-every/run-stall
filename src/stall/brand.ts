// The shop's own name: the one setup saves in src/branding.json and sign-in already shows.
import branding from '../branding.json'

export const shopName: string = branding.name
/** A page's browser title: "Orders · Northwind". */
export const titled = (page: string) => `${page} · ${shopName}`
