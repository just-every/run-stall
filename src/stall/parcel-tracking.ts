import { fail, type ParcelTracking } from './model'

export function trackingCode(value: unknown) {
 const code = typeof value === 'string' && value.length <= 500 ? value.trim() : ''
 return code && !/[\x00-\x1f\x7f]/.test(code) ? code : undefined
}
export function trackingUrl(value: unknown) {
 if (typeof value !== 'string') return undefined
 try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password ? url.href : undefined } catch { return undefined }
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
