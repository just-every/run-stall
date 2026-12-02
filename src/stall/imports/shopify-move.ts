import { sha256 } from '../../modules/import-kit/src/d1/index'
import type { Bindings } from '../../auth.server'
import { audit, commit, live } from '../access'
import { directoryAuthority } from '../customers/directory'
import { fail, type Actor } from '../model'
import { rawBody } from '../stripe'
import { customerMoveStatements, planShopifyCustomers } from './shopify-customers'
import { prepareShopifyOrders } from './shopify-history'
import type { Outcome } from './shopify-csv'
import { importError, stableId } from './validation'

const kinds = {
 customers: ['customers','addresses','emailConsent','smsConsent','whatsappConsent'],
 orders: ['orders','orderLines','refundTotals','fulfillments'],
}
type Kind = keyof typeof kinds

async function planOrders(db: D1Database, csv: string, source: string) {
 const [groups, [history, removals]] = await Promise.all([
  prepareShopifyOrders(csv,source),
  db.batch<{ source_key:string; email:string|null; value_json:string; email_hash:string }>([
   db.prepare('SELECT source_key,email,value_json FROM st_customer_order_history'),
   db.prepare('SELECT email_hash FROM st_review_erasures'),
  ]),
 ])
 const existing = new Map(history.results.map(row => [row.source_key,row]))
 const erased = new Set(removals.results.map(row => row.email_hash))
 const pending = []
 for (const group of groups) {
  if (!group.mapped) continue
  const {mapped,emailHash,outcomes} = group
  const previous = existing.get(mapped.sourceKey)
  const reason = emailHash && erased.has(emailHash) ? 'This contact was erased in Stall. Re-import would restore erased data.' :
   previous && (previous.email !== mapped.email || previous.value_json !== JSON.stringify(mapped.value)) ?
    'This Shopify order already has different or erased facts in Stall. Reconcile it before changing historical orders.' : null
  if (reason) {
   for (const outcome of outcomes) Object.assign(outcome,{state:'excluded',reason})
  } else if (previous) {
   for (const outcome of outcomes.filter(row => row.state === 'ready')) outcome.state = 'already'
  } else pending.push({...mapped,emailHash})
 }
 const statements: D1PreparedStatement[] = []
 for (let offset = 0; offset < pending.length; offset += 25) {
  const batch = JSON.stringify(pending.slice(offset,offset+25))
  statements.push(db.prepare(`INSERT INTO st_guard(value) SELECT CASE WHEN NOT EXISTS(
   SELECT 1 FROM json_each(?) row JOIN st_review_erasures erased ON erased.email_hash=json_extract(row.value,'$.emailHash')
  ) THEN 1 ELSE 0 END`).bind(batch))
  statements.push(db.prepare(`INSERT INTO st_customer_order_history(id,source_key,email,revision,value_json)
   SELECT json_extract(value,'$.id'),json_extract(value,'$.sourceKey'),json_extract(value,'$.email'),
   lower(hex(randomblob(16))),json_extract(value,'$.value') FROM json_each(?)`).bind(batch))
 }
 return {outcomes:groups.flatMap(group => group.outcomes),findings:groups.flatMap(group => group.findings),statements}
}

function tally(kind: Kind, outcomes: Outcome[], applied: boolean) {
 return Object.fromEntries(kinds[kind].map(kind => {
  const rows = outcomes.filter(row => row.kind === kind)
  const already = rows.filter(row => row.state === 'already').length
  const ready = rows.filter(row => row.state === 'ready').length
  return [kind,{input: rows.length,ready: applied ? 0 : ready,already,created: applied ? ready : 0,
   carried: already+(applied ? ready : 0),reportedNotCarried:rows.length-ready-already}]
 }))
}

export async function shopifyMoveResponse(request: Request, env: Bindings, actor: Actor, path: string) {
 const match = /^\/api\/stall\/customers\/shopify\/(customers|orders)\/(preview|apply)$/.exec(path)
 if (!match) return null
 directoryAuthority(actor,true)
 if (request.method !== 'POST') fail('METHOD','Use POST.',405)
 if (request.headers.get('sec-fetch-site') === 'cross-site') fail('ORIGIN','Use this installation’s customer desk.',403)
 const kind = match[1] as Kind, apply = match[2] === 'apply'
 let input: Record<string, unknown>
 const body = await rawBody(request, 12*1024*1024)
 try { input = JSON.parse(body) } catch { return fail('INPUT','Supply a JSON object with a Shopify CSV.',400) }
 if (!input || typeof input !== 'object' || Array.isArray(input) || typeof input.csv !== 'string')
  fail('INPUT','Supply the original Shopify CSV as csv and its stable shop identifier as source.',400)
 const csv = input.csv
 try {
  const shop = stableId(input.source, 'Shopify source').toLowerCase()
  if (shop.length > 90) fail('INPUT','Use a Shopify source identifier of at most 90 characters.',400)
  const source = 'shopify:'+shop
  const claim = await env.DB.prepare('SELECT claim_id FROM oa_bootstrap WHERE singleton=1').first<{claim_id:string}>()
  if (!claim) fail('FORBIDDEN','Finish local setup before importing.',403)
  const now = new Date().toISOString()
  const plan = kind === 'orders' ? await planOrders(env.DB,csv,source) : await (async () => {
   const customers = await planShopifyCustomers(env.DB,csv,source)
   return {...customers,statements:customerMoveStatements(env.DB,customers,now)}
  })()
  const {outcomes,findings,statements} = plan
  // An exact replay has the same reviewed eligibility even after ready rows exist.
  const reviewOutcomes = outcomes.map(row => row.state === 'already' ? {...row,state:'ready'} : row)
  const fingerprint = sha256(JSON.stringify(['stall-shopify-admin-v1',claim.claim_id,kind,source,sha256(csv),reviewOutcomes,findings]))
  if (apply) {
   if (input.fingerprint !== fingerprint || input.confirmed !== true)
    fail('REVIEW_CHANGED','Review the exact current Shopify CSV receipt, then confirm apply. No records were written.')
   if (statements.length) {
    try { await commit(env.DB,actor,[...statements,audit(env.DB,actor,kind,'shopify.csv-imported')]) }
    catch (error) {
     if (error instanceof Error && /CHECK constraint failed|UNIQUE constraint failed/.test(error.message))
      fail('REVIEW_CHANGED','The destination changed during import. Preview again. No records were written.')
     throw error
    }
   } else await live(env,actor)
  } else await live(env,actor)
  return Response.json({kind,source,fingerprint,counts:tally(kind,outcomes,apply),findings,
   rows:outcomes.map(row => apply && row.state === 'ready' ? {...row,state:'created'} : row)},
   {headers:{'cache-control':'no-store','referrer-policy':'no-referrer','x-content-type-options':'nosniff'}})
 } catch (error) {
  if (error instanceof Error && 'code' in error && typeof error.code === 'string' && /^(CSV_|PRODUCT_)/.test(error.code))
   fail(error.code,error.message,400)
  throw error
 }
}
