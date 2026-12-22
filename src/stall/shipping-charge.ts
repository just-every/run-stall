import type { Bindings } from '../auth.server'
import { fail, integer, requirePerson, type Actor } from './model'
import { flatShippingName, shipsTo, type Country } from './market'
import { saveProfile, generalId, shippingProfiles, type Profile, type Service } from './shipping-profiles'

export type CountryRate = { country: Country; shippingCents: number }
const flatCents = ({ rate, handlingCents, surchargeCents }: Service) => handlingCents || surchargeCents ? null : rate.type === 'flat' ? rate.cents : rate.type === 'free' ? 0 : null

/** The simple case Settings edits: the general profile is one flat service with no zones, to every delivery country. */
export function simpleFlatCents(profile: Profile): number | null {
 const [only] = profile.services
 return profile.services.length !== 1 || only.code !== 'standard' || profile.zones.length || only.countries ? null : flatCents(only)
}
export async function generalFlatCents(db: D1Database): Promise<number | null> {
 return simpleFlatCents((await shippingProfiles(db))[0].value)
}
/** Each delivery country's one flat service, or null when any country has none, several or another kind of rate. */
function countryServices({ zones, services }: Profile): Service[] | null {
 const found = shipsTo.map(country => services.filter(service => !service.countries || service.countries.includes(country)))
 return zones.length || found.some(own => own.length !== 1 || flatCents(own[0]) === null) ? null : found.map(([own]) => own)
}
/** What the general profile charges in each delivery country. */
export const countryRates = (profile: Profile): CountryRate[] | null =>
 countryServices(profile)?.map((service, index) => ({ country: shipsTo[index], shippingCents: flatCents(service)! })) ?? null

/** One charge for each delivery country, in the shop's own order. */
function ratesValue(input: unknown): number[] {
 const given = new Map((Array.isArray(input) ? input : []).map(entry => [entry?.country, entry?.shippingCents]))
 if (!Array.isArray(input) || input.length !== shipsTo.length || !shipsTo.every(country => given.has(country))) fail('INPUT', `Give one shipping charge for each delivery country: ${shipsTo.join(', ')}.`, 400)
 return shipsTo.map(country => integer(given.get(country), `Shipping cents for ${country}`, 0, 99999999))
}
/** Only the separately consented Business tool may stand in for a person here. */
const shippingAgent = (actor: Actor) => actor.businessTool === 'stall.shipping.set' && !!actor.businessConsent && !!actor.businessGuards
/** Set the general profile's flat charge, one for every delivery country or one for each; each checkout keeps its own immutable amount. */
export async function configureShipping(env: Bindings, actor: Actor, p: any) {
 if (!shippingAgent(actor)) requirePerson(actor)
 if (actor.role !== 'owner') fail('FORBIDDEN', 'Only the owner may configure shipping.', 403)
 const each = p.shippingRates !== undefined
 if (each && p.shippingCents !== undefined) fail('INPUT', 'Give shippingCents for one charge everywhere, or shippingRates for one in each country.', 400)
 const cents = each ? ratesValue(p.shippingRates) : shipsTo.map(() => integer(p.shippingCents, 'Shipping cents', 0, 99999999)), general = (await shippingProfiles(env.DB))[0]
 if (actor.agent && p.revision !== general.revision) fail('CHANGED', 'Inspect the current shipping charge before changing it.')
 const own = countryServices(general.value)
 if (!own || (shipsTo.length === 1 && simpleFlatCents(general.value) === null)) return fail('SHIPPING_PROFILE', 'The general profile has its own services. Edit its rates under Shipping profiles.', 409)
 const { countries, ...base } = own[0]
 // One amount everywhere is again the single charge Settings edits, unless staff gave a country a service of its own.
 const single = cents.every(amount => amount === cents[0]) && own.every(service => service.code === 'standard' && JSON.stringify(service.transit) === JSON.stringify(base.transit))
 const services: Service[] = single ? [{ ...base, name: flatShippingName, rate: { type: 'flat', cents: cents[0] } }]
  : own.map((service, index) => ({ ...service, rate: { type: 'flat', cents: cents[index] }, countries: [shipsTo[index]] }))
 const saved = await saveProfile(env, actor, { id: generalId, revision: general.revision, value: { ...general.value, services } })
 return { ...(each ? { shippingRates: shipsTo.map((country, index) => ({ country, shippingCents: cents[index] })) } : { shippingCents: cents[0] }), revision: saved.revision }
}
