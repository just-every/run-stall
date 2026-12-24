import type { Order } from './model'

const string = { type: 'string' }
/** What an agent sees of the refunds of this payment that were made in Stripe itself and that no person has recorded yet. */
export const stripeRefundSchema = { type: 'array', items: { type: 'object' as const, additionalProperties: false, required: ['stripeRefundId', 'status', 'amountCents', 'at'], properties: {
 stripeRefundId: string, status: { enum: ['pending', 'succeeded', 'failed'] }, amountCents: { type: 'integer', minimum: 1 }, at: string,
 // The customer's bank took it back. It is pending until the bank decides.
 dispute: { const: true },
} } }
export const stripeRefundView = ({ stripeRefunds }: Pick<Order, 'stripeRefunds'>) => stripeRefunds?.length ? { refundedInStripe: stripeRefunds.map(({ stripeId, amountCents, at, pending, failed, dispute }) =>
 ({ stripeRefundId: stripeId, status: failed ? 'failed' : pending ? 'pending' : 'succeeded', amountCents, at, ...(dispute ? { dispute } : {}) })) } : {}
