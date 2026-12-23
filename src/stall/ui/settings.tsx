import { useState } from 'react'
import { currencyCode, shopCurrency, taxInPrices } from '../market'
import { permits } from '../permissions'
import { StorefrontThemeEditor } from './theme-editor'
import { BankTransferSettings } from './bank-transfer'
import { TaxCommerceControls } from './tax-commerce'
import { TaxSettings } from './tax-settings'
import { TaxReports } from './tax-reports'
import { Workflows } from './workflows'
import { RiskReview } from './risk-review'
import { ReturnPolicy } from './return-policy'
import { StaffAccess } from './staff-access'
// Settings: provider connections and the signed-in account for everyone; agent
// access, the data archive and customer erasure for the owner.
import type { Run, State } from './types'
import { Badge, Notice, Section } from './primitives'
import { Portability } from './portability'
import { AgentCredential } from './agent-credential'
import { CustomerErasure } from './data'
import { ConnectPier, ConnectStripe } from './connect-forms'
import { Operations } from './operations'
import { BusinessExports } from './business-exports'
import { ShippingCharge } from './shipping-charge'
import { ShopTimeZone } from './time-zone'
import { AgentMail } from './order-mail'
import { defaultTimeZone } from './presentation'
import { ProviderBoundaries } from './provider-boundaries'

const providerRows: Record<string, [string, string]> = { pier: ['Pier stock', 'Catalog stock, reservations and shipping'], stripe: ['Stripe checkout', 'Hosted checkout and refunds on your Stripe account'], webhook: ['Payment confirmations', 'Signed Stripe webhooks'] }
/** Each connection's name and job. A shop on this computer confirms payments by asking Stripe. */
export const providers = (state: State): Record<string, [string, string]> => state.connectionDetails?.stripe.local && !state.connectionDetails.stripe.webhook ? { ...providerRows, webhook: ['Payment confirmations', 'Stall asks Stripe; webhooks are for an online shop'] } : providerRows
export function Settings({ state, owner, busy, run, reload }: { state: State; owner: boolean; busy: boolean; run: Run; reload: () => Promise<void> }) {
  const [taxChanges, setTaxChanges] = useState(0), stripeMode = state.connectionDetails?.stripe.mode
  const canEditTheme = !state.actor.agent && permits({ ...state.actor, agent: false }, 'admin')
  if (!['owner', 'admin'].includes(state.actor.role)) {
    const account = <Section title="Your staff account"><p>{state.actor.email} · {state.actor.staffRole?.replace('_',' ')}</p><p>Your permissions are checked on every action. Ask the owner to change your shop role.</p><a href="/auth/settings/identity">Account settings</a><Workflows settings={state} />{state.actor.staffRole==='administrator'&&<ShopTimeZone timeZone={state.timeZone??defaultTimeZone} busy={busy} run={run} />}</Section>
    return canEditTheme ? <div className="st-settings"><StorefrontThemeEditor />{account}</div> : account
  }
  const missing = Object.entries(state.connections).flatMap(([name, ready]) => ready ? [] : [providers(state)[name]?.[0] ?? name])
  return <div className="st-settings">
    <h1>Settings</h1>
    {canEditTheme && <StorefrontThemeEditor />}
    <Section id="connections" title="Provider connections">
      <p>Stall is <a href="https://github.com/just-every/run-stall/blob/main/LICENSE" target="_blank" rel="noreferrer">free and open source under the MIT license</a>. No Stall license key, subscription, seat, product, order or revenue limit is required. Connected providers and hosting charge you under their own pricing.</p>
      <ul className="st-connections">{Object.entries(state.connections).map(([name, ready]) => <li key={name}><div><strong>{providers(state)[name]?.[0] ?? name}</strong><small>{providers(state)[name]?.[1]}</small></div><Badge value={ready ? 'Configured' : 'Setup required'} tone={ready ? undefined : 'need'} /></li>)}</ul>
      <p>Pier holds stock and records what ships. Pick, pack and dispatch in Pier for warehouse work; Stall checks Pier when Orders refreshes and shows its shipment references and tracking. If you arrange delivery yourself, prepare and approve shipping in Stall to record that dispatch in Pier. Choose one place to dispatch each order.</p>
      {!!missing.length && <Notice>Still to connect: {missing.join(', ')}.</Notice>}
      {owner && <><ProviderBoundaries /><ConnectPier state={state} busy={busy} run={run} /><ConnectStripe state={state} busy={busy} run={run} taxChanges={taxChanges} /></>}
      <p className="st-small"><a href="https://github.com/just-every/run-stall/blob/main/docs/CONNECTIONS.md" target="_blank" rel="noreferrer">Pier and Stripe connection guide</a> · <a href="https://docs.stripe.com/checkout/quickstart" target="_blank" rel="noreferrer">Stripe setup guide</a></p>
    </Section>
    {!state.actor.agent && <ShopTimeZone timeZone={state.timeZone ?? defaultTimeZone} busy={busy} run={run} />}
    {!state.actor.agent && <AgentMail on={!!state.agentMail} busy={busy} run={run} />}
    {owner && (state.shippingCents == null ? <Section title="Shipping charge"><p>Shipping is priced by profiles. <a href="#shipping">Edit shipping profiles</a>.</p></Section> : <ShippingCharge shippingCents={state.shippingCents} busy={busy} run={run} />)}
    {owner && state.bankTransferSettings && <BankTransferSettings settings={state.bankTransferSettings} busy={busy} run={run} />}
    {owner && (shopCurrency === 'usd' ? <><TaxSettings /><TaxCommerceControls key={stripeMode ?? 'none'} onChange={() => setTaxChanges(count => count + 1)} /><TaxReports /></> : <Section title="Tax settings"><p>Taxed sales cannot be turned on in this shop. Stripe Tax calculates US sales tax in US dollars, and this shop sells in {currencyCode}.{taxInPrices ? `Your prices include ${taxInPrices.name}, number ${taxInPrices.number}. Each order records the ${taxInPrices.name} it holds, and the receipt shows it.` : 'Customers pay the prices you enter, and no tax is recorded on their orders. If your prices include a tax such as GST, ask your agent to name it in src/branding.json, as Extend your shop describes. Orders and receipts then record it.'}</p></Section>)}
    <RiskReview state={state} busy={busy} run={run} />
    <ReturnPolicy busy={busy} run={run} />
    <Workflows settings={state} />
    <Operations />
    <Section title="Your account"><div className="st-row"><p>{state.people[state.actor.id] ?? state.actor.email}<small>{state.actor.email} · {state.actor.role}</small></p><a className="st-button st-secondary" href="/auth/settings/identity">Account settings</a></div></Section>
    {owner && <><StaffAccess run={run} busy={busy} /><AgentCredential /><BusinessExports /><Portability reload={reload} /><CustomerErasure busy={busy} run={run} /></>}
  </div>
}
