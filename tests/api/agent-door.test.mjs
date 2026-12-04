import assert from 'node:assert/strict'
import test from 'node:test'
import surface from '../../agent-surface.json' with { type: 'json' }
import { installation } from './harness.mjs'

test('Stall MCP challenges anonymous clients and offers its declared catalog reads to a current agent grant', async t => {
 const shop = await installation()
 t.after(() => shop.close())
 await shop.command('product.prepare', { sku: 'CUP-BLUE', name: 'Blue cup', description: '', unitCents: 1500, active: true })
 await shop.command('product.prepare', { sku: 'CUP-WHITE', name: 'White cup', description: '', unitCents: 1800, active: true })
 const rpc = (method, params, bearer) => shop.request('/mcp', {
  method: 'POST', as: '', body: { jsonrpc: '2.0', id: 1, method, params },
  headers: { accept: 'application/json, text/event-stream', ...(bearer ? { authorization: 'Bearer ' + bearer } : {}) },
 })
 const unauthenticated = await rpc('tools/list', {})
 assert.equal(unauthenticated.status, 401)
 const metadata = shop.origin + '/.well-known/oauth-protected-resource/mcp'
 assert.match(unauthenticated.headers.get('www-authenticate') ?? '', /^Bearer /)
 assert.ok(unauthenticated.headers.get('www-authenticate')?.includes(`resource_metadata="${metadata}"`))
 const resource = await shop.api(new URL(metadata).pathname, undefined, { as: '' })
 assert.equal(resource.resource, shop.origin + '/mcp')
 assert.deepEqual(resource.scopes_supported, ['catalog:read'])
 t.diagnostic('Anonymous /mcp returned 401 with the resource-metadata challenge')

 const grant = await shop.api('/api/stall/agent-token', {})
 const list = await rpc('tools/list', {}, grant.token)
 assert.equal(list.status, 200)
 const names = (await list.json()).result.tools.map(tool => tool.name)
 assert.deepEqual(names, surface.tools.map(tool => tool.name))
 t.diagnostic(`Authenticated tools/list returned ${names.join(', ')}`)

 const call = async (name, args) => {
  const response = await rpc('tools/call', { name, arguments: args }, grant.token)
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

 await shop.api('/api/stall/agent-token/revoke', { grantId: grant.id })
 assert.equal((await rpc('tools/list', {}, grant.token)).status, 401)
 t.diagnostic('Catalog reads returned the stored drafts, and a revoked grant returned 401')
})
