import { addressLine, addressUndecided } from './address-change'
import { cityLine, plainMoney } from './market'
import { fail, physicalLines, type Order } from './model'
import type { ShippingBatch } from './shipping-batch-model'
import { readOrder } from './store'

const esc = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`)
function slip(order: Order, heading: 'h1' | 'h2', reference?: string) {
 const to = order.shippingDetails, shopper = order.shopper
 const showPrices = !shopper?.giftReceipt
 const rows = physicalLines(order.lines).map(line => {
  const variant = Object.entries(line.variant ?? {}).map(([name, value]) => `${name}: ${value}`).join(', ')
  const answers = (line.personalization ?? []).map(answer => {
   const value = answer.fileId ? `<a href="/api/stall/uploads/${esc(answer.fileId)}">${esc(answer.value)}</a>` : esc(answer.value)
   const addOn = showPrices && answer.addOnCents ? ` (+${plainMoney(answer.addOnCents, order.currency)} each)` : ''
   return `<br><small>${esc(answer.label)}: ${value}${addOn}</small>`
  }).join('')
  return `<tr><td>${esc(line.sku)}</td><td>${esc(line.name)}${variant ? `<br><small>${esc(variant)}</small>` : ''}${answers}</td><td>${line.quantity}</td>${showPrices ? `<td>${plainMoney(line.unitCents, order.currency)}</td>` : ''}</tr>`
 }).join('')
 const address = to ? `<p>Ship to:<br>${esc(to.name)}<br>${esc(to.address.line1)}${to.address.line2 ? `<br>${esc(to.address.line2)}` : ''}
  <br>${esc(cityLine(to.address))}<br>${esc(to.address.country)}</p>` : '<p>No shipping address recorded.</p>'
 return `<section class="slip"><${heading}>Packing slip</${heading}><p>Order ${order.movedFrom?.recordId ? `${esc(order.movedFrom.recordId)} · ` : ''}${esc(order.id)} · ${esc(order.createdAt.slice(0, 10))}</p>
  ${addressUndecided(order) ? `<p><strong>Do not send yet.</strong> ${esc(addressLine(order))} Decide on the order first.</p>` : ''}
  ${reference ? `<p>Tracking reference: ${esc(reference)}</p>` : ''}${address}
  ${shopper?.note ? `<p>Order note: ${esc(shopper.note)}</p>` : ''}
  ${shopper?.giftMessage ? `<p>Gift message: ${esc(shopper.giftMessage)}</p>` : ''}
  <table><caption>Items to pack</caption><thead><tr><th scope="col">SKU</th><th scope="col">Item</th><th scope="col">Qty</th>${showPrices ? '<th scope="col">Unit price</th>' : ''}</tr></thead><tbody>${rows}</tbody></table></section>`
}

function printDocument(title: string, content: string) {
 const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>body{font:16px/1.5 system-ui,sans-serif;margin:2rem;max-width:60rem}table{border-collapse:collapse;width:100%}td,th{border:1px solid #888;padding:.4rem;text-align:left}small{color:#333}.slip+.slip{margin-top:2rem}@media print{a{color:inherit}.batch .slip{break-before:page}.print-help{display:none}tr{break-inside:avoid}}</style><main>${content}</main></html>`
 return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; img-src 'none'" } })
}

export async function packingSlip(db: D1Database, orderId: string): Promise<Response> {
 const order = await readOrder(db, orderId)
 return printDocument(`Packing slip ${order.id.slice(0, 8)}`, slip(order, 'h1'))
}

export async function packingBatch(db: D1Database, batch: ShippingBatch): Promise<Response> {
 const totals = new Map<string, { name: string; quantity: number }>()
 const slips = []
 for (const entry of batch.eligible) {
  const order = await readOrder(db, entry.orderId)
  if (!batch.approval && order.revision !== entry.revision) fail('CHANGED', 'An order changed. Review the batch again before printing.')
  for (const line of order.lines) {
   const quantity = (totals.get(line.sku)?.quantity ?? 0) + line.quantity
   totals.set(line.sku, { name: line.name, quantity })
  }
  slips.push(slip(order, 'h2', entry.reference))
 }
 const rows = [...totals].sort(([a], [b]) => a.localeCompare(b))
  .map(([sku, item]) => `<tr><td>${esc(sku)}</td><td>${esc(item.name)}</td><td>${item.quantity}</td></tr>`).join('')
 return printDocument('Batch pick list and packing slips', `<div class="batch"><h1>Batch pick list</h1><p>${batch.eligible.length} orders</p><p class="print-help">Use your browser’s print command for the pick list and all packing slips.</p><table><thead><tr><th scope="col">SKU</th><th scope="col">Item</th><th scope="col">Total qty</th></tr></thead><tbody>${rows}</tbody></table>${slips.join('')}</div>`)
}
