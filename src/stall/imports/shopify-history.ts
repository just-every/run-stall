import { sha256 } from '../../modules/import-kit/src/d1/index'
import { addressValue } from '../customers/account'
import { historicalImportRow, historicalTimestamp } from '../customers/order-history'
import { email, fail, text } from '../model'
import { cell, entity, unmapped, shopifyCents, shopifyRows, shopifyValueProblem, type Finding, type ShopifyRow } from './shopify-csv'

const addressColumns = ['Shipping Name','Shipping Address1','Shipping Address2','Shipping City','Shipping Province','Shipping Zip','Shipping Country']
const primaryColumns = ['Name','Id','Email','Created at','Paid at','Canceled at','Cancelled at','Fulfilled at','Financial Status','Fulfillment Status',
 'Currency','Total','Shipping','Taxes','Discount Amount','Refunded Amount', ...addressColumns]
const lineColumns = ['Lineitem name','Lineitem sku','Lineitem price','Lineitem quantity']
const paidStatuses = ['paid', 'refunded', 'partially_refunded']
const financialStatuses = [...paidStatuses, 'pending', 'authorized', 'expired', 'voided', 'partially_paid', 'unpaid']
const fulfillmentStatuses = ['fulfilled', 'unfulfilled', 'partial', 'partially_fulfilled', 'restocked', 'pending', 'open', 'scheduled', 'on_hold']
function timestamp(value: string) {
 return historicalTimestamp(value.replace(' ', 'T').replace(/\s+(?=[+-]\d)/, '').replace(/([+-]\d{2})(\d{2})$/, '$1:$2'))
}

