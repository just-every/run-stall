import assert from 'node:assert/strict'
import test from 'node:test'
import { checkTaxAgent } from '../agent-tax.mjs'
import { installation } from './harness.mjs'

const rpc = (shop, method, params, bearer) => shop.request('/mcp', {
 method: 'POST', as: '', body: { jsonrpc: '2.0', id: 1, method, params },
 headers: { accept: 'application/json, text/event-stream', ...(bearer ? { authorization: 'Bearer ' + bearer } : {}) },
})

test('Stall MCP challenges anonymous clients and offers its declared catalog reads to a current agent grant', async t => {
 const shop = await installation()
 t.after(() => shop.close())
 await shop.command('product.prepare', { sku: 'CUP-BLUE', name: 'Blue cup', description: '', unitCents: 1500, active: true })
 await shop.command('product.prepare', { sku: 'CUP-WHITE', name: 'White cup', description: '', unitCents: 1800, active: true })
 // A product that exists is prepared again only against its current revision, and the refusal says where to read it.
 const change = { sku: 'CUP-WHITE', name: 'White cup', description: 'Porcelain', unitCents: 1800, active: true }
 const { error } = await shop.command('product.prepare', change, { status: 409 })
 assert.equal(error.code, 'CHANGED'); assert.match(error.message, /CUP-WHITE.*GET \/api\/stall\/state.*revision/)
 const { revision } = (await shop.api('/api/stall/state')).products.find(product => product.id === change.sku)
 await shop.command('product.prepare', { ...change, revision })
 const unauthenticated = await rpc(shop, 'tools/list', {})
 assert.equal(unauthenticated.status, 401)
 const metadata = shop.origin + '/.well-known/oauth-protected-resource/mcp'
 assert.match(unauthenticated.headers.get('www-authenticate') ?? '', /^Bearer /)
 assert.ok(unauthenticated.headers.get('www-authenticate')?.includes(`resource_metadata="${metadata}"`))
 const resource = await shop.api(new URL(metadata).pathname, undefined, { as: '' })
 assert.equal(resource.resource, shop.origin + '/mcp')
 assert.deepEqual(resource.scopes_supported, ['catalog:prepare', 'catalog:publish', 'catalog:read', 'catalog:refresh',
  'collections:publish', 'fulfillment:dispatch', 'income:elsewhere', 'orders:find', 'orders:list', 'orders:read', 'payouts:read', 'refunds:prepare', 'returns:accept', 'returns:prepare', 'returns:read', 'returns:request', 'sales:codes', 'sales:export', 'sales:read',
  'shipping:publish', 'stock:elsewhere', 'stops:read', 'stops:write', 'storefront:read', 'storefront:refresh', 'tax:prepare', 'tax:read', 'work:read'])
 t.diagnostic('Anonymous /mcp returned 401 with the resource-metadata challenge')

 const grant = await shop.api('/api/stall/agent-token', {})
 const list = await rpc(shop, 'tools/list', {}, grant.token)
 assert.equal(list.status, 200)
 const names = (await list.json()).result.tools.map(tool => tool.name)
 assert.deepEqual(names, ['stall.catalog.list', 'stall.catalog.read'])
 for (const name of ['stall.storefront.inspect', 'stall.storefront.refresh', 'stall.shipping.set', 'stall.collection.save',
  'stall.catalog.prepare', 'stall.order.list', 'stall.shipment.dispatch', 'stall.return.list', 'stall.return.accept', 'stall.return.prepare_refund',
  'stall.catalog.inspect', 'stall.catalog.publish', 'stall.catalog.refresh', 'stall.payout.list', 'stall.payout.read', 'stall.sales.by_code', 'stall.sales.export', 'stall.sales.reconcile', 'stall.order.read', 'stall.refund.prepare', 'stall.sale.elsewhere', 'stall.sale.income', 'stall.tax.inspect', 'stall.tax.prepare', 'stall.tax.report']) {
  const refused = await rpc(shop, 'tools/call', { name, arguments: {} }, grant.token)
  assert.equal(refused.status, 403)
  assert.equal((await refused.json()).error.data.code, 'insufficient_scope')
 }
 t.diagnostic(`Authenticated tools/list returned ${names.join(', ')}`)

 const call = async (name, args) => {
  const response = await rpc(shop, 'tools/call', { name, arguments: args }, grant.token)
  assert.equal(response.status, 200)
  const { result } = await response.json()
  assert.equal(result.isError, false)
  return result.structuredContent
 }
 const first = await call('stall.catalog.list', { limit: 1 })
 assert.equal(first.nextCursor, 'CUP-BLUE')
 const next = await call('stall.catalog.list', { limit: 1, after: first.nextCursor })
 assert.equal(next.products[0].sku, 'CUP-WHITE')
 assert.deepEqual(await call('stall.catalog.read', { sku: 'CUP-BLUE' }), first.products[0])
 assert.equal(first.products[0].hasDraft, true)
 assert.equal(first.products[0].unitCents, 1500)

 // The owner may let one credential read the sales report and the work list. It still sends, pays and publishes nothing.
 await shop.api('/api/stall/agent-token', { reports: 'yes' }, { status: 400 })
 const reports = await shop.api('/api/stall/agent-token', { reports: true })
 const elected = (await (await rpc(shop, 'tools/list', {}, reports.token)).json()).result.tools.map(tool => tool.name)
 assert.deepEqual(elected, ['stall.catalog.list', 'stall.catalog.read', 'stall.sales.reconcile', 'stall.work.list'])
 assert.deepEqual([reports.tools, grant.tools], [elected, names])
 const read = async (name, args) => (await (await rpc(shop, 'tools/call', { name, arguments: args }, reports.token)).json()).result
 assert.equal((await read('stall.sales.reconcile', { from: '2026-12-01', to: '2026-12-07' })).isError, false)
 assert.equal((await read('stall.work.list', {})).structuredContent.total, 0)
 for (const name of ['stall.shipment.dispatch', 'stall.catalog.publish', 'stall.sales.export', 'stall.order.find']) assert.equal((await rpc(shop, 'tools/call', { name, arguments: {} }, reports.token)).status, 403)
 assert.deepEqual((await shop.api('/api/stall/agent-token')).grants.map(row => row.reports).sort(), [false, true])
 await shop.api('/api/stall/agent-token/revoke', { grantId: reports.id })
 assert.equal((await rpc(shop, 'tools/list', {}, reports.token)).status, 401)

 await shop.api('/api/stall/agent-token/revoke', { grantId: grant.id })
 assert.equal((await rpc(shop, 'tools/list', {}, grant.token)).status, 401)
 t.diagnostic('Catalog reads returned the stored drafts, and a revoked grant returned 401')
})

