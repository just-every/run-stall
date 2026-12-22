import { digest } from './access'
import { fail, physicalLines, type DeliveryEstimate, type Line, type OrderShipping } from './model'
import { countryName, countryPart, delivers, homeCountry, namesCountry, plainMoney, placeName, postalHint, postalKey, postalName, type Country } from './market'
import { products } from './store'
import { sellables } from './listing'
import { businessTimeZone } from './preferences'
import { localInstant, localParts, minute, shiftDate } from './workflows/time'
import { profileFor, shippingAssignments, shippingPlaces, shippingProfiles, type Delivery, type Pickup, type Profile, type Service, type ShippingCalendar } from './shipping-profiles'

export type QuoteService = { code: string; name: string; kind: OrderShipping['service']['kind']; cents: number; quote: string; detail?: string; place?: Pickup | Delivery; estimate?: DeliveryEstimate }
export type Quote = { country?: Country; postalCode?: string; services: QuoteService[]; notes: string[]; unserved: { sku: string; name: string; profile: string }[]; needsPostalCode: boolean; estimateNeedsPostalCode?: true }
type Group = { id: string; revision: string; profile: Profile; lines: Line[]; quantity: number; subtotalCents: number; grams: number | null }
const names = (lines: Line[]) => lines.map(line => line.name).join(', ')

export type Destination = { country: Country; postalCode?: string }
/** Where a quote delivers: the shop's home country unless the shopper names another it serves. */
function destinationOf(input: { country?: unknown; postalCode?: unknown }): Destination {
 const country = input.country === undefined || input.country === null || input.country === '' ? homeCountry : input.country, code = input.postalCode
 if (!delivers(country)) return fail('DESTINATION_UNAVAILABLE', `This shop does not deliver to ${countryName(String(country))}.`, 400)
 return { country, ...(code === undefined || code === null || code === '' ? {} : { postalCode: postalKey(country, code) ?? fail('SHIPPING_ZIP', postalHint(country), 400) }) }
}
/** The destination a quote request asks about. A shop with no market has only the US, so it reads no country. */
export const quoteDestination = (input: { country?: unknown; postalCode?: unknown }) => destinationOf(namesCountry ? input : { postalCode: input.postalCode })
const covers = (zones: Profile['zones'], zip: string | undefined) => zip !== undefined && zones.some(zone => zone.zipPrefixes.some(prefix => zip.startsWith(prefix)))
const servesPostalCode = (profile: Profile, { country, postalCode }: Destination) => country !== homeCountry || !profile.zones.length || covers(profile.zones, postalCode)
/** Zones hold the home country's postal codes, so a profile with zones ships abroad only through a service that names the country. */
const servicesTo = (profile: Profile, country: Country) => profile.services.filter(service => service.countries ? service.countries.includes(country) : country === homeCountry || !profile.zones.length)
/** The services a profile offers at this address: at home, those tied to a zone apply only inside it. */
const offeredTo = (profile: Profile, { country, postalCode }: Destination) => servicesTo(profile, country).filter(service => !service.zones || country !== homeCountry || covers(profile.zones.filter(zone => service.zones!.includes(zone.name)), postalCode))

/** One service's charge for a profile's own items: its rate once for the group, plus handling and a per-item surcharge. */
function charge(service: Service, group: Group): number | string {
 const rate = service.rate
 let base = 0
 if (rate.type === 'flat') base = rate.cents
 else if (rate.type === 'weight') {
  if (group.grams === null) return `${names(group.lines)} has no weight, so ${service.name} cannot be rated.`
  const tier = rate.tiers.find(entry => group.grams! <= entry.upToGrams)
  if (!tier) return `${names(group.lines)} is heavier than ${service.name} carries.`
  base = tier.cents
 } else if (rate.type === 'price') {
  const tier = rate.tiers.find(entry => group.subtotalCents <= entry.upToCents)
  if (!tier) return `${names(group.lines)} is above the ${service.name} price bands.`
  base = tier.cents
 }
 return base + (service.handlingCents ?? 0) + (service.surchargeCents ?? 0) * group.quantity
}

function shippingSchedule(calendar: ShippingCalendar, at: number, day: string, zone: string) {
 const holidays = new Set(calendar.holidays)
 const businessDay = (date: string) => calendar.businessDays.includes(new Date(`${date}T00:00:00Z`).getUTCDay()) && !holidays.has(date)
 const advance = (date: string, days: number) => {
  while (days > 0) {
   date = shiftDate(date, 1)
   if (businessDay(date)) days--
  }
  return date
 }
 const start = businessDay(day) && at < localInstant(day, minute(calendar.cutoff), zone) ? day : advance(day, 1)
 const dispatch = advance(start, calendar.handlingDays)
 return (service: Service): DeliveryEstimate | undefined => {
  if (!service.transit) return undefined
  const { minDays, maxDays } = service.transit
  const earliest = advance(dispatch, minDays)
  return { earliest, latest: advance(earliest, maxDays - minDays) }
 }
}

