import { analyticsLabels } from './analytics/model'
import { businessExtensions } from './business-extensions'
import { staffPaymentLabel,staffRefundLabel,storeCreditRefundLabel,unrecordedDisputeLabel,unrecordedRefundLabel } from './payment-labels'
import { canceledOrder, fail, moneyBack, refundedCents, shopCurrency, type Approval, type Order, type ProductValue, type ShipmentLine, type Substitution } from './model'
import { orders, products } from './store'
import { productDetails } from './product-details'
import { businessTimeZone } from './preferences'
import { stripeWork,workRecord } from './integration-work'
import { pierWork,pierWorkRecord,pierWorkFields } from './pier-work'
import { collections } from './collections'
import { merchandising } from './merchandising'
import { searchReport } from './search-report'
import { shippingAssignments, shippingPlaces, shippingProfiles } from './shipping-profiles'
import { themeRecords } from './theme.server'
import { exportedBatches } from './shipping-batches'
import { orderDraftRecords } from './manual-orders'
import { parcelClaimRecords } from './parcel-claims'
import { contactColumns, contactRows, pastOrderColumns, pastOrderRows, reviewColumns, reviewRows } from './customers/exports'

const kinds = ['products', 'customers', 'contacts', 'past-orders', 'reviews', 'orders', 'lines', 'payments', 'refunds', 'shipments', 'parcel-claims', 'reconciliation', 'stripe-work', 'pier-work', 'redirects', 'records'] as const
type Row = Record<string, unknown>
// Never spread stored/provider objects: only these commercial fields may leave.
function fields(value: any, names: string[]): Row {
 return Object.fromEntries(names.filter(key => value?.[key] !== undefined &&
  (value[key] === null || ['string', 'number', 'boolean'].includes(typeof value[key])))
  .map(key => [key, value[key]]))
}
function utc(value?: string) {
 if (value === undefined) return undefined
 const time = Date.parse(value)
 if (!Number.isFinite(time)) fail('EXPORT_DATA', 'A stored business timestamp is invalid. Repair it before exporting.', 409)
 return new Date(time).toISOString()
}
function approved(value?: Approval) {
 return value ? { ...fields(value, ['by', 'version', 'revision']), at: utc(value.at) } : undefined
}
const parcelLines = (lines?: ShipmentLine[]) => lines?.map(line => fields(line, ['orderLineId', 'itemId', 'quantity']))
function productValue(value: Omit<ProductValue, 'draft'>) {
 return { ...fields(value, ['sku', 'name', 'description', 'unitCents', 'active', 'publishAt', 'archived']), approval: approved(value.approval), ...(value.details ? { details: productDetails(value.details) } : {}) }
}
function commercialSubstitution(offer?:Substitution) {
 if(!offer)return undefined
 const line=(value:unknown)=>fields(value,['sku','itemId','name','quantity','unitCents'])
 return {
  ...fields(offer,['id','status','proposedBy']),observedAt:utc(offer.observedAt),
  changes:offer.changes.map(({original,replacement})=>({original:line(original),replacement:line(replacement)})),
  ...(offer.status==='proposed'?{}:{approval:approved(offer.approval)}),
  ...(offer.status==='accepted'?{acceptedAt:utc(offer.acceptedAt),shipmentDraft:{
   ...fields(offer.shipmentDraft,['id','offerId']),stockCheckedAt:utc(offer.shipmentDraft.stockCheckedAt),lines:offer.shipmentDraft.lines.map(line),
  }}:{}),
 }
}
// Whoever ships from the file must see that a refunded, never sent order is over.
const exportedStatus = (order: Order) => canceledOrder(order) ? 'canceled' : order.status
function commercialOrder(order: Order) {
 const shipment = order.shipment, shipping = order.shippingDetails, pickup = order.pickup
 return {
  id: order.id, revision: order.revision, draftId: order.draftId, analytics:analyticsLabels(order.analytics), analyticsExcluded:order.analyticsExcluded, shopper:order.shopper, customerEmail: order.customerEmail, channel: order.channel ?? 'online', taxTreatment: order.taxTreatment,
  movedFrom: order.movedFrom ? fields(order.movedFrom, ['system', 'recordId', 'discountCents', 'taxCents']) : undefined,
  notes: order.notes?.map(note=>({...note,at:utc(note.at)})), tags: order.tags,
  manualPayment: order.manualPayment ? {...order.manualPayment,at:utc(order.manualPayment.at)} : undefined,
  totalCents: order.totalCents, shippingCents: order.shippingCents ?? 0, shipping: order.shipping, currency: order.currency, status: exportedStatus(order),
  pierOrigin: order.pierOrigin, pierCustomerId: order.pierCustomerId,
  assignments: order.assignments?.map(change=>({...fields(change,['id','assigneeId','by']),at:utc(change.at)})),
  createdAt: utc(order.createdAt), erasedAt: utc(order.erasedAt),
  shippingDetails: shipping ? { name: shipping.name, address: fields(shipping.address, ['line1', 'line2', 'city', 'state', 'postal_code', 'country']) } : undefined,
  checkout: order.checkout ? fields(order.checkout, ['id']) : undefined,
  payment: order.payment ? { ...fields(order.payment, ['sessionId', 'intentId', 'remainingCreditCents']), source: order.payment.source ?? 'stripe',
   ...(order.manualPayment ? {method:order.manualPayment.method,receivedOn:order.manualPayment.receivedOn,reference:order.manualPayment.reference,recordedBy:order.manualPayment.by,label:staffPaymentLabel} : {}),
   paidAt: utc(order.payment.paidAt) } : undefined,
  lines: order.lines.map(line => ({ ...fields(line, ['sku', 'productSku', 'name', 'description', 'itemId', 'quantity', 'unitCents', 'addOnCents']), ...(line.variant ? { variant: line.variant } : {}), ...(line.personalization ? { personalization: line.personalization.map(answer => fields(answer, ['key', 'label', 'type', 'value', 'addOnCents'])) } : {}) })),
  reservation: order.reservation ? { ...fields(order.reservation, ['id', 'reference']),
   lines: order.reservation.lines.map(line => fields(line, ['id', 'itemId', 'quantity', 'price', 'reserved', 'cancelled', 'dispatched'])) } : undefined,
  pickup: pickup ? {
   ready: { ...fields(pickup.ready, ['by', 'notice']), at: utc(pickup.ready.at) },
   collection: pickup.collection ? { ...approved(pickup.collection), dispatchId: pickup.collection.dispatchId, completedAt: utc(pickup.collection.completedAt) } : undefined,
  } : undefined,
  shipment: shipment ? { ...fields(shipment, ['id', 'reference', 'status', 'preparedBy', 'batchId', 'pierShipmentId', 'tracking']), approval: approved(shipment.approval),
   fulfilledSkus: shipment.fulfilledSkus, lines: parcelLines(shipment.lines),
   dispatches: shipment.dispatches?.map(dispatch => ({ ...fields(dispatch, ['id', 'reference', 'deliveryStatus']), shippedAt: utc(dispatch.shippedAt),
    lines: parcelLines(dispatch.lines), parcel: dispatch.parcel ? { ...fields(dispatch.parcel, ['id', 'preparedBy']), approval: approved(dispatch.parcel.approval) } : undefined,
    tracking: dispatch.tracking.map(tracking => fields(tracking, ['carton', 'trackingCode', 'trackingUrl'])) })) } : undefined,
  substitution: commercialSubstitution(order.substitution),
  refunds: order.refunds.map(refund => {
   const source=refund.source??(order.payment?.source==='store_credit'&&refund.status==='succeeded'?'store_credit':undefined)
   return { ...fields(refund, ['id', 'kind', 'returnCaseId', 'taxTreatment', 'accountingCategory', 'amountCents', 'reason', 'status', 'preparedBy', 'stripeId', 'refusal']), source,
    ...(source ? {label:source==='staff'?staffRefundLabel:storeCreditRefundLabel} : {}),
    approval: approved(refund.approval), startedAt: utc(refund.startedAt), failedAt: utc(refund.failedAt), lines: refund.lines.map(line => fields(line, ['sku', 'quantity'])) }
  }),
  // Made in Stripe itself and not recorded on the order yet.
  stripeRefunds: order.stripeRefunds?.map(refund => fields(refund, ['stripeId', 'amountCents', 'at', 'pending', 'failed', 'dispute'])),
 }
}
function customers(history: Order[]): Row[] {
 const grouped = new Map<string, Order[]>()
 for (const order of history) {
  if (!order.customerEmail || order.erasedAt) continue
  const key = `${order.customerEmail}\0${order.currency}`
  const previous = grouped.get(key) ?? []
  previous.push(order); grouped.set(key, previous)
 }
 return [...grouped].sort(([a], [b]) => a.localeCompare(b)).map(([, purchases]) => {
  const dates = purchases.map(order => utc(order.createdAt)!).sort()
  return { email: purchases[0].customerEmail, orderCount: purchases.length, firstOrderAt: dates[0], lastOrderAt: dates.at(-1),
   orderIds: purchases.map(order => order.id), currency: purchases[0].currency,
   paidCents: purchases.reduce((sum, order) => sum + (order.payment ? order.totalCents : 0), 0),
   refundedCents: purchases.reduce((sum, order) => sum + refundedCents(order), 0) }
 })
}
function reconciliation(order: Order) {
 const succeeded = refundedCents(order)
 const pending = moneyBack(order).filter(refund => refund.status === 'pending').reduce((sum, refund) => sum + refund.amountCents, 0)
 const paid = order.payment ? order.totalCents : 0
 return { orderId: order.id, currency: order.currency, status: exportedStatus(order), totalCents: order.totalCents,
  paidCents: paid, succeededRefundCents: succeeded, pendingRefundCents: pending, netRecordedCents: paid - succeeded,
  checkoutSessionId: order.checkout?.id, paymentIntentId: order.payment?.intentId,
  reservationId: order.reservation?.id, shipmentStatus: order.shipment?.status,
  pendingRefundIds: order.refunds.filter(refund => refund.status === 'pending').map(refund => refund.id) }
}
const columns: Record<string, string[]> = {
 products: ['id', 'revision', 'state', 'sku', 'name', 'description', 'unitCents', 'currency', 'active', 'publishAt', 'archived', 'approval', 'details'],
 customers: ['email', 'orderCount', 'firstOrderAt', 'lastOrderAt', 'orderIds', 'currency', 'paidCents', 'refundedCents'],
 contacts: contactColumns,
 'past-orders': pastOrderColumns,
 reviews: reviewColumns,
 orders: ['analyticsExcluded','analytics','shopper','notes', 'tags', 'channel', 'manualPayment', 'taxTreatment', 'assignments', 'id', 'revision', 'draftId', 'customerEmail', 'status', 'createdAt', 'erasedAt', 'movedFrom', 'totalCents', 'shippingCents', 'shipping', 'currency', 'shippingDetails', 'checkout', 'payment', 'reservation', 'shipment', 'refunds', 'stripeRefunds', 'pickup', 'substitution'],
 lines: ['orderId', 'lineNumber', 'sku', 'productSku', 'name', 'variant', 'personalization', 'description', 'itemId', 'quantity', 'unitCents', 'addOnCents', 'lineTotalCents', 'currency'],
 payments: ['source', 'method', 'receivedOn', 'reference', 'recordedBy', 'label', 'orderId', 'sessionId', 'intentId', 'paidAt', 'amountCents', 'currency', 'remainingCreditCents'],
 refunds: ['source', 'label', 'orderId', 'id', 'kind', 'returnCaseId', 'taxTreatment', 'accountingCategory', 'amountCents', 'currency', 'reason', 'status', 'preparedBy', 'approval', 'startedAt', 'stripeId', 'lines', 'failedAt', 'refusal'],
 shipments: ['orderId', 'id', 'reference', 'status', 'preparedBy', 'approval', 'pierShipmentId', 'dispatches', 'fulfilledSkus', 'batchId', 'lines', 'tracking'],
 'parcel-claims': ['id', 'orderId', 'revision', 'dispatch', 'kind', 'assigneeId', 'evidence', 'carrierReference', 'insuranceReference', 'openedBy', 'openedAt', 'resolution'],
 'pier-work': [...pierWorkFields],
 'stripe-work': ['id', 'orderId', 'kind', 'status', 'attempts', 'attemptedAt', 'observedAt', 'providerId', 'errorCode'],
 reconciliation: ['orderId', 'currency', 'status', 'totalCents', 'paidCents', 'succeededRefundCents', 'pendingRefundCents', 'netRecordedCents', 'checkoutSessionId', 'paymentIntentId', 'reservationId', 'shipmentStatus', 'pendingRefundIds'],
 redirects: ['fromPath', 'productId'],
}
function cell(value: unknown): string {
 let text = value == null ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value)
 // Spreadsheet importers can skip leading controls/whitespace before a formula.
 if (typeof value !== 'number' && (/^[\s\u0000-\u001f\u007f]*[=+@-]/u.test(text) || /^[\t\r\n]/.test(text) || text.startsWith("'"))) text = "'" + text
 return '"' + text.replace(/"/g, '""') + '"'
}

