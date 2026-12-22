import { currencyWords, money, shopCurrency, type OtherCurrencyOrder } from '../market'
import { Notice } from './primitives'
import { shortId } from './presentation'

/** Beside a total: the paid orders it leaves out because they are in another currency. */
export function OtherCurrencies({ orders = [] }: { orders?: OtherCurrencyOrder[] }) {
 return orders.length ? <Notice>These totals are in {currencyWords[shopCurrency]}. Not in them, because nothing is converted: {orders.map((order, index) =>
  <span key={order.orderId}>{index > 0 && ', '}order {shortId(order.orderId)} at {money(order.totalCents, order.currency)}</span>)}.</Notice> : null
}
