import { shopCurrency } from '../market'

/** Said wherever an owner gets a shop ready to take real money. A shop whose prices hold their tax has its own settings. */
export function SalesTaxLimit() {
  if (shopCurrency !== 'usd') return null
  return <p role="note"><strong>Stall collects no US sales tax on live payments.</strong> If you must collect it, every sale here leaves you to pay it yourself. Decide this before the first sale, with your accountant.</p>
}
