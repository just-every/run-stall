import type { Bindings } from '../auth.server'
import { digest } from './access'
import { customerActor, customerSessionGuard } from './customers/account'
import { guestOrder, guestOrderGuard } from './customers/guest-orders'
import { decode, fileHeaders, safeName } from './files'
import { fail, Problem, type Line, type Order } from './model'
import { downloadRefunded } from './refunds'
import { readOrder } from './store'

const downloadLimit = 3
const lifetimeMs = 7 * 24 * 60 * 60 * 1000
const prefix = '/api/stall/downloads/'
const checkoutCookie = (id: string) => 'stall_download_' + id
const unavailable = () => fail('NOT_FOUND', 'This download is unavailable.', 404)
const receipt = (env: Bindings, order: Order) => digest(`${env.SESSION_SECRET}\ncheckout-download\n${order.id}\n${order.checkoutKey}`)

/** Only browser checkout can set this receipt. Stripe's return URL holds no authority. */
export async function checkoutDownloadCookie(env: Bindings, orderId: string) {
 const order = await readOrder(env.DB, orderId)
 if (!env.SESSION_SECRET || !order.lines.some(line => line.digitalFile)) return
 const secure = new URL(env.AUTH_ORIGIN).protocol === 'https:' ? '; Secure' : ''
 return `${checkoutCookie(order.id)}=${await receipt(env, order)}; Path=${prefix}${order.id}; HttpOnly; SameSite=Strict; Max-Age=2592000${secure}`
}

async function downloadAccess(request: Request, env: Bindings, id: string) {
 if (request.headers.has('authorization')) unavailable()
 const token = request.headers.get('x-stall-order-token')
 if (token) {
  const access = await guestOrder(env, token, id)
  return { order: access.order, guard: () => guestOrderGuard(env, access) }
 }
 const order = await readOrder(env.DB, id)
 const name = checkoutCookie(id) + '='
 const cookie = request.headers.get('cookie')?.split(';').map(value => value.trim()).find(value => value.startsWith(name))?.slice(name.length)
 if (env.SESSION_SECRET && cookie && cookie === await receipt(env, order)) return { order }
 const actor = await customerActor(request, env).catch(error => {
  if (error instanceof Problem && [401, 403].includes(error.status)) return unavailable()
  throw error
 })
 if (order.customerEmail?.toLowerCase() !== actor.email.toLowerCase()) unavailable()
 return { order, guard: () => customerSessionGuard(env.DB, actor) }
}

function linkState(order: Order, line: Line, expiresAt: number, used: number) {
 if (downloadRefunded(order, line.sku)) return 'refunded'
 if (expiresAt <= Date.now()) return 'expired'
 if (used >= downloadLimit) return 'exhausted'
 return 'available'
}

export async function downloadResponse(request: Request, env: Bindings, path: string): Promise<Response | null> {
 if (!path.startsWith(prefix)) return null
 const match = /^([a-f0-9-]{36})(?:\/(0|[1-9]\d?))?$/.exec(path.slice(prefix.length))
 if (!match || request.method !== 'GET') return unavailable()
 if (['cross-site', 'same-site'].includes(request.headers.get('sec-fetch-site') ?? '') ||
     (request.headers.has('origin') && request.headers.get('origin') !== env.AUTH_ORIGIN)) return unavailable()
 const [, id, take] = match
 const { order, guard } = await downloadAccess(request, env, id)
 if (order.erasedAt || !order.customerEmail || !order.payment || order.payment.source === 'staff') return unavailable()
 if (order.tax && !order.tax.transactionId) {
  if (order.taxOpen?.code === 'TAX_DESTINATION_CHANGED') fail('TAX_DESTINATION_CHANGED', 'The billing address you paid with differs from the one whose sales tax you reviewed, and its tax is not the same. The shop refunds this payment. Check out again for the new address.')
  fail('TAX_RECOVERY', 'The shop is still confirming sales tax for this order. Contact the shop if your downloads remain unavailable.')
 }
 const expiresAt = Date.parse(order.payment.paidAt) + lifetimeMs
 if (!Number.isFinite(expiresAt)) return unavailable()
 const headers = { 'cache-control': 'private, no-store', 'x-robots-tag': 'noindex, nofollow' }

 if (take === undefined) {
  const usage = (await env.DB.prepare('SELECT line_index,used FROM st_download_uses WHERE order_id=?').bind(id).all<{ line_index: number; used: number }>()).results
  const downloads = order.lines.flatMap((line, index) => {
   if (!line.digitalFile) return []
   const used = usage.find(row => row.line_index === index)?.used ?? 0, state = linkState(order, line, expiresAt, used)
   return [{ name: line.name, fileName: line.digitalFile.name, expiresAt: new Date(expiresAt).toISOString(), remaining: Math.max(0, downloadLimit - used), state, ...(state === 'available' ? { url: prefix + id + '/' + index } : {}) }]
  })
  return Response.json({ downloads }, { headers: fileHeaders('application/json', headers) })
 }

 const index = Number(take), line = order.lines[index]
 if (!line?.digitalFile) return unavailable()
 const state = linkState(order, line, expiresAt, 0)
 if (state !== 'available') fail('DOWNLOAD_UNAVAILABLE', `This download is ${state}.`, 410)
 const file = await env.DB.prepare('SELECT name,data FROM st_digital_files WHERE id=?').bind(line.digitalFile.id).first<{ name: string; data: string }>()
 if (!file) return unavailable()
 const bytes = decode(file.data)

 // The revision fences refunds and erasure. The upsert lets concurrent requests
 // share one budget across checkout, native customer and guest-link access.
 const consume = env.DB.prepare(`
  INSERT INTO st_download_uses(order_id,line_index,used)
  SELECT ?,?,1 WHERE EXISTS(SELECT 1 FROM st_orders WHERE id=? AND revision=?) AND ?>?
  ON CONFLICT(order_id,line_index) DO UPDATE SET used=used+1 WHERE used<?
  RETURNING used
 `).bind(id, index, id, order.revision, expiresAt, Date.now(), downloadLimit)
 const guardStatement = guard?.()
 let consumed: boolean
 if (guardStatement) {
  const [, result] = await env.DB.batch([guardStatement, consume, env.DB.prepare('DELETE FROM st_guard')])
  consumed = result.results.length === 1
 } else consumed = !!await consume.first()
 if (!consumed) {
  const current = await readOrder(env.DB, id)
  if (current.erasedAt) return unavailable()
  const currentState = linkState(current, line, expiresAt, 0)
  if (currentState !== 'available') fail('DOWNLOAD_UNAVAILABLE', `This download is ${currentState}.`, 410)
  if (current.revision !== order.revision) fail('CHANGED', 'The order changed. Refresh the order page and try again.')
  fail('DOWNLOAD_UNAVAILABLE', 'This download is exhausted.', 410)
 }
 return new Response(bytes, { headers: fileHeaders('application/octet-stream', {
  ...headers, 'content-disposition': `attachment; filename="${safeName(file.name)}"`
 }) })
}
