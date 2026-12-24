export const staffPaymentLabel='Payment recorded by staff, not confirmed by a payment provider'
export const staffRefundLabel='Refund recorded by staff; Stall moved no money'
export const storeCreditRefundLabel='Refunded to store credit'
/** Someone refunded the payment in Stripe itself, and a person recorded it here. */
export const stripeRefundLabel='Refunded in Stripe'
/** Nobody has recorded it here yet. */
export const unrecordedRefundLabel='Refunded in Stripe, not recorded on the order'
/** The customer's bank took the payment back, and a person recorded it here. */
export const disputeLabel='Lost in a bank dispute'
/** The bank took it back and nobody has recorded that yet. `pending` while the bank decides. */
export const unrecordedDisputeLabel='Taken back by the customer’s bank, not recorded on the order'
/** The money moved in Stripe itself, not through an approval here. */
export const settledInStripe=(refund:{label?:string})=>refund.label===stripeRefundLabel||refund.label===disputeLabel
