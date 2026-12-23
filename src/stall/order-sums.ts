import type { PromotionSnapshot } from './promotions/model'

/** Postage as first charged and the whole discount. With the lines and any added tax they add up to the order's total,
 * also when a promotion took its amount off the postage. */
export const orderSums = (order: { shippingCents?: number | null; promotion?: PromotionSnapshot }) => ({
 shippingCents: order.promotion?.originalShippingCents ?? order.shippingCents ?? 0,
 discountCents: order.promotion?.discountCents ?? 0,
})
