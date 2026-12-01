import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { readCsv } from './csv-reader.mjs'
import { archive, installation, restore } from './harness.mjs'
import { volumeStock } from './volume-stock.mjs'

const example = name => new URL(`../../examples/harbour-and-vine/${name}.json`, import.meta.url)
const product = JSON.parse(await readFile(example('product')))
const policy = JSON.parse(await readFile(example('workflow')))
const style = product.details.categories[0]
const workflowPath = '/api/stall/workflows'
const workflow = async (shop, type, payload, options) =>
 (await shop.api(workflowPath, { type, payload }, options)).result
const discover = (shop, key, value) => shop.api(
 '/api/stall/discover?' + new URLSearchParams({ [key]: value }), undefined, { as: '' },
)

async function staff(shop) {
 const cookie = await shop.signIn('duty-lead@example.test')
 const { operator } = await shop.api('/auth/session', undefined, { as: cookie })
 await shop.command('staff.configure', { actorId: operator.id, staffRole: 'fulfillment' })
 return operator.id
}

async function paidOrder(shop, hoursAgo) {
 const result = await shop.command('order.manual', {
  idempotencyKey: randomUUID(), customerEmail: 'buyer@example.test', name: 'Example buyer',
  address: { line1: '12 Cedar Lane', city: 'Austin', state: 'TX', postal_code: '78702', country: 'US' },
  lines: [{ sku: product.sku, quantity: 1 }], expectedTotalCents: product.unitCents,
  amountCents: product.unitCents, method: 'cash', receivedOn: new Date().toISOString().slice(0, 10),
 })
 const paidAt = new Date(Date.now() - hoursAgo * 3600_000).toISOString()
 await shop.db.prepare("UPDATE st_orders SET value_json=json_set(value_json,'$.payment.paidAt',?) WHERE id=?")
  .bind(paidAt, result.id).run()
 return result.id
}

test('Harbour & Vine category, 24-hour workflow, and recovery survive a Stall archive', async t => {
 const stock = volumeStock([product.sku])
 const start = () => installation({
  bindings: { PIER_ORIGIN: 'https://stock.example.test', PIER_SESSION: 'test-stock-network-edge', PIER_CUSTOMER_ID: 'shop' },
  outboundService: stock.forward,
 })
 const source = await start()
 t.after(() => source.close())

 const prepared = await source.command('product.prepare', product)
 assert.deepEqual((await discover(source, 'q', style)).order, [])
 const approved = await source.command('product.approve', { sku: product.sku, revision: prepared.revision })
 const pendingStyle = 'Amber'
 await source.command('product.prepare', {
  ...product, revision: approved.revision, details: { ...product.details, categories: [pendingStyle] },
 })
 const listing = (await source.api('/api/stall/catalogue', undefined, { as: '' })).products[0]
 assert.deepEqual(listing.categories, [style])
 for (const key of ['q', 'category']) assert.deepEqual((await discover(source, key, style)).order, [product.sku])
 assert.deepEqual((await discover(source, 'q', pendingStyle)).order, [])

 const exportProducts = await source.request('/api/stall/exports/products')
 assert.equal(exportProducts.status, 200)
 const rows = readCsv(await exportProducts.text())
 assert.deepEqual(rows.map(row => [row.state, JSON.parse(row.details).categories]), [
  ['current', [style]], ['draft', [pendingStyle]],
 ])

 await source.command('shop.configure', { timeZone: 'Australia/Melbourne' })
 const originalAssignee = await staff(source)
 const rule = await workflow(source, 'workflow.save', { rule: { ...policy, assigneeId: originalAssignee } })
 const overdue = await paidOrder(source, 25)
 await paidOrder(source, 12)
 const preview = await workflow(source, 'workflow.dry-run', { id: rule.id })
 assert.equal(preview.timeZone, 'Australia/Melbourne')
 assert.deepEqual(preview.matches.map(match => match.sourceId), [overdue])
 assert.equal((await workflow(source, 'workflow.schedule.preview', {
  date: '2026-12-01', localTime: '10:00',
 })).instant, '2026-11-30T23:00:00.000Z')
 await workflow(source, 'workflow.activate', { id: rule.id, revision: rule.revision })
 await workflow(source, 'workflow.run', {})
 await workflow(source, 'workflow.run', {})
 const before = await source.api(workflowPath)
 assert.deepEqual(before.tasks.map(task => [task.sourceId, task.assigneeId]), [[overdue, originalAssignee]])

 const report = await source.api('/api/stall/exports/records')
 assert.equal(report.timeZone, 'Australia/Melbourne')
 assert.deepEqual(report.products[0].value.details.categories, [style])
 assert.deepEqual(report.products[0].value.draft.details.categories, [pendingStyle])
 assert.deepEqual(report.workflows.rules[0].value, { ...policy, assigneeId: originalAssignee })

 const saved = await archive(source)
 const destination = await start()
 t.after(() => destination.close())
 await restore(destination, saved)
 assert.deepEqual((await discover(destination, 'q', style)).order, [product.sku])
 const restored = await destination.api(workflowPath)
 assert.equal(restored.timeZone, report.timeZone)
 assert.deepEqual(restored.rules[0].value, report.workflows.rules[0].value)
 assert.equal(restored.rules[0].localAuthority, false)
 assert.ok(!restored.staff.some(person => person.id === originalAssignee))
 await workflow(destination, 'workflow.activate', { id: rule.id, revision: rule.revision }, { status: 400 })

 const newAssignee = await staff(destination)
 const reassignment = { id: rule.id, revision: rule.revision, rule: { ...restored.rules[0].value, assigneeId: newAssignee } }
 const updated = await workflow(destination, 'workflow.save', reassignment)
 assert.equal(updated.state, 'paused')
 assert.deepEqual(updated.value, { ...policy, assigneeId: newAssignee })
 await workflow(destination, 'workflow.save', reassignment, { status: 409 })
 await workflow(destination, 'workflow.activate', { id: updated.id, revision: updated.revision })
 const after = await destination.api(workflowPath)
 assert.equal(after.rules[0].localAuthority, true)
 assert.deepEqual(after.tasks.map(task => [task.id, task.assigneeId]), [[before.tasks[0].id, originalAssignee]])
})