/** Every profile must offer a shipped service. Its charge is summed and its estimate covers arrival of the whole basket. */
async function shippingOptions(db: D1Database, lines: Line[], to: Destination) {
 const { country, postalCode } = to
 lines = physicalLines(lines)
 if (!lines.length) {
  const service: QuoteService = { code: 'digital', name: 'Digital download', kind: 'digital', cents: 0, quote: await digest('digital') }
  return { quote: { services: [service], notes: [], unserved: [], needsPostalCode: false } as Quote, profiles: [] }
 }
 const at = Date.now()
 const [profiles, assigned, places, catalog] = await Promise.all([shippingProfiles(db), shippingAssignments(db), shippingPlaces(db), products(db)])
 const grams = new Map<string, number | undefined>()
 for (const product of catalog) for (const entry of sellables(product.value)) grams.set(entry.sku, entry.variant?.weightGrams ?? product.value.details?.weightGrams)
 const groups = new Map<string, Group>()
 for (const line of lines) {
  const id = profileFor(assigned, line.sku, line.productSku ?? line.sku), stored = profiles.find(entry => entry.id === id) ?? profiles[0]
  const group = groups.get(stored.id) ?? { id: stored.id, revision: stored.revision, profile: stored.value, lines: [], quantity: 0, subtotalCents: 0, grams: 0 }
  const weight = grams.get(line.sku)
  group.lines.push(line); group.quantity += line.quantity; group.subtotalCents += line.quantity * line.unitCents
  group.grams = group.grams === null || weight === undefined ? null : group.grams + weight * line.quantity
  groups.set(stored.id, group)
 }
 const all = [...groups.values()], notes: string[] = [], unserved: Quote['unserved'] = [], services: Omit<QuoteService, 'quote'>[] = []
 // Shipped services.
 const blocked = all.filter(group => !group.profile.services.length)
 const abroad = (group: Group) => !servicesTo(group.profile, country).length
 const outside = all.filter(group => group.profile.services.length && (abroad(group) || !servesPostalCode(group.profile, to)))
 if (blocked.length) notes.push(`${blocked.map(group => names(group.lines)).join(', ')} can only be picked up or delivered locally, so shipped services are not offered.`)
 if (outside.length) {
  for (const group of outside) if (postalCode || abroad(group)) for (const line of group.lines) unserved.push({ sku: line.sku, name: line.name, profile: group.profile.name })
  notes.push(postalCode ? `${outside.map(group => names(group.lines)).join(', ')} cannot be shipped to ${placeName(country, postalCode)}.` : outside.every(abroad) ? `${outside.map(group => names(group.lines)).join(', ')} cannot be shipped to ${countryName(country)}.` : `Enter your ${postalName(country)} to see where these items ship.`)
 }
 if (all.length && !blocked.length && !outside.length) {
  const zone = all.every(group => group.profile.calendar) ? await businessTimeZone(db) : undefined
  const day = zone && localParts(at, zone).date
  const schedules = zone && day ? all.map(group => shippingSchedule(group.profile.calendar!, at, day, zone)) : []
  const offered = all.map(group => new Map(offeredTo(group.profile, to).map(service => [service.code, { service, price: charge(service, group) }])))
  for (const [code, first] of offered[0]) {
   const options = offered.flatMap(map => map.get(code) ?? [])
   if (options.length !== all.length) continue
   const failed = options.find(option => typeof option.price === 'string')
   if (failed) { notes.push(String(failed.price)); continue }
   const estimates = schedules.map((schedule, index) => schedule(options[index].service))
   let estimate: DeliveryEstimate | undefined
   if (estimates.length && estimates.every(range => range !== undefined)) {
    estimate = estimates.reduce((latest, range) => ({
     earliest: range.earliest > latest.earliest ? range.earliest : latest.earliest,
     latest: range.latest > latest.latest ? range.latest : latest.latest,
    }))
   }
   services.push({ code, name: first.service.name, kind: 'ship', cents: options.reduce((sum, option) => sum + Number(option.price), 0), ...(estimate ? { estimate } : {}) })
  }
 }
 // Pickup and local delivery.
 const noPickup = all.filter(group => !group.profile.pickup), noDelivery = all.filter(group => !group.profile.delivery)
 const subtotal = all.reduce((sum, group) => sum + group.subtotalCents, 0)
 if (places.pickup) {
  if (noPickup.length) notes.push(`${noPickup.map(group => names(group.lines)).join(', ')} cannot be picked up.`)
  else services.push({ code: 'pickup', name: 'Local pickup', kind: 'pickup', cents: 0, detail: [places.pickup.value.name, places.pickup.value.address, places.pickup.value.hours, places.pickup.value.instructions].filter(Boolean).join(' · '), place: places.pickup.value })
 }
 if (places.delivery) {
  const area = places.delivery.value
  if (noDelivery.length) notes.push(`${noDelivery.map(group => names(group.lines)).join(', ')} cannot be delivered locally.`)
  else if (postalCode && (country !== homeCountry || !area.zipPrefixes.some(prefix => postalCode.startsWith(prefix)))) notes.push(`${placeName(country, postalCode)} is outside the local delivery area.`)
  else if (postalCode && subtotal < area.minimumCents) notes.push(`Add ${plainMoney(area.minimumCents - subtotal)} more to qualify for local delivery.`)
  else if (postalCode) services.push({ code: 'local-delivery', name: 'Local delivery', kind: 'delivery', cents: area.feeCents, ...(area.instructions ? { detail: area.instructions } : {}), place: area })
 }
 const needsPostalCode = !postalCode && (all.some(group => group.profile.zones.length) || Boolean(places.pickup || places.delivery))
 const estimateNeedsPostalCode = !postalCode && outside.length > 0 && all.every(group => group.profile.calendar)
  && servicesTo(all[0].profile, country).some(service => all.every(group => servicesTo(group.profile, country).some(option => option.code === service.code && option.transit && typeof charge(option, group) === 'number')))
 const used = all.map(group => [group.id, group.revision, group.grams, group.subtotalCents, group.lines.map(line => [line.sku, line.quantity])])
 const quoted: QuoteService[] = []
 for (const service of services) quoted.push({ ...service, quote: await digest(JSON.stringify({ ...countryPart(country), postalCode, service, used })) })
 const quote: Quote = { ...countryPart(country), ...(postalCode ? { postalCode } : {}), services: quoted, notes, unserved, needsPostalCode, ...(estimateNeedsPostalCode ? { estimateNeedsPostalCode: true } : {}) }
 return { quote, profiles: all.map(group => ({ id: group.id, name: group.profile.name, revision: group.revision })) }
}

