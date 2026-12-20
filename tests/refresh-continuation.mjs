// Executable proposal only. No Worker route accepts this assertion.
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { isDeepStrictEqual as equal } from 'node:util'
import { verifyJws } from '../src/modules/agent-door/credentials.ts'
import { signJws } from '../src/modules/agent-door/conformance/crypto.mjs'

const type = 'stall-refresh-continuation+jwt'
const digest = bytes => createHash('sha256').update(bytes).digest('hex')

// Additional gate after normal publish admission. Re-evaluate with transaction-time
// facts. Neither the incoming assertion nor the caller supplies the expected binding.
async function permits(proof, keys, expected, current) {
 const claims = await verifyJws(proof, type, keys)
 if (!claims) return false
 const { iat, exp, originalUntil, freshUntil, ...binding } = claims
 const { now, revoked, review, policy, executor } = current
 return equal(binding, expected) && Number.isSafeInteger(iat) && Number.isSafeInteger(exp) &&
  iat <= now && now < exp && exp - iat <= 300 && exp <= current.bearerExpiry &&
  Number.isSafeInteger(originalUntil) && Number.isSafeInteger(freshUntil) &&
  exp <= originalUntil && exp <= freshUntil &&
  current.bearerId === expected.bearerId && current.consent === expected.fresh &&
  current.publishKey === expected.publishKey && expected.original !== expected.fresh &&
  !revoked.includes(expected.original) && !revoked.includes(expected.fresh) &&
  !current.stopped && !current.paused && current.bearerActive && current.sponsorActive &&
  policy.exp > now && policy.revision === expected.policyRevision && policy.seq === expected.seq &&
  equal(executor, expected.executor) && review.state === 'reviewed' && review.id === expected.review &&
  review.decision_id === expected.operation && review.marked_by === expected.reviewer &&
  review.marked_at === expected.reviewedAt && current.product.revision === expected.operation &&
  current.product.id === expected.sku && digest(current.product.value_json) === expected.productHash
}

export async function exerciseContinuation({ shop, context, keys, second, sponsor, product, review, input, request }) {
 const { signer, business } = context
 const fresh = await verifyJws(second, 'at+jwt', keys)
 const audit = JSON.parse(await shop.db.prepare('SELECT row FROM agent_door_audit WHERE id=?')
  .bind(product.revision).first('row'))
 assert.deepEqual([audit.tool, audit.outcome, audit.decision, audit.operation_id, audit.review.id, audit.idempotency_key],
  ['stall.catalog.refresh', 'done', 'review', product.revision, review.id, input.idempotency_key])
 const policy = JSON.parse(await shop.db.prepare('SELECT envelope FROM agent_door_state WHERE id=1').first('envelope'))
 const activeOwner = await shop.db.prepare("SELECT id,version FROM oa_operators WHERE role='owner' AND status='active'").first()
 assert.equal(sponsor.id, audit.sponsor.id)
 assert.equal(audit.revision, policy.revision)
 assert.equal(review.marked_by, sponsor.id)
 assert.ok(review.marked_at)
 assert.equal(request.revision, product.revision)
 assert.equal(request.sku, product.id)
 const executor = { sponsor, agent: audit.agent, client: audit.client_id, scopes: audit.scopes }
 const expected = {
  v: 1, iss: signer.issuer, aud: shop.origin + '/mcp', installation: signer.installationId, business,
  action: 'stall.catalog.publish', original: audit.consent, fresh: fresh.consent, executor,
  operation: product.revision, base: input.revision, sku: product.id, productHash: digest(product.value_json),
  review: review.id, reviewer: review.marked_by, reviewedAt: review.marked_at,
  policyRevision: audit.revision, seq: policy.seq, publishKey: request.idempotency_key, bearerId: fresh.jti,
 }
 const now = Math.floor(Date.now() / 1000)
 const current = {
  now, policy, review: (await shop.api('/agents/api/reviews')).reviews.find(r => r.id === review.id),
  product: await shop.db.prepare('SELECT * FROM st_products WHERE id=?').bind(request.sku).first(),
  bearerId: fresh.jti, consent: fresh.consent, publishKey: request.idempotency_key,
  stopped: false, paused: false, revoked: [], bearerActive: true,
  bearerExpiry: fresh.exp, sponsorActive: true, executor: { sponsor: activeOwner, client: fresh.client_id,
   agent: { id: fresh.act.sub, name: fresh.act.name, specialist: fresh.act.specialist }, scopes: fresh.scope.split(' ') },
 }
 const sign = changes => signJws(signer.privateKey, signer.kid, type, {
  ...expected, iat: now, exp: fresh.exp, originalUntil: now + 600, freshUntil: now + 900, ...changes,
 })
 const proof = await sign({})
 const check = (token, changes) => permits(token, keys, expected, { ...current, ...changes })
 assert.equal(await check(proof), true)
 assert.equal(await check(second), false)
 assert.equal(await permits(proof, {}, expected, current), false)
 for (const field of Object.keys(expected)) {
  assert.equal(await check(await sign({ [field]: undefined })), false, 'missing ' + field)
  assert.equal(await check(await sign({ [field]: randomUUID() })), false, 'wrong ' + field)
 }
 for (const change of [{ originalUntil: undefined }, { freshUntil: undefined }, { originalUntil: now },
  { freshUntil: now }, { originalUntil: fresh.exp - 1 }, { iat: now + 1 }, { iat: now - 301 }, { exp: fresh.exp + 1 }, { exp: now }, { price: 1 }])
  assert.equal(await check(await sign(change)), false)
 for (const change of [
  { bearerId: randomUUID() }, { consent: randomUUID() }, { publishKey: randomUUID() },
  { revoked: [expected.original] }, { revoked: [expected.fresh] }, { now: fresh.exp },
  { stopped: true }, { paused: true }, { sponsorActive: false }, { bearerActive: false },
  { policy: { ...policy, seq: policy.seq + 1 } }, { policy: { ...policy, revision: policy.revision + 1 } },
  { policy: { ...policy, exp: now } }, { review: { ...review, state: 'flagged' } },
  { review: { ...review, decision_id: randomUUID() } }, { review: { ...review, marked_by: null } },
  { product: { ...product, revision: randomUUID() } },
  { product: { ...product, value_json: product.value_json.replace(input.description, 'Different') } },
  { product: { ...product, value_json: product.value_json.replace('2450', '2500') } },
 ]) assert.equal(await check(proof, change), false)
 for (const change of [{ sponsor: { ...sponsor, id: randomUUID() } }, { sponsor: { ...sponsor, version: sponsor.version + 1 } },
  { agent: { ...audit.agent, id: randomUUID() } }, { agent: { ...audit.agent, name: 'Other' } },
  { agent: { ...audit.agent, specialist: 'other' } }, { client: 'other' }, { scopes: ['catalog:publish'] }])
  assert.equal(await check(proof, { executor: { ...executor, ...change } }), false)
}
