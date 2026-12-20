import assert from 'node:assert/strict'
import { accessToken } from '../src/modules/agent-door/conformance/crypto.mjs'

export async function checkNarrowGrants({ shop, rpc, context, sales }) {
 const { tools } = context.surface
 for (const scope of new Set(tools.map(tool => tool.scope))) {
  const token = await accessToken(context, { scope })
  const listed = (await rpc(token, 'tools/list', {})).result.tools
  const allowed = tools.filter(t => t.scope === scope && scope !== 'catalog:refresh')
  assert.deepEqual(listed.map(t => t.name), allowed.map(t => t.name), scope)
 }

 // A valid preview and its real apply ID must stay inaccessible even if the
 // owner is signed in on the same connection.
 const history = '/api/stall/analytics/history'
 const { format } = await shop.api(history)
 const { previewId } = await shop.api(history, format.example)
 assert.ok(previewId)
 const before = await shop.api(history)
 const headers = { authorization: 'Bearer ' + sales }
 for (const as of ['', shop.cookie]) {
  const denied = { as, headers, status: 401 }
  await shop.api(history, format.example, denied)
  await shop.api(history + '/apply', { previewId, reviewed: true }, denied)
  await shop.api('/api/stall/agent-token', { expiresInDays: 45 }, denied)
  await shop.command('product.prepare', { sku: 'NO-WRITE', name: 'Cup', description: '', unitCents: 100, active: true }, denied)
 }
 assert.deepEqual(await shop.api(history), before)
 assert.deepEqual((await shop.api('/api/stall/state')).products, [])
}
