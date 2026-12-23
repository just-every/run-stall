import { allocate } from './analytics/money'
import { homeCountry, taxInPrices } from './market'
import type { Order } from './model'

/** The tax an order's prices held on the day it was placed. `percent` is 0 when none applied, as for an export. */
export type IncludedTax = { name: string; percent: number; number: string }

/** What a new order to this country records; nothing when the shop's market names no tax. */
export function includedTaxTo(country: string = homeCountry): { includedTax?: IncludedTax } {
 if (!taxInPrices) return {}
 const { name, percent, number, countries } = taxInPrices
 return { includedTax: { name, number, percent: countries.some(code => code === country) ? percent : 0 } }
}

/** The part of a tax-inclusive amount that is tax. */
export const taxInside = (cents: number, { percent }: IncludedTax) => Math.round(cents * percent / (100 + percent))

/** The tax still held in an order after its completed refunds. */
export const includedTaxLeft = (order: Pick<Order, 'totalCents'>, tax: IncludedTax, refundedCents: number) => taxInside(order.totalCents - refundedCents, tax)

/** The tax one refund returns. Refunds of a whole order return its tax to the cent. */
export function includedTaxRefunded(order: Pick<Order, 'totalCents' | 'refunds'>, tax: IncludedTax, index: number) {
 const before = order.refunds.slice(0, index).filter(refund => refund.status === 'pending' || refund.status === 'succeeded')
  .reduce((sum, refund) => sum + refund.amountCents, 0)
 return includedTaxLeft(order, tax, before) - includedTaxLeft(order, tax, before + order.refunds[index].amountCents)
}

/** Share a tax amount over lines, so the lines add up to it. */
export const shareTax = <T extends { cents: number }>(parts: T[], taxCents: number, { percent }: IncludedTax) => {
 const shares = allocate(taxCents, parts.map(part => part.cents))
 return parts.map((part, index) => ({ ...part, tax: shares[index], taxRate: String(percent) }))
}

/** "Includes GST: $11.23", or that this delivery holds none. */
export const includedTaxLine = (tax: IncludedTax, cents: number, money: (cents: number) => string) =>
 tax.percent ? `Includes ${tax.name}: ${money(taxInside(cents, tax))}` : `No ${tax.name} charged on this delivery`
