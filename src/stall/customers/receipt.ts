import { money as inCurrency } from '../market'
import pdfMake from 'pdfmake/build/pdfmake'
import fonts from 'pdfmake/build/vfs_fonts'
import { fail, hasReceipt, type Order } from '../model'
import { taxInside } from '../included-tax'
import { lineDetail } from '../order-mail'
import { orderSums } from '../order-sums'
import { shopName } from '../storefront-brand'
import { businessTimeZone } from '../preferences'

// The Worker uses bundled fonts. Receipt fields are plain text throughout.
pdfMake.addVirtualFileSystem(fonts)
pdfMake.setUrlAccessPolicy(() => false)

export async function receiptResponse(db: D1Database, order: Order): Promise<Response> {
 if (!hasReceipt(order)) fail('NOT_FOUND', 'No paid receipt is available for this order.', 404)

 const zone = await businessTimeZone(db), money = (cents: number) => inCurrency(cents, order.currency)
 const paid = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short', timeZone: zone }).format(new Date(order.payment.paidAt))
 const subtotal = order.lines.reduce((sum, line) => sum + line.quantity * line.unitCents, 0)
 const { shippingCents, discountCents } = orderSums(order), held = order.includedTax
 const totals = [
  ['Subtotal', money(subtotal)],
  ['Shipping', money(shippingCents)],
  ['Discounts', money(0 - discountCents)],
  held ? [`${held.name} included in the total`, money(taxInside(order.totalCents, held))] : ['Tax', order.tax ? money(order.tax.taxCents) : 'None recorded'],
  [`Paid total (${order.currency.toUpperCase()})`, money(order.totalCents)],
 ]
 // A sale that holds the shop's tax gets a tax invoice; an untaxed export stays a receipt.
 const title = held?.percent ? 'Tax invoice' : 'Payment receipt'
 const pdf = pdfMake.createPdf({
  pageSize: 'LETTER',
  info: { title: 'Receipt for order ' + order.id, creationDate: new Date(order.payment.paidAt) },
  defaultStyle: { fontSize: 11 },
  content: [
   { text: title, fontSize: 22, bold: true },
   ...(held ? [{ text: `${shopName}, ${held.number}`, margin: [0, 6, 0, 0] as [number, number, number, number] }] : []),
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
