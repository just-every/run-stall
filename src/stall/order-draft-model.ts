import type { Line, Order, OrderShipping } from './model'

export type DraftValue = {
 customerEmail: string
 shippingDetails: NonNullable<Order['shippingDetails']>
 lines: Line[]
 shippingCents: number
 shipping: OrderShipping
 totalCents: number
 paymentInstructions: string
 pierOrigin: string
 pierCustomerId: string
}

export type OrderDraft = Omit<DraftValue,'pierOrigin'|'pierCustomerId'> & {
 id: string
 revision: string
 invoiceState: 'unshared'|'shared'|'opened'|'expired'|'paid'
 invoiceExpiresAt: string|null
 orderId: string|null
}

export type InvoiceLink = { url: string; expiresAt: string }

export type Invoice = {
 lines: Pick<Line,'sku'|'name'|'quantity'|'unitCents'|'variant'>[]
 shippingCents: number
 totalCents: number
 paymentInstructions: string
 expiresAt: string
}
