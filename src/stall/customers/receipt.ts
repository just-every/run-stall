import { money as inCurrency } from '../market'
import pdfMake from 'pdfmake/build/pdfmake'
import fonts from 'pdfmake/build/vfs_fonts'
import { fail, hasReceipt, type Order } from '../model'
import { lineDetail } from '../order-mail'
import { businessTimeZone } from '../preferences'

// The Worker uses bundled fonts. Receipt fields are plain text throughout.
pdfMake.addVirtualFileSystem(fonts)
pdfMake.setUrlAccessPolicy(() => false)

export async function receiptResponse(db: D1Database, order: Order): Promise<Response> {
 if (!hasReceipt(order)) fail('NOT_FOUND', 'No paid receipt is available for this order.', 404)

 const zone = await businessTimeZone(db), money = (cents: number) => inCurrency(cents, order.currency)
 const paid = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short', timeZone: zone }).format(new Date(order.payment.paidAt))
 const subtotal = order.lines.reduce((sum, line) => sum + line.quantity * line.unitCents, 0)
 // discountCents includes shipping promotions. Show the original shipping charge
 // alongside the full discount so even older free-shipping snapshots reconcile.
 const shipping = order.promotion?.originalShippingCents ?? order.shippingCents ?? 0
 const totals = [
  ['Subtotal', money(subtotal)],
  ['Shipping', money(shipping)],
  ['Discounts', money(0 - (order.promotion?.discountCents ?? 0))],
  ['Tax', order.tax ? money(order.tax.taxCents) : 'None recorded'],
  [`Paid total (${order.currency.toUpperCase()})`, money(order.totalCents)],
 ]
 const pdf = pdfMake.createPdf({
  pageSize: 'LETTER',
  info: { title: 'Receipt for order ' + order.id, creationDate: new Date(order.payment.paidAt) },
  defaultStyle: { fontSize: 11 },
  content: [
   { text: 'Payment receipt', fontSize: 22, bold: true },
   { text: 'Order ' + order.id, margin: [0, 10, 0, 2] },
   { text: `Paid ${paid} (${zone})`, margin: [0, 0, 0, 18] },
   { layout: 'lightHorizontalLines', table: {
    headerRows: 1, widths: ['*', 'auto', 'auto', 'auto'],
    body: [
     ['Item', 'Qty', 'Unit price', 'Amount'].map(text => ({ text, bold: true })),
     ...order.lines.map(line => [
      { text: [line.name, line.sku, ...lineDetail(line, order.currency)].join('\n'), wordBreak: 'break-all' as const },
      String(line.quantity), money(line.unitCents), money(line.unitCents * line.quantity),
     ]),
    ],
   } },
   { margin: [0, 16, 0, 0], unbreakable: true, layout: 'noBorders', table: {
    widths: ['*', 'auto'], body: totals.map(([label, amount], index) => [
     { text: label, bold: index === totals.length - 1 },
     { text: amount, alignment: 'right', bold: index === totals.length - 1 },
    ]),
   } },
  ],
 })
 return new Response(new Uint8Array(await pdf.getBuffer()), { headers: {
  'Content-Type': 'application/pdf',
  'Content-Disposition': `attachment; filename="receipt-${order.id}.pdf"`,
  'Cache-Control': 'private, no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex, nofollow',
 } })
}
