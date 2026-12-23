import branding from '../branding.json'

/** What this shop charges in and where it delivers: `market` in src/branding.json. */
export type Country = 'US' | 'CA' | 'AU' | 'NZ'
export type Currency = 'usd' | 'aud' | 'nzd'
type Rules = { name: string; adjective: string; article: 'a' | 'an'; postal: RegExp; state: RegExp; stateLimit: number; hint: string; stateNames?: Record<string, string> }
const rules: Record<Country, Rules> = {
 US: { name: 'United States', adjective: 'US', article: 'a', postal: /^\d{5}(-\d{4})?$/, state: /^[A-Z]{2}$/, stateLimit: 2, hint: 'Use a two-letter US state and a US ZIP code.' },
 CA: { name: 'Canada', adjective: 'Canadian', article: 'a', postal: /^[ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTVWXYZ] ?\d[ABCEGHJ-NPRSTVWXYZ]\d$/, state: /^[A-Z]{2}$/, stateLimit: 2, hint: 'Use a two-letter Canadian province and postal code.' },
 AU: { name: 'Australia', adjective: 'Australian', article: 'an', postal: /^\d{4}$/, state: /^(ACT|NSW|NT|QLD|SA|TAS|VIC|WA)$/, stateLimit: 28, hint: 'Use an Australian state such as NSW or TAS and a four-digit postcode.',
  stateNames: { 'AUSTRALIAN CAPITAL TERRITORY': 'ACT', 'NEW SOUTH WALES': 'NSW', 'NORTHERN TERRITORY': 'NT', QUEENSLAND: 'QLD', 'SOUTH AUSTRALIA': 'SA', TASMANIA: 'TAS', VICTORIA: 'VIC', 'WESTERN AUSTRALIA': 'WA' } },
 // A New Zealand address needs no region.
 NZ: { name: 'New Zealand', adjective: 'New Zealand', article: 'a', postal: /^\d{4}$/, state: /^.{0,60}$/, stateLimit: 60, hint: 'Use a four-digit New Zealand postcode.' },
}
export const currencyWords: Record<Currency, string> = { usd: 'US dollars', aud: 'Australian dollars', nzd: 'New Zealand dollars' }
const currencies: Currency[] = ['usd', 'aud', 'nzd'], destinations: Country[] = ['US', 'AU', 'NZ']

/** A tax the shop's prices already hold, such as GST. It applies to deliveries in `countries` and is shown under the seller's `number`. */
type TaxInPrices = { name: string; percent: number; number: string; countries: Country[] }
type MarketFile = { currency?: string; shipsTo?: string[]; includedTax?: Partial<TaxInPrices> }

function taxInside({ includedTax: tax, currency }: MarketFile, shipsTo: Country[]): TaxInPrices | undefined {
 if (tax === undefined) return
 const words = (value: unknown, limit: number) => typeof value === 'string' && !!value.trim() && value.length <= limit
 const { name, percent, number, countries = [shipsTo[0]] } = tax
 if (currency === undefined || currency === 'usd') throw Error('src/branding.json market.includedTax is for prices that already hold a tax. US prices do not: use Stripe Tax.')
 if (!words(name, 20) || !words(number, 60) || typeof percent !== 'number' || !(percent > 0 && percent <= 50) || !Array.isArray(countries) || !countries.length || countries.some(code => !shipsTo.includes(code)))
  throw Error('src/branding.json market.includedTax needs a name such as "GST", a percent above 0, the seller\'s tax number as customers should read it, and optional countries from market.shipsTo.')
 return { name: name!, percent, number: number!, countries }
}

function market(input: MarketFile = {}) {
 const { currency = 'usd', shipsTo = ['US'] } = input
 if (!currencies.includes(currency as Currency)) throw Error(`src/branding.json market.currency must be one of ${currencies.join(', ')}.`)
 if (!Array.isArray(shipsTo) || !shipsTo.length || new Set(shipsTo).size !== shipsTo.length || shipsTo.some(code => !destinations.includes(code as Country)))
  throw Error(`src/branding.json market.shipsTo must list each delivery country once, home first, from ${destinations.join(', ')}.`)
 return { currency: currency as Currency, shipsTo: shipsTo as Country[], taxInPrices: taxInside(input, shipsTo as Country[]) }
}
export const { currency: shopCurrency, shipsTo, taxInPrices } = market((branding as { market?: MarketFile }).market)
export const currencyCode = shopCurrency.toUpperCase()
export const homeCountry = shipsTo[0]
/** A US shop's customers may also keep a Canadian address in their address book. */
export const addressCountries: Country[] = shipsTo.includes('US') ? [...shipsTo, 'CA'] : shipsTo
/** What an order from another system means when it names no tax: none in a US dollar shop, where tax is added on top; elsewhere not known, because prices hold it. */
export const unnamedTax = shopCurrency === 'usd' ? 0 : null
/** Orders keep the currency they were paid in. One that is not the shop's is written out, as in "USD 39.95". */
export const money = (cents: number, currency: string = shopCurrency, useGrouping = true) => new Intl.NumberFormat('en-US',
 { style: 'currency', currency, useGrouping, currencyDisplay: inShopCurrency({ currency }) ? 'symbol' : 'code' }).format(cents / 100)
