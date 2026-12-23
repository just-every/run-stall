import { currencyCode } from '../market'
import { PromotionRuleFields,initialRule } from './promotion-rule-fields'
import { PromotionCodes,PromotionCampaign } from './promotion-campaign'
import type { Rule } from '../promotions/rules'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { errorMessage, money, request } from './api'
import { PromotionReport } from './promotion-report'
import { Notice } from './primitives'
import { HydrationUnit } from '../../base/hydration/unit'
import { shortId, useBusinessTime, When } from './presentation'
import { localInstant, minute, shopTime } from '../workflows/time'

type Promotion = { rule:Rule;id: string; revision: string; startsAt: string; endsAt: string; minimumBasketCents: number; maxUsesPerCustomer: number; maxTotalUses: number; maxShippingDiscountCents: number; revokedAt: string | null; reservedUses: number; usedUses: number; reservedDiscountCents: number; usedDiscountCents: number; otherCurrencyUses: number }
type Data = { promotions: Promotion[]; budgetPolicy: string }
const dollars = (cents: number) => (cents / 100).toFixed(2)
function PromotionEditor({ editing, busy, save, close }: { editing?: Promotion; busy: boolean; save: (body: unknown) => Promise<boolean>; close: () => void }) {
  const { timeZone } = useBusinessTime(), week = 7 * 86400000
  const [rule,setRule]=useState<Rule>(editing?.rule??initialRule)
  const [code, setCode] = useState(''), [starts, setStarts] = useState(shopTime(editing ? Date.parse(editing.startsAt) : Date.now(), timeZone)), [ends, setEnds] = useState(shopTime(editing ? Date.parse(editing.endsAt) : Date.now() + week, timeZone))
  // A new promotion's limits stay blank, so nobody saves a cap they did not choose.
  const [minimum, setMinimum] = useState(dollars(editing?.minimumBasketCents ?? 0)), [budget, setBudget] = useState(editing ? dollars(editing.maxShippingDiscountCents) : ''), [customer, setCustomer] = useState(editing ? String(editing.maxUsesPerCustomer) : ''), [total, setTotal] = useState(editing ? String(editing.maxTotalUses) : '')
  // An untouched time keeps its exact instant, also in the hour a clock change repeats.
  const instant = (value: string, saved?: string) => saved && value === shopTime(Date.parse(saved), timeZone) ? saved : new Date(localInstant(value.slice(0, 10), minute(value.slice(11, 16)), timeZone)).toISOString()
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (await save({ rule,...(editing ? { id: editing.id, revision: editing.revision } : {}), ...(rule.method==='code'&&(!editing || code.trim()) ? { code: code.trim() } : {}), startsAt: instant(starts, editing?.startsAt), endsAt: instant(ends, editing?.endsAt), minimumBasketCents: Math.round(Number(minimum) * 100), maxShippingDiscountCents: Math.round(Number(budget) * 100), maxUsesPerCustomer: Number(customer), maxTotalUses: Number(total) })) close()
  }
  return <form className="st-stack st-editor" aria-label={editing ? 'Edit promotion' : 'New promotion'} onSubmit={event => void submit(event)}>
    <h3>{editing ? `Edit promotion ${shortId(editing.id)}` : 'New promotion'}</h3>
    <PromotionRuleFields rule={rule} change={setRule} busy={busy}/>{rule.method==='code'&&<label>{editing ? 'Replacement code (leave blank to keep the current code)' : 'Code'}<input required={!editing} pattern="[A-Za-z0-9][A-Za-z0-9_-]{2,63}" maxLength={64} autoComplete="off" value={code} disabled={busy} onChange={event => setCode(event.target.value)} /></label>}
    <p className="st-small">Keep a copy to share with shoppers. Saved codes cannot be read back.</p>
    <div className="st-form-grid"><label>Starts at · {timeZone}<input required type="datetime-local" value={starts} disabled={busy} onChange={event => setStarts(event.target.value)} /></label><label>Ends at · {timeZone}<input required type="datetime-local" value={ends} disabled={busy} onChange={event => setEnds(event.target.value)} /></label><label>Minimum merchandise subtotal · {currencyCode}<input required type="number" min="0" max="999999.99" step="0.01" value={minimum} disabled={busy} onChange={event => setMinimum(event.target.value)} /></label><label>{rule.type==='free_shipping'?`Total shipping discount budget · ${currencyCode}`:`Total promotion budget · ${currencyCode}`}<input required type="number" min="0.01" max="999999.99" step="0.01" value={budget} disabled={busy} onChange={event => setBudget(event.target.value)} /></label><label>Maximum checkouts per customer<input required type="number" min="1" max="1000000" step="1" value={customer} disabled={busy} onChange={event => setCustomer(event.target.value)} /></label><label>Maximum checkouts in total<input required type="number" min="1" max="1000000" step="1" value={total} disabled={busy} onChange={event => setTotal(event.target.value)} /></label></div>
    <p className="st-small">Set the budget and both checkout limits. They cap what this promotion can cost you if it spreads further than you meant.</p>
    <div className="st-actions"><button disabled={busy}>Save promotion</button><button type="button" className="st-secondary" disabled={busy} onClick={close}>Cancel</button></div>
  </form>
}
export function Promotions() {
  const [data, setData] = useState<Data>(), [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false), [editing, setEditing] = useState<Promotion | null | undefined>()
  const [reportId, setReportId] = useState<string>()
  const lock = useRef(false)
  const load = async () => setData(await request<Data>('/api/stall/promotions'))
  useEffect(() => { void load().catch(error => setError(errorMessage(error))) }, [])
  async function run(path: string, body: unknown) {
    if (lock.current) return false
    lock.current = true; setBusy(true); setError(''); setNotice('')
    try { await request(path, body); await load(); setNotice('Promotion saved. The current limits and usage are shown.'); return true }
    catch (error) { setError(errorMessage(error)); return false }
    finally { lock.current = false; setBusy(false) }
  }
  return <HydrationUnit><section className="st-orders st-stack" aria-labelledby="promotions-title">
    <div className="st-view-head"><h1 id="promotions-title">Promotions</h1></div>
    <p>Create code or automatic promotions with exact budgets, eligible items and combination rules. Paid use is retained after refunds and cancellations.</p><PromotionCampaign/>
    {error && <Notice error>{error}</Notice>}{notice && <Notice>{notice}</Notice>}
    {!data && !error && <p role="status">Loading promotions…</p>}
    {data && <><Notice>{data.budgetPolicy}</Notice><p>All times use your shop time zone. A window ends at the moment you enter, so end a week’s sale at 12:00 AM on the day after.</p>
      <div className="st-actions"><button disabled={busy} onClick={() => { setEditing(null); setNotice('') }}>New promotion</button><button className="st-secondary" disabled={busy} onClick={() => { setError(''); void load().catch(error => setError(errorMessage(error))) }}>Refresh promotions</button></div>
      {editing !== undefined && <PromotionEditor key={editing?.revision ?? 'new'} editing={editing ?? undefined} busy={busy} close={() => setEditing(undefined)} save={body => run('/api/stall/promotions', body)} />}
      {!data.promotions.length && <p>No promotions yet.</p>}
      {data.promotions.map(promotion => <article className="st-panel st-stack" key={promotion.id} aria-label={`Promotion ${promotion.id}`}>
        <h3>{promotion.rule.type==='free_shipping'?'Free shipping':promotion.rule.type==='buy_get'?'Buy X get Y':promotion.rule.type==='product'?'Product discount':'Order discount'}{promotion.rule.valueType==='free'?'':` ${promotion.rule.valueType==='percentage'?`${promotion.rule.value/100}%`:money(promotion.rule.value)} off`} · {promotion.rule.method==='automatic'?'Automatic':'Code'} · {shortId(promotion.id)}</h3><p style={{ overflowWrap: 'anywhere' }}>Reference: {promotion.id}</p>
        <p>{promotion.revokedAt ? 'Revoked' : 'Configured window'} · <When at={promotion.startsAt} /> to <When at={promotion.endsAt} /></p>
        {promotion.otherCurrencyUses > 0 && <Notice>This promotion was used before the shop sold in {currencyCode}. Its budget cannot add up two currencies, so new checkouts do not get it. Create a new promotion.</Notice>}
        <p>Minimum basket: {money(promotion.minimumBasketCents)} · {promotion.maxUsesPerCustomer} checkout(s) per customer · {promotion.maxTotalUses} in total</p>
        <p>Reserved: {promotion.reservedUses} ({money(promotion.reservedDiscountCents)}) · Paid: {promotion.usedUses} ({money(promotion.usedDiscountCents)})</p>
        <p>{promotion.rule.type==='free_shipping'?'Shipping discount budget':'Promotion budget'}: {money(promotion.maxShippingDiscountCents)} · Remaining: {money(promotion.maxShippingDiscountCents - promotion.reservedDiscountCents - promotion.usedDiscountCents)}</p>
        <div className="st-actions"><button className="st-secondary" onClick={() => setReportId(reportId === promotion.id ? undefined : promotion.id)} aria-expanded={reportId === promotion.id}>{reportId === promotion.id ? 'Close usage report' : 'View usage report'}</button></div>
        {promotion.rule.method==='code'&&!promotion.revokedAt&&<PromotionCodes id={promotion.id} revision={promotion.revision}/>}
        {reportId === promotion.id && <PromotionReport key={promotion.id} id={promotion.id} />}
        {!promotion.revokedAt && <div className="st-actions"><button className="st-secondary" disabled={busy} onClick={() => setEditing(promotion)}>Edit promotion</button><button className="st-secondary" disabled={busy} onClick={() => { if (confirm('Revoke this promotion? New checkouts will be refused. Existing allocations remain.')) void run('/api/stall/promotions/revoke', { id: promotion.id, revision: promotion.revision }) }}>Revoke promotion</button></div>}
      </article>)}
    </>}
  </section></HydrationUnit>
}
