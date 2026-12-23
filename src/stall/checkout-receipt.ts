import type { Bindings } from '../auth.server'
import { digest } from './access'
import { customerActor } from './customers/account'
import { Problem, type Order } from './model'
import { readOrder } from './store'

const cookieName = (id: string) => 'stall_download_' + id
const receipt = (env: Bindings, order: Order) => digest(`${env.SESSION_SECRET}\ncheckout-download\n${order.id}\n${order.checkoutKey}`)

/** Only browser checkout can set this receipt. An order number, or Stripe's return URL, holds no authority. */
export async function checkoutReceiptCookies(env: Bindings, orderId: string) {
 if (!env.SESSION_SECRET) return []
 const order = await readOrder(env.DB, orderId), value = await receipt(env, order)
 const secure = new URL(env.AUTH_ORIGIN).protocol === 'https:' ? '; Secure' : ''
 const paths = ['/api/stall/checkout',...(order.lines.some(line => line.digitalFile) ? ['/api/stall/downloads/' + order.id] : [])]
 return paths.map(path => `${cookieName(order.id)}=${value}; Path=${path}; HttpOnly; SameSite=Strict; Max-Age=2592000${secure}`)
}

export async function holdsCheckoutReceipt(request: Request, env: Bindings, order: Order) {
 const name = cookieName(order.id) + '='
 const cookie = request.headers.get('cookie')?.split(';').map(value => value.trim()).find(value => value.startsWith(name))?.slice(name.length)
 return !!env.SESSION_SECRET && !!cookie && cookie === await receipt(env, order)
}

/** What was bought is shown to the browser that checked out and to the signed-in buyer. Only they may close its payment page. */
export async function readsCheckout(request: Request, env: Bindings, order: Order) {
 if (await holdsCheckoutReceipt(request, env, order)) return true
 try { return order.customerEmail?.toLowerCase() === (await customerActor(request, env)).email.toLowerCase() }
 catch (error) {
  if (error instanceof Problem && [401, 403].includes(error.status)) return false
  throw error
 }
}
