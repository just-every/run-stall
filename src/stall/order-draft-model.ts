import type { Currency } from './market'
import type { Line, Order, OrderShipping } from './model'

export type DraftValue = {
 customerEmail: string
 shippingDetails: NonNullable<Order['shippingDetails']>
 lines: Line[]
 shippingCents: number
 shipping: OrderShipping
 totalCents: number
 /** Drafts saved before shops had a market name none. Their prices are in US dollars. */
 currency?: Currency
 paymentInstructions: string
 pierOrigin: string
 pierCustomerId: string
}

export type OrderDraft = Omit<DraftValue,'pierOrigin'|'pierCustomerId'> & {
 id: string
 currency: Currency
 revision: string
 invoiceState: 'unshared'|'shared'|'opened'|'expired'|'paid'
 invoiceExpiresAt: string|null
 orderId: string|null
}

export type InvoiceLink = { url: string; expiresAt: string }

export type Invoice = {
 lines: Pick<Line,'sku'|'name'|'quantity'|'unitCents'>[]
 shippingCents: number
 totalCents: number
 paymentInstructions: string
 expiresAt: string
}
