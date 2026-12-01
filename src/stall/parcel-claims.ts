import type { Bindings } from '../auth.server'
import { audit, changed, commit, live } from './access'
import { fail, requirePerson, text, type Actor, type Order } from './model'
import { authorize } from './permissions'
import { readOrder } from './store'

type Dispatch = { id: string; reference: string }
type ResolutionLink = { kind: 'refund' | 'replacement'; id: string }
type Resolution = ResolutionLink & { decision: string; by: string; at: string; reviewedRevision: string }
export type ParcelClaim = {
 id: string
 orderId: string
 revision: string
 dispatch: Dispatch
 kind: 'lost' | 'damaged'
 assigneeId: string
 evidence: string
 carrierReference: string | null
 insuranceReference: string | null
 openedBy: string
 openedAt: string
 resolution?: Resolution
}

const claimsRight = 'support'
const eligibleStaff = `o.status='active' AND (o.role IN ('owner','admin') OR EXISTS(
 SELECT 1 FROM st_staff s WHERE s.actor_id=o.id AND s.staff_role IN ('fulfillment','customer_support','administrator')))`
const availableDispatches = ({ shipment, shipping }: Order): Dispatch[] => {
 if (!shipment || !['partial', 'shipped'].includes(shipment.status) || (shipping && shipping.service.kind !== 'ship')) return []
 if (shipment.dispatches?.length) return shipment.dispatches.map(({ id, reference }) => ({ id, reference }))
 return [{ id: shipment.pierShipmentId ?? shipment.id, reference: shipment.reference }]
}

type Replacement = { id: string; createdAt: string; reference: string }
export type ParcelClaimDesk = { claims: ParcelClaim[]; dispatches: Dispatch[]; staff: Record<string, string>; replacements: Replacement[] }

export async function parcelClaimRecords(db: D1Database): Promise<ParcelClaim[]> {
 const { results } = await db.prepare('SELECT value_json FROM st_parcel_claims ORDER BY id').all<{ value_json: string }>()
 return results.map(({ value_json }) => JSON.parse(value_json) as ParcelClaim)
}

export async function parcelClaimDesk(env: Bindings, actor: Actor, orderId: string): Promise<ParcelClaimDesk> {
 requirePerson(actor)
 authorize(actor, claimsRight)
 await live(env, actor)
 const order = await readOrder(env.DB, orderId)
 const dispatches = order.erasedAt ? [] : availableDispatches(order)
 if (!dispatches.length) return { claims: [], dispatches, staff: {}, replacements: [] }
 const [claims, staff, replacements] = await Promise.all([
  env.DB.prepare("SELECT value_json FROM st_parcel_claims WHERE order_id=? ORDER BY json_extract(value_json,'$.openedAt'),id").bind(order.id).all<{ value_json: string }>(),
  env.DB.prepare(`SELECT o.id,COALESCE(NULLIF(o.display_name,''),o.email) AS name FROM oa_operators o WHERE ${eligibleStaff} ORDER BY name,o.id`).all<{ id: string; name: string }>(),
  env.DB.prepare(`SELECT id,json_extract(value_json,'$.createdAt') AS createdAt,json_extract(value_json,'$.shipment.reference') AS reference
    FROM st_orders WHERE id<>? AND lower(json_extract(value_json,'$.customerEmail'))=?
    AND json_extract(value_json,'$.erasedAt') IS NULL AND json_extract(value_json,'$.shipment.status')='shipped'
    AND json_type(value_json,'$.shipment.approval')='object' ORDER BY createdAt DESC,id`)
   .bind(order.id, order.customerEmail?.toLowerCase() ?? null).all<Replacement>(),
 ])
 return {
  claims: claims.results.map(row => JSON.parse(row.value_json) as ParcelClaim),
  dispatches,
  replacements: replacements.results,
  staff: Object.fromEntries(staff.results.map(({ id, name }) => [id, name])),
 }
}

function orderGuard(db: D1Database, order: Order) {
 return db.prepare(`INSERT INTO st_guard(value) SELECT COUNT(*) FROM st_orders
  WHERE id=? AND revision=? AND json_extract(value_json,'$.erasedAt') IS NULL`).bind(order.id, order.revision)
}

function claimFields(p: Record<string, unknown>) {
 return {
  assigneeId: text(p.assigneeId, 'Responsible staff member'),
  evidence: text(p.evidence, 'Evidence', 4000),
  carrierReference: p.carrierReference == null || p.carrierReference === '' ? null : text(p.carrierReference, 'Carrier claim reference'),
  insuranceReference: p.insuranceReference == null || p.insuranceReference === '' ? null : text(p.insuranceReference, 'Insurance reference'),
 }
}

async function requireAssignee(db: D1Database, id: string) {
 if (!await db.prepare(`SELECT o.id FROM oa_operators o WHERE o.id=? AND ${eligibleStaff}`).bind(id).first()) {
  fail('ASSIGNEE', 'Choose an active staff member with order support access.', 400)
 }
 return db.prepare(`INSERT INTO st_guard(value) SELECT COUNT(*) FROM oa_operators o WHERE o.id=? AND ${eligibleStaff}`).bind(id)
}

