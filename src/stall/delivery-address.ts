import { fail, text } from './model'
import { anAddress, placeRules, validPlace, type Country } from './market'

/** The city, state and postal code of one supported country, in the form carriers and stock read. */
export function placeValue(address: any, countries: Country[], messages: { country?: string; place?: string; state?: string; postal?: string } = {}) {
 if (!address || typeof address !== 'object' || Array.isArray(address) || !countries.includes(address.country)) fail('INPUT', messages.country ?? `Choose ${anAddress(countries)}.`, 400)
 const country = address.country as Country, rules = placeRules(country)
 const typed = country === 'NZ' ? address.state ? text(address.state, 'Region', rules.stateLimit) : '' : text(address.state, messages.state ?? 'State', rules.stateLimit).toUpperCase()
 const state = rules.stateNames?.[typed] ?? typed
 const value = { city: text(address.city, 'City', 100), state, postal_code: text(address.postal_code, messages.postal ?? 'Postal code', 10).toUpperCase(), country: country as string }
 if (!validPlace(value)) fail('INPUT', messages.place ?? rules.hint, 400)
 return value
}