export async function quoteShipping(db: D1Database, lines: Line[], to: Destination): Promise<Quote> {
 return (await shippingOptions(db, lines, to)).quote
}

/** The shopper's chosen service, or the one unambiguous service; never a guess between several. */
export async function chooseShipping(db: D1Database, lines: Line[], input: unknown): Promise<{ service: QuoteService; shipping: OrderShipping }> {
 const choice = input === undefined || input === null ? {} : typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : fail('INPUT', `Shipping is a service code and a ${postalName()}.`, 400)
 if (Object.keys(choice).some(key => !['service', 'country', 'postalCode', 'quote'].includes(key))) fail('INPUT', `Shipping is a service code,${namesCountry ? ' a country,' : ''} a ${postalName()} and the quote you reviewed.`, 400)
 const to = destinationOf(choice), { postalCode } = to, { quote, profiles } = await shippingOptions(db, lines, to)
 const unavailable = () => quote.unserved.length ? fail('SHIPPING_UNSERVED', quote.notes.join(' ') + ' Remove it from the basket or choose pickup or local delivery.', 409) : fail('SHIPPING_UNAVAILABLE', quote.notes.join(' ') || 'No delivery option is available for this basket.', 409)
 const changed = (detail = '') => fail('QUOTE_CHANGED', `Shipping changed since this quote. ${detail ? detail + ' ' : ''}Review the new delivery option and total before paying.`, 409)
 let service: QuoteService | undefined
 if (choice.service !== undefined) {
  service = quote.services.find(entry => entry.code === choice.service)
  if (!service && choice.quote !== undefined) changed(quote.notes.join(' '))
  if (!service) unavailable()
 }
 else if (quote.services.length === 1) service = quote.services[0]
 else if (!quote.services.length) unavailable()
 else fail('SHIPPING_CHOICE', `Choose a delivery option: ${quote.services.map(entry => entry.name).join(', ')}.`, 409)
 if (choice.quote !== undefined && choice.quote !== service!.quote) changed()
 return { service: service!, shipping: { service: { code: service!.code, name: service!.name, kind: service!.kind }, ...(service!.kind !== 'digital' ? countryPart(to.country) : {}), ...(postalCode && service!.kind !== 'digital' ? { postalCode } : {}), quote: service!.quote, profiles, ...(service!.place ? { place: service!.place } : {}), ...(service!.estimate ? { estimate: service!.estimate } : {}) } }
}
