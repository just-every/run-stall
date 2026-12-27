import { request } from './api'

export const orderPage = (orderId: string) => '/order?checkout=success&orderId=' + encodeURIComponent(orderId)

/** Only a confirmed closure frees the original basket. Paid returns use the usual receipt checks. */
export async function leaveCheckout(orderId: string) {
  try {
    const { status } = await request<{ status: string }>('/api/stall/checkout/leave', { orderId })
    if (status === 'paid') location.replace(orderPage(orderId))
    if (status === 'paid' || status === 'closed') return status
  } catch {
    // A lost reply leaves the payment outcome unknown.
  }
  return 'unknown'
}

export function UnconfirmedPayment({ orderId }: { orderId: string | null }) {
  return <p role="status">
    We couldn’t confirm the payment status. Your payment may still be processing. Do not pay again.{' '}
    {orderId ? <a href={orderPage(orderId)}>Check original payment</a> : <a href="/order">Ask the shop about your order</a>}
  </p>
}
