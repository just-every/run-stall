import type { Bindings } from '../auth.server'
import { audit, commit } from './access'
import { photoId } from './imports/shopify'
import { fail, Problem, requirePerson, text, type Actor } from './model'
import { copyReviewMedia } from './reviews/media'

/** Copy one public product photo into this shop. Repeating the same address returns the copy already held. */
export async function copyMedia(env: Bindings, actor: Actor, input: { url?: unknown }) {
 requirePerson(actor)
 const url = text(input?.url, 'Photo address', 1800), id = photoId(url)
 const held = () => env.DB.prepare('SELECT id,kind,mime,size FROM st_media WHERE id=?').bind(id).first<{ id: string; kind: string; mime: string; size: number }>()
 const prior = await held()
 if (prior) return { ...prior, copied: false }
 // A copy that no listing uses is only waiting for its import, so what waits is bounded.
 const waiting = await env.DB.prepare(`SELECT count(*) AS files,COALESCE(sum(size),0) AS bytes FROM st_media WHERE substr(id,15,1)='8' AND id NOT IN (
  SELECT value FROM st_products,json_tree(value_json) WHERE key IN ('id','mediaId') AND type='text')`).first<{ files: number; bytes: number }>()
 if (waiting!.files >= 2000 || waiting!.bytes >= 400 * 1024 * 1024) fail('MEDIA_WAITING', 'Too many copied photos are not on a product yet. Apply the import they belong to, then copy the rest.')
 const { kind, mime, data } = await photo(url), size = Math.floor(data.replace(/=+$/, '').length * 3 / 4)
 await commit(env.DB, actor, [env.DB.prepare('INSERT OR IGNORE INTO st_media VALUES(?,?,?,?,?,?)').bind(id, kind, mime, size, data, new Date().toISOString()), audit(env.DB, actor, id, 'media.copied')])
 return { id, kind, mime, size, copied: true }
}
async function photo(url: string) {
 try { return await copyReviewMedia(sized(url), 'photo') } catch (error) {
  const smaller = error instanceof Problem && error.code === 'FILE_SIZE' ? etsySmaller(url) : null
  if (smaller) return copyReviewMedia(smaller, 'photo')
  if (error instanceof Problem) throw error
  return fail('MEDIA_UNREACHABLE', `Stall could not reach ${new URL(url).hostname} to copy this photo. Nothing changed. Try again, or add the photo to the product by hand.`, 502)
 }
}
/** Etsy keeps each photo in fixed sizes beside the seller's original, which can be over the upload limit. */
function etsySmaller(address: string) {
 const url = new URL(address)
 return url.hostname === 'i.etsystatic.com' && url.pathname.includes('/il_fullxfull.') ? address.replace('/il_fullxfull.', '/il_1588xN.') : null
}
/** Shopify serves any photo at a chosen width, which keeps camera originals within the upload limit. */
function sized(address: string) {
 if (!URL.canParse(address)) return address
 const url = new URL(address)
 if (url.hostname === 'cdn.shopify.com' && !url.searchParams.has('width')) url.searchParams.set('width', '1600')
 return url.href
}
