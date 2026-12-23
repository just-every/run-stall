import { useContext, useEffect, useState } from 'react'
import { shopCurrency } from '../market'
import { request } from './api'
import { Authority } from './authority'
import { taxedSalesId, type OwnerTaxMode } from './tax-commerce'

/** Said wherever an owner gets a shop ready to take real money. A shop whose prices hold their tax has its own settings. */
export function SalesTaxLimit() {
  const actor = useContext(Authority), asks = shopCurrency === 'usd' && actor.role === 'owner' && !actor.agent
  const [mode, setMode] = useState<OwnerTaxMode>()
  // The warning stays until the shop itself says that live payments collect tax.
  useEffect(() => { if (asks) request<OwnerTaxMode>('/api/stall/tax/commerce').then(setMode, () => {}) }, [asks])
  if (shopCurrency !== 'usd') return null
  const link = <a href={`#${taxedSalesId}`}>Taxed sales</a>
  if (mode?.enabled && mode.live) return <p role="note"><strong>Taxed sales are on for live payments.</strong> Stall adds US sales tax only in states you registered for and added in Stripe. Filing the returns and paying each state stay yours. See {link}.</p>
  return <p role="note"><strong>Stall collects no US sales tax on live payments unless you turn on taxed sales.</strong> {mode?.enabled && 'They are on for test payments only. '}Until then, if you must collect it, every sale here leaves you to pay it yourself. Decide this before the first sale, with your accountant. {asks ? <>You turn it on in Settings, under {link}.</> : 'The owner turns it on in Settings, under Taxed sales.'}</p>
}
