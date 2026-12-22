import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { archive, installation, restore } from './api/harness.mjs'
import surface from '../agent-surface.json' with { type: 'json' }
import { accessToken, autonomousPolicy, policyEnvelope, signJws } from '../src/modules/agent-door/conformance/crypto.mjs'
import { ownerSigninDigest } from '../src/modules/operator-auth/owner-signin-grant.mjs'

const issuer = 'https://business.example.test', installationId = randomUUID()
const email = 'owner@example.test', kid = 'shop'
const { privateKey, publicKey } = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify'])
const keys = { [kid]: await crypto.subtle.exportKey('jwk', publicKey) }
const bindings = origin => ({
 RER_OWNER_CLAIM_ISSUER: issuer, RER_OWNER_CLAIM_INSTALLATION_ID: installationId, RER_OWNER_CLAIM_PUBLIC_KEYS: JSON.stringify(keys),
 // A hosted Business names no owner here. The shop's claimed owner decides whose settings it takes.
 RER_BUSINESS_TRUST: JSON.stringify({ v: 1, issuer, audience: origin, subject: installationId, keys }),
})
const iat = Math.floor(Date.now() / 1000), exp = iat + 300
const claims = aud => ({ v: 1, iss: issuer, aud, email, installationId, iat, exp, jti: randomUUID() })
const status = '/api/rer/owner-claim-status'
async function verify(request, grant, body = {}) {
 const token = await signJws(privateKey, kid, 'rer-import-grant+jwt', grant)
 return request(status, { as: '', method: 'POST', body, headers: { authorization: 'Bearer ' + token } })
}
async function claimOwner({ request, origin }) {
 assert.equal((await verify(request, { ...claims(origin), action: 'owner-claim-status' })).status, 409)
 const token = await signJws(privateKey, kid, 'rer-owner-claim+jwt', claims(origin))
 const claim = () => request('/auth/owner-claim', { method: 'POST', body: { token } })
 const first = await claim()
 assert.equal(first.status, 303)
 assert.equal((await claim()).status, 409)
 return first
}

const shop = await installation({ built: true, bindings, claimOwner })
try {
 const { request, origin, db } = shop
 const owner = (await shop.api('/auth/session')).operator
 const grant = { ...claims(origin), action: 'owner-claim-status' }
 const response = await verify(request, grant)
 assert.equal(response.status, 200)
 const read = await response.json()
 assert.equal(read.challenge, grant.jti)
 assert.equal(read.installationId, installationId)
 assert.equal(read.appOrigin, origin)
 assert.equal(read.email, email)
 assert.deepEqual(read.owner, { id: owner.id, role: 'owner', status: 'active' })
 assert.equal((await request(status, { as: '', method: 'POST', body: {} })).status, 401)
 assert.equal((await request(status)).status, 405)
 assert.equal((await verify(request, grant, { owner: true })).status, 400)
 for (const change of [{ action: 'other' }, { email: 'other@example.test' }, { installationId: randomUUID() }, { aud: issuer }]) {
  const refused = await verify(request, { ...grant, ...change })
  assert.equal(refused.status, 403)
  assert.deepEqual(Object.keys(await refused.json()), ['error'])
 }

 // The deployment mints a one-use Open link by placing its digest in D1.
 const token = randomBytes(32).toString('base64url'), now = Date.now()
 await db.prepare('INSERT INTO oa_owner_signins(id,token_hash,operator_id,operator_version,created_at,expires_at) VALUES(?,?,?,?,?,?)')
  .bind(randomUUID(), await ownerSigninDigest(token), owner.id, owner.version, now, now + 60000).run()
 const open = () => request('/auth/owner-signin', { as: '', method: 'POST', body: { token } })
 const signedIn = await open()
 assert.equal(signedIn.status, 303)
 const cookie = signedIn.headers.getSetCookie().map(value => value.split(';')[0]).join('; ')
 assert.equal((await shop.api('/auth/session', undefined, { as: cookie })).operator.id, owner.id)
 assert.equal((await open()).status, 400)
 console.log('Signed owner challenge after setup retirement, refused requests, Open and replay passed.')

 const business = randomUUID(), tokenId = randomUUID()
 // Signed settings bind the Business before its first policy.
 const person = { email, sub: randomUUID() }
 const deliver = async (person, status) => shop.api('/api/rer/business-settings', {
  settings: await signJws(privateKey, kid, 'rer-business-settings+jwt', { v: 1, iss: issuer, aud: origin, sub: installationId,
   business, email: person.email, owner_id: person.sub, jti: randomUUID(), iat, exp, rev: 1, values: {}, logo: null, team: null }),
 }, { as: '', status })
 const context = { signer: { issuer, installationId, privateKey, kid }, business, origin, person,
  surface, seq: 0, revision: 0, agentId: randomUUID(), consent: randomUUID() }
 const adopt = async (document, change, status = 200) => shop.api('/api/rer/agent-policy', { policy: (await policyEnvelope(context, document, change)).policy }, { as: '', status })
 assert.equal((await deliver({ email: 'other@example.test', sub: randomUUID() }, 403)).error, 'invalid_settings')
 await adopt(null, { revision: null }, 409)
 await deliver(person, 200)
 await adopt(null, { revision: null })
 await adopt(autonomousPolicy(), { seq: 2 })
 const bearer = await accessToken(context, { scope: 'catalog:read' })
 const { result: listed } = await shop.api('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'stall.catalog.list', arguments: {} } },
  { as: '', headers: { accept: 'application/json, text/event-stream', authorization: 'Bearer ' + bearer } })
 assert.equal(listed.isError, false, JSON.stringify(listed))
 assert.deepEqual(listed.structuredContent.products, [])
 console.log('Settings of another owner were refused. Settings of the claimed owner were taken, a policy adopted and one agent read allowed.')
 const revoke = async installation => {
  const revocation = await signJws(privateKey, kid, 'rer-agent-access-revocation+jwt', {
   iss: issuer, aud: origin, business, installation_id: installation, token_id: tokenId, token_exp: exp, iat, exp,
  })
  return request('/api/rer/agent-access/revoke', { as: '', method: 'POST', body: { revocation } })
 }
 assert.equal((await revoke(randomUUID())).status, 403)
 assert.equal((await revoke(installationId)).status, 200)
 await db.prepare(`INSERT INTO agent_door_installer_grants
  (id,token_hash,request_jti,kid,agent,agent_name,job,scopes,sponsor,issued_at,expires_at)
  VALUES(?,?,?,?,?,?,?,?,?,?,?)`).bind(randomUUID(), randomBytes(32).toString('hex'), randomUUID(), kid,
   'catalog', 'Catalog', 'read', '["catalog:read"]', owner.id, iat, exp).run()
 const saved = await archive(shop)
 const target = await installation({ built: true })
 try {
  assert.equal((await restore(target, saved)).phase, 'complete')
  const denial = await target.db.prepare('SELECT * FROM agent_door_access_revocations').first()
  assert.deepEqual(denial, { issuer, origin, business, installation_id: installationId, token_id: tokenId, token_exp: exp })
  assert.equal(await target.db.prepare('SELECT id FROM agent_door_installer_grants').first(), null)
  assert.notEqual((await target.api('/auth/session')).operator.id, owner.id)
  console.log('Restore kept the signed denial and destination owner and omitted installer grants.')
 } finally { await target.close() }
} finally { await shop.close() }