test('An owner can approve a held catalog read only while its native grant still authorizes the sponsor', async t => {
 const shop = await installation()
 t.after(() => shop.close())
 await shop.command('product.prepare', { sku: 'HELD-CUP', name: 'Held cup', description: '', unitCents: 1200, active: true })
 const { document } = await shop.api('/agents/api/policy')
 await shop.api('/agents/api/policy', {
  document: { ...document, rules: [{ id: 'hold-catalog', class: 'standard', do: 'approval', approver: ['role:owner'], wait: 'PT1H' },
   { id: 'block-publication', class: 'external', do: 'blocked' }] },
 }, { method: 'PUT' })

 const holdRead = async () => {
  const grant = await shop.api('/api/stall/agent-token', {})
  const params = { name: 'stall.catalog.read', arguments: { sku: 'HELD-CUP' } }
  const response = await rpc(shop, 'tools/call', params, grant.token)
  assert.equal(response.status, 200)
  const { result } = await response.json()
  const error = result._meta['com.runeditrun/error']
  assert.equal(error.code, 'approval_required')
  assert.equal(result.structuredContent, undefined)
  const path = '/agents/api/approvals/' + encodeURIComponent(error.approval.id)
  const { approval } = await shop.api(path)
  assert.equal(approval.state, 'pending')
  return { grant, path, choice: { revision: approval.revision, summary_sha256: approval.summary_sha256 },
   retry: { ...params, requestState: result.requestState } }
 }
 const approve = async ({ path, choice }) => (await shop.api(path + '/approve', choice)).approval

 const valid = await holdRead()
 assert.equal((await approve(valid)).state, 'executed')
 const response = await rpc(shop, 'tools/call', valid.retry, valid.grant.token)
 assert.equal(response.status, 200)
 assert.equal((await response.json()).result.structuredContent.sku, 'HELD-CUP')

 const revoked = await holdRead()
 await shop.api('/api/stall/agent-token/revoke', { grantId: revoked.grant.id })
 const refused = await approve(revoked)
 assert.equal(refused.state, 'refused')
 assert.equal(refused.code, 'insufficient_scope')

 const expired = await holdRead()
 await shop.db.prepare('UPDATE st_agent_tokens SET expires_at=0 WHERE id=?').bind(expired.grant.id).run()
 const stale = await holdRead()
 await shop.db.prepare('UPDATE st_agent_tokens SET actor_version=actor_version-1 WHERE id=?').bind(stale.grant.id).run()
 const reassigned = await holdRead()
 const admin = await shop.signIn('other-sponsor@example.test', 'admin')
 const { operator } = await shop.api('/auth/session', undefined, { as: admin })
 await shop.db.prepare('UPDATE st_agent_tokens SET actor_id=?,actor_version=? WHERE id=?')
  .bind(operator.id, operator.version, reassigned.grant.id).run()

 for (const [exercise, held] of Object.entries({ expired, stale, reassigned })) {
  const approval = await approve(held)
  assert.deepEqual([approval.state, approval.code], ['refused', 'insufficient_scope'], exercise)
 }
 t.diagnostic('The valid grant read the product. Revoked, expired, stale-version, and reassigned grants all refused at approval.')

 // The same yes, asked by a paired Business agent for the shop's sales tax settings.
 await checkTaxAgent(t)
})
