import { addressLine, addressUndecided } from '../address-change'
import { useCan } from './authority'
import { shortId, usePerson, When } from './presentation'
import type { Order, Run } from './types'

/** The customer paid for a parcel to one postal code and typed another at Stripe. The goods are set aside; a person says what happens. */
export function AddressDecision({ order, busy, run, canApprove }: { order: Order; busy: boolean; run: Run; canApprove: boolean }) {
  const can = useCan(), person = usePerson(), line = addressLine(order), decision = order.addressChange?.decision
  if (!line) return null
  const open = addressUndecided(order) && canApprove && can('order.address.decide') && ['paid', 'reserved', 'shortfall'].includes(order.status)
  const decide = (choice: 'send' | 'ask') => void run('order.address.decide', { orderId: order.id, revision: order.revision, choice })
  const mail = `mailto:${encodeURIComponent(order.customerEmail ?? '')}?subject=${encodeURIComponent(`Your order ${shortId(order.id)}: which address?`)}`
  return <div className="st-stack" role="group" aria-label="Different delivery address">
    <p>{line}</p>
    {decision && <p className="st-small">{decision.choice === 'send' ? 'Sent anyway: decided by' : 'Customer asked by'} {person(decision.by)} · <When at={decision.at} /></p>}
    {open && <>
      <div className="st-actions">
        <button type="button" disabled={busy} onClick={() => decide('send')}>Send anyway</button>
        {decision?.choice !== 'ask' && <button type="button" className="st-secondary" disabled={busy} onClick={() => decide('ask')}>I am asking the customer</button>}
        {order.customerEmail && <a href={mail}>Write to {order.customerEmail}</a>}
      </div>
      <p className="st-small">Nothing is sent until you decide. If the customer wants the first postal code after all, correct the address below. To cancel, open More actions.</p>
    </>}
  </div>
}
