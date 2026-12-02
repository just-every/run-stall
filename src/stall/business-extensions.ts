import { parcelClaimRecords } from './parcel-claims'
import { analyticsBusinessRecords } from './analytics/costs'
import { reviewBusinessRecords } from './reviews/store'
import { historyBusinessRecords } from './customers/order-history'
import { balanceBusinessRecords } from './customers/balances'
import { merchandisingProposals } from './proposals'
import { cartBusinessRecords } from './customers/cart'
import { privacyBusinessRecords } from './customers/privacy'
import { customerBusinessRecords } from './customers'
import { contactBusinessRecords } from './contact'
/** Owner-only commercial exports. Installation authority, endpoint consent,
 * native identity bindings and checkout fingerprints are deliberately omitted. */
export async function businessExtensions(db:D1Database) {
 const [rules,observations,decisions,alerts,customers,carts,events,deliveries,workflowRules,tasks,notifications,requests,drafts,receipts,promotions,allocations,returnPolicy,returnCases,returnEvents,returnFiles,parcelClaims]=await Promise.all([
  db.prepare('SELECT value_json FROM st_risk_rules WHERE id=1').first<{value_json:string}>(),
  db.prepare('SELECT value_json FROM st_risk ORDER BY order_id').all<{value_json:string}>(),
  db.prepare('SELECT * FROM st_risk_decisions ORDER BY decided_at,id').all(),
  db.prepare('SELECT * FROM st_risk_notifications ORDER BY created_at,id').all(),
  db.prepare('SELECT id,email,created_at AS createdAt FROM st_headless_customers ORDER BY id').all(),
  db.prepare('SELECT id,customer_id AS customerId,value_json,created_at AS createdAt FROM st_headless_carts ORDER BY id').all<any>(),
  db.prepare('SELECT id,kind,resource_id AS resourceId,occurred_at AS occurredAt FROM st_headless_events ORDER BY occurred_at,id').all(),
  db.prepare('SELECT id,event_id AS eventId,status,created_at AS createdAt,attempted_at AS attemptedAt,finished_at AS finishedAt,http_status AS httpStatus,replay_of AS replayOf FROM st_headless_deliveries ORDER BY created_at,id').all(),
  db.prepare('SELECT id,revision,state,value_json,created_at AS createdAt,updated_at AS updatedAt,checked_at AS checkedAt,error_code AS errorCode FROM st_workflow_rules ORDER BY id').all<any>(),
  db.prepare('SELECT * FROM st_workflow_tasks ORDER BY id').all(),
  db.prepare('SELECT * FROM st_workflow_notifications ORDER BY id').all(),
  db.prepare('SELECT * FROM st_workflow_requests ORDER BY id').all(),
  db.prepare('SELECT * FROM st_workflow_drafts ORDER BY prepared_at,task_id').all(),
  db.prepare('SELECT id,request_id AS requestId,order_id AS orderId,source_revision AS sourceRevision,lines_json,inspection_json,received_by AS receivedBy,created_at AS createdAt FROM st_return_receipts ORDER BY created_at,id').all<any>(),
  db.prepare('SELECT rule_json,id,revision,starts_at,ends_at,minimum_cents,max_customer_uses,max_total_uses,max_discount_cents,kind,revoked_at,created_at,updated_at FROM st_promotions ORDER BY created_at,id').all(),
  db.prepare('SELECT order_id,promotion_id,promotion_revision,discount_cents,status,reserved_at,used_at FROM st_promotion_allocations ORDER BY reserved_at,order_id').all(),
  db.prepare('SELECT revision,value_json FROM st_return_policy WHERE id=1').first<any>(),
  db.prepare('SELECT * FROM st_return_cases ORDER BY created_at,id').all<any>(),
  db.prepare('SELECT case_id AS caseId,at,text FROM st_return_events ORDER BY at,rowid').all(),
  db.prepare('SELECT id,order_id AS orderId,case_id AS caseId,name,mime,size,created_at AS createdAt FROM st_return_files ORDER BY created_at,id').all(),
  parcelClaimRecords(db),
 ])
 return {
  buyLinks:(await db.prepare('SELECT id,revision,value_json,revoked_at,restored FROM st_buy_links ORDER BY id').all<any>()).results.map(({value_json,...row})=>({...row,value:JSON.parse(value_json)})),
  analytics:await analyticsBusinessRecords(db),
  productReviews:await reviewBusinessRecords(db),
  merchandisingProposals:await merchandisingProposals(db),
  nativeCart:await cartBusinessRecords(db),
  customerDirectory:await customerBusinessRecords(db),
  customerBalances:await balanceBusinessRecords(db),
  customerOrderHistory:await historyBusinessRecords(db),
  customerPrivacy:await privacyBusinessRecords(db),
  storefrontMessages:await contactBusinessRecords(db),
  risk:{rules:rules?JSON.parse(rules.value_json):null,observations:observations.results.map(r=>JSON.parse(r.value_json)),decisions:decisions.results,notifications:alerts.results},
  headless:{customers:customers.results,carts:carts.results.map(({value_json,...r})=>({...r,lines:JSON.parse(value_json)})),events:events.results,deliveries:deliveries.results},
  workflows:{rules:workflowRules.results.map(({value_json,...r})=>({...r,value:JSON.parse(value_json)})),tasks:tasks.results,notifications:notifications.results,requests:requests.results,drafts:drafts.results},
  returns:{receipts:receipts.results.map(({lines_json,inspection_json,...r})=>({...r,lines:JSON.parse(lines_json),...(inspection_json?{inspection:JSON.parse(inspection_json)}:{})})),policy:returnPolicy?{revision:returnPolicy.revision,...JSON.parse(returnPolicy.value_json)}:null,cases:returnCases.results.map(({lines_json,policy_json,reservation_json,...r})=>({...r,lines:JSON.parse(lines_json),policy:JSON.parse(policy_json),reservation:reservation_json?JSON.parse(reservation_json):null})),events:returnEvents.results,attachments:returnFiles.results},
  parcelClaims,
  promotions:{rules:promotions.results,allocations:allocations.results},
 }
}