/** An amount without thousands separators, as packing slips and shipping notes print it. */
export const plainMoney = (cents: number, currency?: string) => money(cents, currency, false)
export const inShopCurrency = ({ currency }: { currency: string }) => currency.toLowerCase() === shopCurrency
export type OtherCurrencyOrder = { orderId: string; currency: string; totalCents: number }
/** Orders in another currency are named beside a total, never added to it. Most shops have none. */
export function otherCurrencyOrders(orders: { id: string; currency: string; totalCents: number }[]): { otherCurrencyOrders?: OtherCurrencyOrder[] } {
 const others = orders.filter(order => !inShopCurrency(order))
 return others.length ? { otherCurrencyOrders: others.map(({ id, currency, totalCents }) => ({ orderId: id, currency: currency.toUpperCase(), totalCents })) } : {}
}

export const delivers = (country: unknown): country is Country => shipsTo.includes(country as Country)
export const countryName = (code?: string) => code && Object.hasOwn(rules, code) ? rules[code as Country].name : code ?? ''
export const adjectives = (countries: Country[], joiner: 'and' | 'or') => countries.map(code => rules[code].adjective).join(` ${joiner} `)
/** "a US or Canadian address", "an Australian or New Zealand address". */
export const anAddress = (countries: Country[], noun = 'address') => `${rules[countries[0]].article} ${adjectives(countries, 'or')} ${noun}`
export const flatShippingName = shipsTo.length > 1 ? 'Shipping' : 'Domestic shipping'
export const postalName = (country: string = homeCountry) => country === 'US' ? 'ZIP code' : 'postcode'
/** "ZIP prefixes" or "postcode prefixes", for the home country's zones. */
export const postalWord = homeCountry === 'US' ? 'ZIP' : 'postcode'
/** The tax an old shop collected on an order that moved in. */
export const taxName = homeCountry === 'US' ? 'Sales tax' : 'Tax'
export const postalLabel = (country: string = homeCountry) => country === 'US' ? 'ZIP code' : 'Postcode'
/** A shop with no market never mentions a country; every address it sends to is in the US. */
export const namesCountry = shipsTo.length > 1 || homeCountry !== 'US'
/** How a customer segment compares states: a New Zealand region is stored as the shopper typed it. */
export const stateKey = (state?: string) => namesCountry ? state?.toUpperCase() : state
/** The digits in the home country's postal codes, and so in the longest prefix a zone can use. */
export const postalDigits = homeCountry === 'US' ? 5 : 4
/** The longest state, province or region an address book entry can hold. */
export const stateLimit = Math.max(...addressCountries.map(code => rules[code].stateLimit))
export const postalHint = (country: Country) => country === 'US' ? 'Enter a five-digit US ZIP code.' : `Enter a four-digit ${rules[country].adjective} postcode.`
export const placeName = (country: Country, postalCode: string) => country === 'US' ? `ZIP ${postalCode}` : `${rules[country].name} ${postalCode}`

/** The part of a postal code that rates and destinations compare; undefined when it is not complete. */
export function postalKey(country: string, value: unknown): string | undefined {
 const code = typeof value === 'string' ? value.trim() : ''
 return delivers(country) && rules[country].postal.test(code) ? code.slice(0, 5) : undefined
}
export const placeRules = (country: Country) => rules[country]
export const validPlace = (address: { state: string; postal_code: string; country: string }) => Object.hasOwn(rules, address.country) &&
 rules[address.country as Country].state.test(address.state.toUpperCase()) && rules[address.country as Country].postal.test(address.postal_code)
export const cityLine = (address: { city: string; state: string; postal_code: string }) => `${address.city}${address.state ? `, ${address.state}` : ''} ${address.postal_code}`

/** Four digits name a place in both Australia and New Zealand, so a quote carries its country.
 * Quotes and orders without one are US deliveries. */
export const countryPart = (country: Country): { country?: Country } => country === 'US' && homeCountry === 'US' ? {} : { country }