export async function prepareShopifyOrders(csv: string, source: string) {
 const rows = shopifyRows(csv, ['Name','Id','Email','Financial Status','Fulfillment Status','Currency','Total','Created at',...lineColumns].map(name => [name]), 20000, 'orders')
 const groups: ShopifyRow[][] = []
 const idCounts = new Map<string,number>()
 let group: ShopifyRow[] | undefined
 for (const row of rows) {
  const name = cell(row,'Name'), id = cell(row,'Id')
  if (!group || cell(row,'Created at') || (id && id !== cell(group[0],'Id')) ||
      (name && name !== cell(group[0],'Name'))) {
   group = []
   groups.push(group)
   if (id) idCounts.set(id,(idCounts.get(id) ?? 0)+1)
  }
  group.push(row)
 }
 return Promise.all(groups.map(async group => {
  const first = group[0], name = cell(first,'Name'), nativeId = cell(first,'Id')
  const id = /^\d{1,30}$/.test(nativeId) ? nativeId : `row-${first.row}`
  const items = group.filter(row => lineColumns.some(column => cell(row, column)))
  const refund = cell(first, 'Refunded Amount'), fulfilled = cell(first, 'Fulfilled at')
  const fulfillmentStatus = cell(first, 'Fulfillment Status').toLowerCase()
  const hasFulfillment = !!fulfilled || ['fulfilled', 'partial', 'partially_fulfilled'].includes(fulfillmentStatus)
  const hasRefund = !!refund && !/^0+(?:\.0+)?$/.test(refund)
  const outcomes = [entity(id, first.row, 'orders'), ...items.map(row => entity(id, row.row, 'orderLines')),
   ...(hasRefund ? [entity(id, first.row, 'refundTotals')] : []), ...(hasFulfillment ? [entity(id, first.row, 'fulfillments')] : [])]
  const findings: Finding[] = []
  unmapped(group, [...primaryColumns, ...lineColumns], id, findings)
  for (const row of items.filter(item => !cell(item, 'Lineitem SKU'))) findings.push({ id, row: row.row, fields: ['lineitem sku'], reason: 'Shopify had no SKU on this purchased line. History keeps the line without a reorderable SKU.' })
  if (hasRefund) findings.push({ id, row: first.row, fields: ['refunded amount'], reason: 'The orders CSV has one aggregate refund total. Individual refund references, dates and line allocations need the transaction or Admin API export.' })

  try {
   if (!name || id !== nativeId || idCounts.get(id) !== 1 ||
       group.slice(1).some(row => primaryColumns.some(column => !['Name','Id'].includes(column) && cell(row, column) && cell(row, column) !== cell(first, column)) || !!cell(row, 'Created at')))
    fail('INPUT', 'Ambiguous order header or continuation. A Shopify ID needs exactly one complete order header.', 400)
   if (cell(first, 'Currency').toUpperCase() !== 'USD') fail('INPUT', 'Stall history requires USD. This order keeps its original currency in Shopify.', 400)
   const rawEmail = cell(first, 'Email'), mailbox = rawEmail ? email(rawEmail) : null
   const financialStatus = cell(first, 'Financial Status').toLowerCase()
   if (!financialStatuses.includes(financialStatus) || !fulfillmentStatuses.includes(fulfillmentStatus))
    fail('INPUT', 'Unrecognized Shopify financial or fulfillment status.', 400)
   const date = (...columns: string[]) => {
    const value = cell(first, ...columns)
    return value ? timestamp(value) : undefined
   }
   const cancelledAt = date('Canceled at','Cancelled at'), paidAt = date('Paid at'), shippedAt = date('Fulfilled at')
   const paid = paidStatuses.includes(financialStatus)
   const status = cancelledAt || financialStatus === 'voided' ? 'cancelled'
    : ['refunded', 'partially_refunded'].includes(financialStatus) ? financialStatus
    : fulfillmentStatus === 'fulfilled' ? 'shipped' : paid ? 'paid' : 'processing'
   if (financialStatus === 'partially_paid') findings.push({ id, row: first.row, fields: ['financial status'], reason: 'A partial payment amount requires Shopify transaction history. It is excluded from Stall paid totals.' })
   const lines = items.map(row => {
    const quantity = cell(row, 'Lineitem quantity')
    if (!/^\d+$/.test(quantity)) fail('INPUT', 'Lineitem quantity needs a whole number.', 400)
    return { sku: cell(row,'Lineitem SKU'), name: cell(row,'Lineitem name'), quantity: Number(quantity), unitCents: shopifyCents(cell(row,'Lineitem price'),'Lineitem price') }
   })
   const money = (field: string, optional = true) => shopifyCents(cell(first, field), field, optional)
   const totalCents = money('Total', false), discountCents = money('Discount Amount'), refundCents = money('Refunded Amount')
   if ((financialStatus === 'refunded' && refundCents !== totalCents) ||
       (financialStatus === 'partially_refunded' && (refundCents <= 0 || refundCents >= totalCents)))
    fail('TOTAL_MISMATCH','The refunded amount does not reconcile with the Shopify financial status and order total.',400)
   const [recipient,line1,line2,city,state,postal_code,country] = addressColumns.map(column => cell(first, column))
   let address
   if (addressColumns.some(column => cell(first, column))) {
    try {
     if (!mailbox) fail('INPUT', 'A guest without a mailbox has no customer address custody.', 400)
     address = addressValue({name: recipient, line1, line2, city, state, postal_code, country})
    } catch (error) {
     if (!shopifyValueProblem(error)) throw error
     findings.push({ id, row: first.row, fields: addressColumns, reason: error.message })
    }
   }
   if (hasFulfillment && (!shippedAt || fulfillmentStatus !== 'fulfilled')) {
    const outcome = outcomes.find(item => item.kind === 'fulfillments')!
    Object.assign(outcome, { state: 'excluded', reason: 'This CSV has no complete fulfillment timestamp and dispatch breakdown for this order.' })
   }
   const mapped = await historicalImportRow(source, {
    recordId: id, email: mailbox, createdAt: timestamp(cell(first, 'Created at')), status, paid, lines,
    shippingCents: money('Shipping'), taxCents: money('Taxes'), totalCents,
    ...(address ? {address} : {}),
    ...(refundCents ? {refunds:[{recordId:id+':refund-total',status:'succeeded',amountCents:refundCents}]} : {}),
    ...(shippedAt && fulfillmentStatus === 'fulfilled' ? {tracking:{shippedAt,deliveryStatus:'fulfilled'}} : {}),
   }, { discountCents, source: { displayId: text(name, 'Order name', 200), financialStatus, fulfillmentStatus,
    ...(cancelledAt ? {cancelledAt} : {}), ...(paidAt ? {paidAt} : {}) } })
   return { outcomes, findings, mapped, emailHash: mailbox ? sha256(mailbox) : null }
  } catch (error) {
   if (!shopifyValueProblem(error)) throw error
   for (const outcome of outcomes) Object.assign(outcome, { state: 'excluded', reason: error.message })
   return { outcomes, findings, mapped: null, emailHash: null }
  }
 }))
}
