import { useEffect, useState } from 'react'
import { errorMessage, money, request } from './api'
import { adjectives, countryName, countryPart, delivers, homeCountry, placeName, postalHint, postalKey, postalLabel, postalName, shipsTo } from '../market'
import type { DeliveryEstimate } from '../model'
import type { Quote } from '../shipping-quote'

type QuoteLine = { sku: string; quantity: number; personalization?: Record<string, string> }
/** Names the destination country in a shipping choice where the shop's postal codes need it. */
export const destination = (country: string) => delivers(country) ? countryPart(country) : {}
const dates = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
export const deliveryEstimateLabel = ({ earliest, latest }: DeliveryEstimate) => dates.formatRange(new Date(earliest), new Date(latest))
/** The shop's shipping options for a basket and destination. A single unambiguous service needs no choice. */
export function useShippingQuote(lines: QuoteLine[], zip: string, initialService = '', country: string = homeCountry) {
  const [result, setResult] = useState<{ key: string; quote?: Quote; problem?: string }>(), [picked, setPicked] = useState(initialService), [revision, setRevision] = useState(0)
  const postalCode = postalKey(country, zip), to = { ...(delivers(country) ? { country } : {}), postalCode }, key = JSON.stringify({ lines, ...to, revision })
  const current = result?.key === key ? result : undefined, quote = current?.quote
  useEffect(() => {
    if (!lines.length) return
    let active = true
    request<Quote>('/api/stall/shipping/quote', { lines, ...to })
      .then(quote => { if (active) setResult({ key, quote }) }).catch(error => { if (active) setResult({ key, problem: errorMessage(error) }) })
    return () => { active = false }
  }, [key])
  // One shipped service with nothing to ask needs no choice; pickup and delivery are always chosen by the shopper.
  const unasked = !!quote && quote.services.length === 1 && ['ship', 'digital'].includes(quote.services[0].kind) && !quote.needsPostalCode
  const chosen = quote?.services.find(service => service.code === picked) ?? (unasked ? quote!.services[0] : undefined)
  return { quote, chosen, picked, setPicked, problem: current?.problem, loading: !!lines.length && !current, unasked, reload: () => setRevision(value => value + 1) }
}
export function ShippingChoice({ state, zip, country = homeCountry, setZip, busy }: { state: ReturnType<typeof useShippingQuote>; zip: string; country?: string; setZip?: (value: string) => void; busy: boolean }) {
  const { quote, chosen, setPicked, problem, loading, unasked } = state
  if (chosen?.kind === 'digital') return null
  return <div className="st-stack" aria-label="Shipping options">
    {setZip && (quote?.needsPostalCode || zip) && <label>{postalLabel(country)} for shipping options<input inputMode="numeric" autoComplete="postal-code" maxLength={10} value={zip} disabled={busy} onChange={event => setZip(event.target.value)} /></label>}
    {zip && delivers(country) && !postalKey(country, zip) && <p className="st-small" role="status">{postalHint(country)}</p>}
    {zip && !delivers(country) && <p className="st-small" role="status">This shop delivers to {adjectives(shipsTo, 'and')} addresses.</p>}
    {loading && <p role="status" className="st-small">Checking shipping options…</p>}
    {problem && <div className="st-notice st-error" role="alert">{problem} <button type="button" className="st-link" disabled={busy} onClick={state.reload}>Check again</button></div>}
    {quote?.notes.map(note => <div className="st-notice" role="status" key={note}>{note}</div>)}
    {!!quote?.unserved.length && <ul className="st-small">{quote.unserved.map(line => <li key={line.sku}>{line.name} is not served at this {postalName(country)} ({line.profile}).</li>)}</ul>}
    {quote && !unasked && !!quote.services.length && <fieldset className="st-stack" disabled={busy}><legend>Delivery option</legend>
      {quote.services.map(service => <label className="st-checkbox" key={service.code}><input type="radio" name="shipping-service" checked={chosen?.code === service.code} onChange={() => setPicked(service.code)} /><span>{service.name} · {money(service.cents)}{service.estimate && <small className="st-line-detail">Estimated delivery {deliveryEstimateLabel(service.estimate)}</small>}{service.detail && <small> {service.detail}</small>}</span></label>)}</fieldset>}
    {unasked && chosen?.estimate && <p className="st-small">Estimated delivery {deliveryEstimateLabel(chosen.estimate)}</p>}
  </div>
}

export function ProductDelivery({ lines }: { lines: QuoteLine[] }) {
  const [zip, setZip] = useState('')
  const [editingZip, setEditingZip] = useState(false)
  const { quote, loading, problem } = useShippingQuote(lines, zip)
  const estimates = quote?.services.filter(service => service.estimate) ?? []
  const showZip = quote?.estimateNeedsPostalCode || zip || editingZip
  if (!lines.length || (!showZip && !estimates.length)) return null
  return <div className="st-stack" aria-live="polite">
    {showZip && <label>{shipsTo.length > 1 && `${adjectives([homeCountry], 'and')} `}{postalLabel()} for delivery estimates<input inputMode="numeric" autoComplete="postal-code" maxLength={10} value={zip} onChange={event => setZip(event.target.value)} onFocus={() => setEditingZip(true)} onBlur={() => setEditingZip(false)} /></label>}
    {showZip && loading && <p className="st-small">Checking delivery estimates…</p>}
    {showZip && problem && <p className="st-small">{problem}</p>}
    {quote?.unserved.map(line => <p key={line.sku} className="st-small">{line.name} does not ship to {quote.postalCode ? placeName(homeCountry, quote.postalCode) : countryName(homeCountry)}.</p>)}
    {estimates.map(service => <p className="st-small" key={service.code}>Estimated delivery {deliveryEstimateLabel(service.estimate!)} · {service.name}</p>)}
  </div>
}
