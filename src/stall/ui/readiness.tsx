// Before the first order: what the shop still needs to take one, read from the
// installation's recorded connections and published products.
import type { State } from './types'
import { Badge } from './primitives'
import { SalesTaxLimit } from './sales-tax-limit'
import { providers } from './settings'

export function Readiness({ state }: { state: State }) {
  const published = state.products.filter(product => product.value.approval && product.value.active).length
  const stripeReady = state.connections.stripe && state.connections.webhook
  const methods = [stripeReady && 'Stripe', state.bankTransferAvailable && 'bank transfer'].filter(Boolean)
  const steps: { label: string; detail: string; ready: boolean; href: string }[] = [
    { label: 'Published products', detail: published ? `${published} of ${state.products.length} on the shop` : state.products.length ? `${state.products.length} waiting for approval` : 'Move them in from your old shop or prepare one', ready: published > 0, href: state.products.length ? '#products' : '#move-in' },
    { label: providers(state).pier[0], detail: providers(state).pier[1], ready: state.connections.pier, href: '#connections' },
    { label: 'Checkout payments', detail: methods.length ? `Accepting ${methods.join(' and ')}` : 'Connect Stripe or enable bank transfer', ready: !!methods.length, href: '#settings' },
  ]
  const left = steps.filter(step => !step.ready).length
  return <div className="st-panel-body st-readiness">
    <div className="st-panel-head"><h2>Before your first order</h2></div>
    <SalesTaxLimit />
    <p className="st-small">{left ? `${left} of ${steps.length} still to do. Checkout opens on the shop once each is ready.` : 'Everything is ready. Orders appear here as shoppers place them.'}</p>
    <ul className="st-connections">{steps.map(step => <li key={step.label}><div><a href={step.href}><strong>{step.label}</strong></a><small>{step.detail}</small></div><Badge value={step.ready ? 'Ready' : 'Setup required'} tone={step.ready ? undefined : 'need'} /></li>)}</ul>
    <p className="st-small">Open <a href="/shop">the shop</a> to see what customers see.</p>
  </div>
}
