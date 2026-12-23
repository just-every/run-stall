import { fail, type ParcelTracking, type PierDispatch, type Shipment } from './model'

export function trackingCode(value: unknown) {
 const code = typeof value === 'string' && value.length <= 500 ? value.trim() : ''
 return code && !/[\x00-\x1f\x7f]/.test(code) ? code : undefined
}
export function trackingUrl(value: unknown) {
 if (typeof value !== 'string') return undefined
 try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password ? url.href : undefined } catch { return undefined }
}

const carriers = /^(?:usps|ups|fedex|dhl(?: express)?|canada post|australia post|nz post|royal mail)\b[\s:#,-]*/i
/** The desk and Pier both ask for the tracking number as the parcel's reference. Only a number a carrier could have
 * issued counts: 12 to 34 digits, a UPS 1Z number or a postal item number. A shop's own reference never does. */
export function typedTracking(reference: unknown) {
 const code = trackingCode(reference)?.replace(carriers, ''), bare = code?.replace(/ /g, '')
 return code && /^(?:\d{12,34}|1Z[A-Z\d]{16}|[A-Z]{2}\d{9}[A-Z]{2})$/i.test(bare!) ? code : undefined
}
/** The tracking of one parcel: a label bought in Pier brings its own. Without one it is the number a person approved
 * with the parcel, or else a carrier's number typed as its reference. */
export function tellableTracking(observed: PierDispatch['tracking'], reference: string, approved?: ParcelTracking): PierDispatch['tracking'] {
 if (observed.some(entry => entry.trackingCode || entry.trackingUrl)) return observed
 if (approved) return [approved]
 const typed = typedTracking(reference)
 return typed ? [{ trackingCode: typed }] : observed
}

type Parcelled = { id: string; shipment?: Pick<Shipment, 'reference' | 'tracking' | 'dispatches'> }
/** Spaces, dashes, case and the carrier's name in front do not make another number. */
const plainNumbers = (tracking: PierDispatch['tracking']) => tracking.flatMap(entry => entry.trackingCode ? [entry.trackingCode.replace(carriers, '').replace(/[\s-]/g, '').toUpperCase()] : [])
/** Other orders whose customer was told, or is about to be told, the number typed for this parcel. */
export function ordersWithTracking<Named extends Parcelled>(orders: Named[], orderId: string, reference: string, tracking?: ParcelTracking): Named[] {
 const typed = plainNumbers(tellableTracking([], reference, tracking))
 return typed.length ? orders.filter(({ id, shipment }) => id !== orderId && shipment &&
  plainNumbers([...tellableTracking([], shipment.reference, shipment.tracking), ...(shipment.dispatches ?? []).flatMap(dispatch => dispatch.tracking)]).some(number => typed.includes(number))) : []
}

/** What a person wants the customer to be sent about a parcel they carried to the carrier themselves. */
export function parcelTracking(value: any): ParcelTracking | undefined {
 if (value === undefined) return undefined
 if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !['trackingCode', 'trackingUrl'].includes(key))) fail('INPUT', 'Tracking takes a trackingCode and an optional trackingUrl.', 400)
 const code = trackingCode(value.trackingCode), url = trackingUrl(value.trackingUrl)
 if (!code) fail('INPUT', 'Enter the tracking number the customer should get.', 400)
 if (value.trackingUrl !== undefined && !url) fail('INPUT', 'Use a secure tracking link that starts with https://.', 400)
 return { trackingCode: code, ...(url ? { trackingUrl: url } : {}) }
}
