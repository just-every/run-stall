import { reviewErasureStatements } from './reviews/store'
import { historyErasureStatements } from './customers/order-history'
import { customerRegistrationErasureStatements } from './customers/registration'
import { balanceErasureStatements } from './customers/balances'
import { cartErasureStatements } from './customers/cart'
import { privacyErasureStatements } from './customers/privacy'
import { tellBeforeErasure } from './customers/stops'
import { customerErasureStatements } from './customers'
import { workflowErasureStatements } from './workflows'
import { headlessErasureStatements } from './headless'
import type { Bindings } from '../auth.server'
import { heldCallErasure } from '../modules/agent-door/index.ts'
import { createPortability } from '@runeditrun/rer/modules/portability'
import { portabilityPolicy } from './portability-policy.mjs'
import { audit, changed, commit, digest } from './access'
import { email, fail, requirePerson, type Actor } from './model'
import { closeAbandonedCheckouts } from './promotions/holds'

// Financial and stock history survives under opaque order IDs. The customer's
// mailbox and checkout request fingerprint do not. Provider-held data is a
// separate action in the shop owner's Stripe account.
export async function eraseCustomer(env: Bindings, actor: Actor, payload: any) {
 requirePerson(actor)
 if (actor.role !== 'owner') fail('FORBIDDEN', 'Only the owner may erase a customer email.', 403)
 if (payload.confirm !== 'ERASE') fail('CONFIRM', 'Type ERASE to confirm.', 400)
 const address = email(payload.email)
 await closeAbandonedCheckouts(env, address)
 const unsettled = `SELECT 1 FROM st_orders WHERE json_extract(value_json,'$.customerEmail')=? AND NOT (
  json_extract(value_json,'$.checkoutExpiredAt') IS NOT NULL AND json_extract(value_json,'$.payment') IS NULL
 ) AND (
  CASE WHEN json_extract(value_json,'$.shipping.service.kind')='digital' THEN
   json_extract(value_json,'$.payment.paidAt') IS NULL OR (
    json_type(value_json,'$.tax')='object' AND json_extract(value_json,'$.tax.transactionId') IS NULL AND NOT EXISTS (
     SELECT 1 FROM json_each(value_json,'$.refunds') r
     WHERE json_extract(r.value,'$.kind')='address_change' AND json_extract(r.value,'$.status')='succeeded'
    )
   )
  ELSE json_extract(value_json,'$.status') NOT IN ('shipped','picked_up') AND NOT EXISTS (
   SELECT 1 FROM json_each(value_json,'$.refunds') r
   WHERE json_extract(r.value,'$.status')='succeeded' AND (json_extract(r.value,'$.kind')='cancellation'
    OR json_extract(st_orders.value_json,'$.shipment.status')='partial' AND json_type(st_orders.value_json,'$.stockReturn')='object')
  ) AND (
   SELECT coalesce(sum(json_extract(r.value,'$.amountCents')),0) FROM json_each(value_json,'$.refunds') r WHERE json_extract(r.value,'$.status')='succeeded'
  )<max(json_extract(value_json,'$.totalCents'),1) END
  OR json_extract(value_json,'$.shipment.status')='pending'
  OR EXISTS (SELECT 1 FROM json_each(value_json,'$.refunds') r WHERE json_extract(r.value,'$.status')='pending')
 )`
 if (await env.DB.prepare(unsettled + ' LIMIT 1').bind(address).first()) {
  fail('PENDING_EFFECT', 'Resolve open payments, shipments and refunds before erasing customer details.')
 }
 if (!await tellBeforeErasure(env, address)) fail('RELAY_UNAVAILABLE', 'This person said stop to marketing mail, and the company’s mail relay did not take that in. Nothing was erased. Check the mail connection and try again.', 503)
 const portability = await createPortability({ db: env.DB, policy: portabilityPolicy })
 const erasedAt = new Date().toISOString()
 // Customer-uploaded files leave with the contact; the order line keeps only that a file was erased.
 const withFiles = (await env.DB.prepare("SELECT id,value_json,revision FROM st_orders WHERE json_extract(value_json,'$.customerEmail')=? AND EXISTS(SELECT 1 FROM st_uploads WHERE order_id=st_orders.id)").bind(address).all<{ id: string; value_json: string; revision: string }>()).results
 const scrubbed = withFiles.flatMap(row => {
  const order = JSON.parse(row.value_json)
  for (const line of order.lines) for (const answer of line.personalization ?? []) if (answer.fileId) { answer.value = 'Erased with customer files'; delete answer.fileId; delete answer.fileName }
  return [env.DB.prepare('UPDATE st_orders SET value_json=?,revision=? WHERE id=? AND revision=?').bind(JSON.stringify(order), crypto.randomUUID(), row.id, row.revision), changed(env.DB)]
 })
 // An agent's waiting request, and the answer kept for a repeated call, can name this customer, their orders or their returns.
 const owned = "SELECT id FROM st_orders WHERE lower(json_extract(value_json,'$.customerEmail'))=?1"
 const named = (await env.DB.prepare(`${owned} UNION SELECT id FROM st_return_cases WHERE order_id IN (${owned})`).bind(address).all<{ id: string }>()).results.map(row => row.id)
 await commit(env.DB, actor, [
  env.DB.prepare(`INSERT INTO st_guard(value) SELECT CASE WHEN NOT EXISTS (${unsettled}) THEN 1 ELSE 0 END`).bind(address),
  env.DB.prepare("DELETE FROM st_order_drafts WHERE json_extract(value_json,'$.customerEmail')=?").bind(address),
  ...scrubbed,
  ...reviewErasureStatements(env.DB,address,await digest(address)),
  env.DB.prepare('DELETE FROM st_tax_exemptions WHERE customer_email=?').bind(address),
  ...cartErasureStatements(env.DB,address),
  ...await privacyErasureStatements(env.DB,address),
  ...customerErasureStatements(env.DB,address),
  env.DB.prepare('DELETE FROM st_contact_messages WHERE email=?').bind(address),
  ...await customerRegistrationErasureStatements(env.DB,address),
  ...balanceErasureStatements(env.DB,address),
  ...historyErasureStatements(env.DB,address),
  env.DB.prepare("DELETE FROM st_parcel_claims WHERE order_id IN (SELECT id FROM st_orders WHERE lower(json_extract(value_json,'$.customerEmail'))=?)").bind(address),
  ...workflowErasureStatements(env.DB,address),
  ...headlessErasureStatements(env.DB,address),
  env.DB.prepare("UPDATE st_promotion_allocations SET customer_key='erased:'||order_id WHERE order_id IN (SELECT id FROM st_orders WHERE lower(json_extract(value_json,'$.customerEmail'))=?)").bind(address),
  env.DB.prepare("DELETE FROM st_uploads WHERE order_id IN (SELECT id FROM st_orders WHERE json_extract(value_json,'$.customerEmail')=?)").bind(address),
  ...await portability.invalidateTransfersStatements(),
  ...await portability.redactionStatements(),
  ...heldCallErasure(env.DB, [address, ...named]),
  // Rebuild annotations from their attribution fields only: even a redaction
  // reason can contain customer details. The transaction also fences old writes.
  env.DB.prepare(`UPDATE st_orders SET value_json=json_remove(json_set(value_json,
   '$.customerEmail',NULL,'$.requestDigest','','$.erasedAt',?,
   '$.notes',json((SELECT json_group_array(json_object(
    'id',json_extract(note.value,'$.id'),'by',json_extract(note.value,'$.by'),
    'at',json_extract(note.value,'$.at'),'text','Erased with customer contact'))
    FROM json_each(st_orders.value_json,'$.notes') note))),
   '$.shopper','$.shippingDetails','$.taxBillingAddress','$.tags','$.manualPayment.reference','$.movedFrom.recordId','$.shipping.postalCode','$.shipping.quote','$.hold.pier.shipTo','$.mailChecked','$.pickup.ready.mailedAt'),revision=lower(hex(randomblob(16)))
   WHERE json_extract(value_json,'$.customerEmail')=?`).bind(erasedAt, address),
  audit(env.DB, actor, crypto.randomUUID(), 'customer.email-erased'),
 ])
 return { erased: true, erasedAt }
}