/** Local business data only. The HTTP caller must authorize the human owner. */
export async function businessExport(db: D1Database, kind: string): Promise<Response> {
 if (!(kinds as readonly string[]).includes(kind)) fail('EXPORT_KIND', `Choose an export: ${kinds.join(', ')}.`, 400)
 const headers = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
  'content-type': kind === 'records' ? 'application/json; charset=utf-8' : 'text/csv; charset=utf-8',
  'content-disposition': `attachment; filename="stall-${kind}.${kind === 'records' ? 'json' : 'csv'}"` }
 if (kind === 'parcel-claims') return new Response(csv(columns[kind], await parcelClaimRecords(db)), { headers })
 if (kind === 'contacts') return new Response(csv(columns[kind], await contactRows(db)), { headers })
 if (kind === 'past-orders') return new Response(csv(columns[kind], await pastOrderRows(db)), { headers })
 if (kind === 'reviews') return new Response(csv(columns[kind], await reviewRows(db)), { headers })
 const [catalogue, history, work, pier] = await Promise.all([products(db), orders(db), stripeWork(db), pierWork(db)])
 const productRecords = catalogue.map(product => ({ id: product.id, revision: product.revision,
  value: { ...productValue(product.value), ...(product.value.draft ? { draft: productValue(product.value.draft) } : {}) } }))
 const orderRecords = history.map(commercialOrder)
 const customerRecords = customers(history), reconciliationRecords = history.map(reconciliation)
 const workRecords = work.map(value => ({ ...workRecord(value), attemptedAt: utc(value.attemptedAt), observedAt: value.observedAt ? utc(value.observedAt) : null }))
 const pierRecords = pier.map(value => ({ ...pierWorkRecord(value), attemptedAt: utc(value.attemptedAt), observedAt: value.observedAt ? utc(value.observedAt) : null }))
 const redirects = kind === 'redirects' || kind === 'records'
  ? (await db.prepare('SELECT from_path AS fromPath, product_id AS productId FROM st_shop_redirects ORDER BY from_path').all<Row>()).results
  : []
 if (kind === 'records') return new Response(JSON.stringify({ schema: 'stall-business-export-v1', exportedAt: new Date().toISOString(),
  currency: shopCurrency, ...await businessExtensions(db), storefrontTheme: await themeRecords(db), orderDrafts: await orderDraftRecords(db), timeZone: await businessTimeZone(db), shipping: { profiles: await shippingProfiles(db), places: await shippingPlaces(db), assignments: await shippingAssignments(db), batches: await exportedBatches(db) }, collections: (await collections(db)).map(entry => ({ id: entry.id, revision: entry.revision, value: entry.value })), merchandising: (await merchandising(db)).value, searchTerms: (await searchReport(db)).top, products: productRecords, customers: customerRecords, orders: orderRecords, reconciliation: reconciliationRecords, stripeWork: workRecords, pierWork: pierRecords, redirects }, null, 2), { headers })
 let rows: Row[]
 switch (kind) {
  case 'products': rows = productRecords.flatMap(product => [
   { id: product.id, revision: product.revision, state: 'current', currency: shopCurrency, ...product.value },
   ...(product.value.draft ? [{ id: product.id, revision: product.revision, state: 'draft', currency: shopCurrency, ...product.value.draft }] : []),
  ]); break
  case 'pier-work': rows = pierRecords; break
  case 'stripe-work': rows = workRecords; break
  case 'redirects': rows = redirects; break
  case 'customers': rows = customerRecords; break
  case 'orders': rows = orderRecords; break
  case 'lines': rows = history.flatMap(order => order.lines.map((line, index) => ({ orderId: order.id, lineNumber: index + 1,
   ...fields(line, ['sku', 'productSku', 'name', 'description', 'itemId', 'quantity', 'unitCents', 'addOnCents']), ...(line.variant ? { variant: line.variant } : {}), ...(line.personalization ? { personalization: line.personalization.map(answer => fields(answer, ['key', 'label', 'type', 'value', 'addOnCents'])) } : {}), lineTotalCents: line.quantity * line.unitCents, currency: order.currency }))); break
  case 'payments': rows = orderRecords.flatMap(order => order.payment ? [{ orderId: order.id, ...order.payment, amountCents: order.totalCents, currency: order.currency }] : []); break
  case 'refunds': rows = orderRecords.flatMap(order => [...order.refunds, ...(order.stripeRefunds ?? []).map(({ stripeId, amountCents, at, pending, failed, dispute }) =>
   ({ label: dispute ? unrecordedDisputeLabel : unrecordedRefundLabel, amountCents, status: failed ? 'failed' : pending ? 'pending' : 'succeeded', startedAt: at, stripeId, refusal: failed }))].map(refund => ({ orderId: order.id, currency: order.currency, ...refund }))); break
  case 'shipments': rows = orderRecords.flatMap(order => order.shipment ? [{ orderId: order.id, ...order.shipment }] : []); break
  default: rows = reconciliationRecords
 }
 return new Response(csv(columns[kind], rows), { headers })
}

function csv(names: string[], rows: Row[]) {
 return [names.map(cell).join(','), ...rows.map(row => names.map(name => cell(row[name])).join(','))].join('\r\n') + '\r\n'
}