async function readClaim(db: D1Database, orderId: string, claimId: string): Promise<ParcelClaim> {
 const row = await db.prepare('SELECT value_json FROM st_parcel_claims WHERE order_id=? AND id=?').bind(orderId, claimId).first<{ value_json: string }>()
 if (!row) fail('NOT_FOUND', 'Parcel claim not found on this order.', 404)
 return JSON.parse(row.value_json) as ParcelClaim
}

function updateClaim(db: D1Database, current: ParcelClaim, next: ParcelClaim) {
 return [
  db.prepare('UPDATE st_parcel_claims SET revision=?,value_json=? WHERE id=? AND revision=?')
   .bind(next.revision, JSON.stringify(next), current.id, current.revision),
  changed(db),
 ]
}

async function validateResolution(db: D1Database, order: Order, link: ResolutionLink) {
 if (link.kind === 'refund') {
  if (!order.refunds.some(r => r.id === link.id && r.approval && r.status === 'succeeded')) {
   fail('RESOLUTION', 'Choose an approved, completed refund on this order.')
  }
  return []
 }
 if (link.id === order.id) fail('RESOLUTION', 'Choose a separate replacement order.')
 const replacement = await readOrder(db, link.id)
 if (replacement.erasedAt || !order.customerEmail || replacement.customerEmail?.toLowerCase() !== order.customerEmail.toLowerCase()
  || replacement.shipment?.status !== 'shipped' || !replacement.shipment.approval) {
  fail('RESOLUTION', 'Choose an order for the same customer with an approved, completed shipment.')
 }
 return [orderGuard(db, replacement)]
}

function sameClosure(claim: ParcelClaim, resolution: Resolution) {
 const saved = claim.resolution
 return saved?.reviewedRevision === resolution.reviewedRevision && saved.kind === resolution.kind
  && saved.id === resolution.id && saved.decision === resolution.decision
}

export async function parcelClaimCommand(env: Bindings, actor: Actor, type: string, p: Record<string, unknown>): Promise<ParcelClaim> {
 requirePerson(actor)
 authorize(actor, claimsRight)
 const db = env.DB, order = await readOrder(db, text(p.orderId, 'Order'))
 if (order.erasedAt) fail('NOT_FOUND', 'Parcel claims are unavailable for this order.', 404)
 const revision = text(p.revision, 'Revision')
 const at = new Date().toISOString()
 if (type === 'order.claim.open') {
  if (revision !== order.revision) fail('CHANGED', 'The order changed. Review its current shipment.')
  const dispatch = availableDispatches(order).find(entry => entry.id === p.dispatchId)
  if (!dispatch) fail('SHIPMENT', 'Choose a recorded parcel dispatch on this order.')
  const kind = p.kind
  if (kind !== 'lost' && kind !== 'damaged') fail('INPUT', 'Choose lost or damaged.', 400)
  const fields = claimFields(p)
  const claim: ParcelClaim = { id: crypto.randomUUID(), orderId: order.id, revision: crypto.randomUUID(), dispatch, kind, ...fields, openedBy: actor.id, openedAt: at }
  await commit(db, actor, [
   orderGuard(db, order), await requireAssignee(db, fields.assigneeId),
   db.prepare('INSERT OR IGNORE INTO st_parcel_claims VALUES(?,?,?,?,?)').bind(claim.id, order.id, dispatch.id, claim.revision, JSON.stringify(claim)),
   changed(db), audit(db, actor, order.id, 'order.claim.opened'),
  ])
  return claim
 }

 const current = await readClaim(db, order.id, text(p.claimId, 'Parcel claim'))
 if (type === 'order.claim.update') {
  if (current.revision !== revision) fail('CHANGED', 'The claim changed. Review its current revision.')
  if (current.resolution) fail('CLAIM_CLOSED', 'The claim is already closed.')
  const fields = claimFields(p), next = { ...current, ...fields, revision: crypto.randomUUID() }
  await commit(db, actor, [orderGuard(db, order), await requireAssignee(db, fields.assigneeId),
   ...updateClaim(db, current, next), audit(db, actor, order.id, 'order.claim.updated')])
  return next
 }

 const kind = p.resolutionKind
 if (kind !== 'refund' && kind !== 'replacement') fail('INPUT', 'Choose a refund or replacement order.', 400)
 const resolution: Resolution = { kind, id: text(p.resolutionId, 'Resolution record'), decision: text(p.decision, 'Decision', 2000), by: actor.id, at, reviewedRevision: revision }
 if (sameClosure(current, resolution)) return current
 if (current.revision !== revision) fail('CHANGED', 'The claim changed. Review its current revision.')
 if (current.resolution) fail('CLAIM_CLOSED', 'The claim is already closed.')
 const guards = await validateResolution(db, order, resolution)
 const next = { ...current, resolution, revision: crypto.randomUUID() }
 try {
  await commit(db, actor, [orderGuard(db, order), ...guards, ...updateClaim(db, current, next), audit(db, actor, order.id, 'order.claim.closed')])
 } catch (error) {
  // If an identical close won the race, replay the result after rechecking authority.
  await live(env, actor)
  const saved = await readClaim(db, order.id, current.id)
  if (sameClosure(saved, resolution)) return saved
  throw error
 }
 return next
}
