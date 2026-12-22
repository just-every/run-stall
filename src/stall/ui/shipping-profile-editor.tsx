import { adjectives, countryName, currencyCode, homeCountry, postalName, postalWord, shipsTo, type Country } from '../market'
import { useState, type FormEvent } from 'react'
import type { Profile, Rate, Service } from '../shipping-profiles'
import type { Run } from './types'
import { money } from './api'
import { useBusinessTime } from './presentation'

type Row = { code: string; name: string; rate: Rate['type']; amount: string; tiers: string; handling: string; surcharge: string; transitMin: string; transitMax: string; zones: string; countries: Country[] }
const blankRow: Row = { code: '', name: '', rate: 'flat', amount: '', tiers: '', handling: '', surcharge: '', transitMin: '', transitMax: '', zones: '', countries: shipsTo }
const weekdays = [[1, 'Monday'], [2, 'Tuesday'], [3, 'Wednesday'], [4, 'Thursday'], [5, 'Friday'], [6, 'Saturday'], [0, 'Sunday']] as const
const dollars = (cents: number) => (cents / 100).toFixed(2)
const cents = (value: string, name: string) => { if (!/^\d+(\.\d{1,2})?$/.test(value.trim())) throw new Error(`${name} must be dollars and cents.`); return Math.round(Number(value) * 100) }
export const rateSummary = (service: Service) => {
  const rate = service.rate, extra = [service.handlingCents ? `${money(service.handlingCents)} handling` : '', service.surchargeCents ? `${money(service.surchargeCents)} per item` : ''].filter(Boolean).join(', ')
  const base = rate.type === 'free' ? 'Free' : rate.type === 'flat' ? `${money(rate.cents)} flat` : rate.type === 'weight' ? `By weight (${rate.tiers.length} bands)` : `By price (${rate.tiers.length} bands)`
  const where = [...(service.zones ?? []), ...(service.countries ?? []).map(countryName)].map((name, index) => (index ? ', ' : ' · ') + name).join('')
  return (extra ? `${base}, ${extra}` : base) + where
}
const tierText = (rate: Rate) => rate.type === 'weight' ? rate.tiers.map(tier => `${tier.upToGrams}=${dollars(tier.cents)}`).join('\n') : rate.type === 'price' ? rate.tiers.map(tier => `${dollars(tier.upToCents)}=${dollars(tier.cents)}`).join('\n') : ''
/** Without its own list a service goes everywhere, or only home when the profile has zones; a box is ticked for each country it serves. */
const rowOf = (service: Service, zoned: boolean): Row => ({ code: service.code, name: service.name, rate: service.rate.type, amount: service.rate.type === 'flat' ? dollars(service.rate.cents) : '', tiers: tierText(service.rate), handling: service.handlingCents ? dollars(service.handlingCents) : '', surcharge: service.surchargeCents ? dollars(service.surchargeCents) : '', transitMin: String(service.transit?.minDays ?? ''), transitMax: String(service.transit?.maxDays ?? ''), zones: service.zones?.join('\n') ?? '', countries: service.countries ?? (zoned ? [homeCountry] : shipsTo) })
function serviceOf(row: Row, zoned: boolean): Service {
  const lines = row.tiers.split('\n').map(line => line.trim()).filter(Boolean).map(line => { const [limit, charge] = line.split('='); if (charge === undefined) throw new Error(`Band "${line}" is limit=charge.`); return [limit.trim(), charge.trim()] })
  const rate: Rate = row.rate === 'free' ? { type: 'free' } : row.rate === 'flat' ? { type: 'flat', cents: cents(row.amount, `${row.name || row.code} rate`) }
    : row.rate === 'weight' ? { type: 'weight', tiers: lines.map(([limit, charge]) => { if (!/^\d+$/.test(limit)) throw new Error('A weight band limit is whole grams.'); return { upToGrams: Number(limit), cents: cents(charge, 'Band charge') } }) }
    : { type: 'price', tiers: lines.map(([limit, charge]) => ({ upToCents: cents(limit, 'Band limit'), cents: cents(charge, 'Band charge') })) }
  return { code: row.code.trim(), name: row.name.trim(), rate, ...(row.handling.trim() ? { handlingCents: cents(row.handling, 'Handling fee') } : {}), ...(row.surcharge.trim() ? { surchargeCents: cents(row.surcharge, 'Per-item surcharge') } : {}),
    ...(row.transitMin && row.transitMax ? { transit: { minDays: Number(row.transitMin), maxDays: Number(row.transitMax) } } : {}),
    ...(row.zones.trim() ? { zones: row.zones.split('\n').map(name => name.trim()).filter(Boolean) } : {}),
    ...(shipsTo.length === 1 || !zoned && shipsTo.every(code => row.countries.includes(code)) ? {} : { countries: row.countries }) }
}
const zonesText = (profile?: Profile) => profile?.zones.map(zone => `${zone.name}: ${zone.zipPrefixes.join(', ')}`).join('\n') ?? ''
function zonesOf(text: string) {
  return text.split('\n').map(line => line.trim()).filter(Boolean).map(line => {
    const at = line.indexOf(':')
    if (at < 1) throw new Error(`Zone "${line}" is name: ${postalWord} prefixes, such as East coast: 0, 1, 2.`)
    return { name: line.slice(0, at).trim(), zipPrefixes: line.slice(at + 1).split(',').map(prefix => prefix.trim()).filter(Boolean) }
  })
}
export function ProfileEditor({ editing, busy, run, done }: { editing: { id: string; value: Profile; revision: string } | null; busy: boolean; run: Run; done: () => void }) {
  const start = editing?.value
  const { timeZone } = useBusinessTime()
  const [id, setId] = useState(editing?.id ?? ''), [name, setName] = useState(start?.name ?? ''), [shipFrom, setShipFrom] = useState(start?.shipFrom ?? ''), [zones, setZones] = useState(zonesText(start))
  const [rows, setRows] = useState<Row[]>(start?.services.map(service => rowOf(service, !!start.zones.length)) ?? [blankRow]), [pickup, setPickup] = useState(start?.pickup ?? true), [delivery, setDelivery] = useState(start?.delivery ?? true), [problem, setProblem] = useState('')
  const [estimates, setEstimates] = useState(!!start?.calendar)
  const [cutoff, setCutoff] = useState(start?.calendar?.cutoff ?? '14:00'), [handlingDays, setHandlingDays] = useState(String(start?.calendar?.handlingDays ?? 0))
  const [businessDays, setBusinessDays] = useState(start?.calendar?.businessDays ?? [1, 2, 3, 4, 5]), [holidays, setHolidays] = useState(start?.calendar?.holidays.join('\n') ?? '')
  const change = (index: number, patch: Partial<Row>) => setRows(rows.map((row, at) => at === index ? { ...row, ...patch } : row))
  async function save(event: FormEvent) {
    event.preventDefault(); setProblem('')
    try {
      const calendar = estimates ? { cutoff, handlingDays: Number(handlingDays), businessDays, holidays: holidays.split(/\s+/).filter(Boolean) } : undefined
      const served = zonesOf(zones)
      if (await run('shipping.profile.save', { id, ...(editing ? { revision: editing.revision } : {}), value: { name, ...(shipFrom.trim() ? { shipFrom } : {}), zones: served, services: rows.map(row => serviceOf(row, !!served.length)), pickup, delivery, calendar } })) done()
    }
    catch (error) { setProblem(error instanceof Error ? error.message : 'Review the profile.') }
  }
  return <form className="st-stack st-editor" onSubmit={event => void save(event)} aria-label={editing ? `Edit profile ${editing.value.name}` : 'New shipping profile'}>
    <h3>{editing ? `Edit ${editing.value.name}` : 'New shipping profile'}</h3>
    <div className="st-editor-grid"><label>Profile name<input required maxLength={80} value={name} disabled={busy} onChange={event => setName(event.target.value)} /></label>
      <label>Profile ID<input required maxLength={80} pattern="[a-z0-9]+(-[a-z0-9]+)*" value={id} disabled={busy || !!editing} placeholder="oversized" onChange={event => setId(event.target.value)} /></label>
      <label>Ships from<input maxLength={120} value={shipFrom} disabled={busy} placeholder="Warehouse" onChange={event => setShipFrom(event.target.value)} /></label></div>
    <label>Zones the shipped services serve (one per line, name: {postalWord} prefixes)<textarea rows={3} value={zones} disabled={busy} placeholder="East coast: 0, 1, 2, 3" onChange={event => setZones(event.target.value)} /></label>
    <p className="st-small">Leave zones empty to serve every {adjectives([homeCountry], 'and')} {postalName()}. A prefix is one to {homeCountry === 'US' ? 'five' : 'four'} leading digits. To charge a different rate per region, name the zones each service is for.{shipsTo.length > 1 && ` Zones apply to ${countryName(homeCountry)}; with zones, choose the other countries on each service.`}</p>
    <fieldset className="st-stack" disabled={busy}><legend>Delivery estimates</legend>
      <label className="st-checkbox"><input type="checkbox" checked={estimates} onChange={event => setEstimates(event.target.checked)} />Show estimated delivery dates</label>
      {estimates && <>
        <div className="st-editor-grid"><label>Handling cutoff ({timeZone})<input required type="time" value={cutoff} onChange={event => setCutoff(event.target.value)} /></label>
          <label>Handling business days<input required type="number" min="0" max="60" step="1" value={handlingDays} onChange={event => setHandlingDays(event.target.value)} /></label></div>
        <fieldset className="st-editor-grid"><legend>Business days</legend>{weekdays.map(([day, label]) => <label className="st-checkbox" key={day}><input type="checkbox" checked={businessDays.includes(day)} onChange={event => setBusinessDays(days => event.target.checked ? [...days, day] : days.filter(value => value !== day))} />{label}</label>)}</fieldset>
        <label>Holidays (YYYY-MM-DD, one per line)<textarea rows={3} value={holidays} onChange={event => setHolidays(event.target.value)} /></label>
        <p className="st-small">Orders placed at or after the cutoff start handling on the next business day. Handling and transit both skip holidays and days the shop is closed.</p>
      </>}
    </fieldset>
    <fieldset className="st-stack" disabled={busy}><legend>Allowed shipped services</legend>
      {rows.map((row, index) => <div className="st-editor-grid" key={index}>
        <label>Service {index + 1} code<input required maxLength={40} pattern="[a-z0-9]+(-[a-z0-9]+)*" value={row.code} placeholder="ups-ground" onChange={event => change(index, { code: event.target.value })} /></label>
        <label>Service {index + 1} name<input required maxLength={80} value={row.name} placeholder="UPS Ground" onChange={event => change(index, { name: event.target.value })} /></label>
        <label>Service {index + 1} rate<select value={row.rate} onChange={event => change(index, { rate: event.target.value as Rate['type'] })}><option value="flat">Flat</option><option value="free">Free</option><option value="weight">By weight</option><option value="price">By price</option></select></label>
        {row.rate === 'flat' && <label>Service {index + 1} flat charge · {currencyCode}<input required inputMode="decimal" value={row.amount} onChange={event => change(index, { amount: event.target.value })} /></label>}
        {(row.rate === 'weight' || row.rate === 'price') && <label>Service {index + 1} bands (limit{row.rate === 'weight' ? ' in grams' : ` in ${currencyCode}`}=charge in {currencyCode}, one per line)<textarea rows={3} required value={row.tiers} placeholder={row.rate === 'weight' ? '500=4.00' : '50=5.00'} onChange={event => change(index, { tiers: event.target.value })} /></label>}
        <label>Service {index + 1} handling fee · {currencyCode}<input inputMode="decimal" value={row.handling} placeholder="None" onChange={event => change(index, { handling: event.target.value })} /></label>
        <label>Service {index + 1} surcharge per item · {currencyCode}<input inputMode="decimal" value={row.surcharge} placeholder="None" onChange={event => change(index, { surcharge: event.target.value })} /></label>
        <label>Service {index + 1} zones (one name per line)<textarea rows={2} value={row.zones} placeholder="Every zone" onChange={event => change(index, { zones: event.target.value })} /></label>
        {shipsTo.length > 1 && <fieldset><legend>Service {index + 1} delivers to</legend>{shipsTo.map(code => <label className="st-checkbox" key={code}><input type="checkbox" checked={row.countries.includes(code)} onChange={event => change(index, { countries: event.target.checked ? [...row.countries, code] : row.countries.filter(value => value !== code) })} />{countryName(code)}</label>)}</fieldset>}
        {estimates && <>
          <label>Service {index + 1} minimum transit business days<input type="number" min="0" max="60" step="1" required={row.transitMax !== ''} value={row.transitMin} onChange={event => change(index, { transitMin: event.target.value })} /></label>
          <label>Service {index + 1} maximum transit business days<input type="number" min={row.transitMin || '0'} max="60" step="1" required={row.transitMin !== ''} value={row.transitMax} onChange={event => change(index, { transitMax: event.target.value })} /></label>
        </>}
        <button type="button" className="st-secondary" onClick={() => setRows(rows.filter((_, at) => at !== index))}>Remove service {index + 1}</button>
      </div>)}
      <div className="st-actions"><button type="button" className="st-secondary" disabled={rows.length >= 20} onClick={() => setRows([...rows, blankRow])}>Add a service</button></div>
      {estimates && <p className="st-small">Leave both transit fields blank for any service that offers no estimate.</p>}
      <p className="st-small">With no shipped service the profile is pickup or local delivery only: a basket holding one of its items cannot ship.</p>
    </fieldset>
    <fieldset className="st-stack" disabled={busy}><legend>Other ways to receive these products</legend>
      <label className="st-checkbox"><input type="checkbox" checked={pickup} onChange={event => setPickup(event.target.checked)} />Allow local pickup</label>
      <label className="st-checkbox"><input type="checkbox" checked={delivery} onChange={event => setDelivery(event.target.checked)} />Allow local delivery</label></fieldset>
    {problem && <div className="st-notice st-error" role="alert">{problem}</div>}
    <div className="st-actions"><button disabled={busy}>Save profile</button><button type="button" className="st-secondary" disabled={busy} onClick={done}>Cancel</button></div>
  </form>
}
