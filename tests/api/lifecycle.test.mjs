import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { archive, installation, restore } from './harness.mjs'
import { readCsv } from './csv-reader.mjs'

const { product, nextCategory, timeZone, workflow, staff } = JSON.parse(
  await readFile(new URL('../../examples/saltmarsh-outdoor/shop.json', import.meta.url), 'utf8'),
)

test('a Saltmarsh category and staff workflow survive data exit without carrying access', async t => {
  // Only the Pier boundary is synthetic. Native auth, commerce, workflows, D1
  // and archive transfers all run through Stall's Worker.
  const stock = {
    items: [{ id: 'dry-bag', sku: product.sku }],
    locations: [{ id: 'bin', kind: 'bin' }],
    positions: [{ itemId: 'dry-bag', locationId: 'bin', status: 'sellable', available: '3' }],
    parties: [{ id: 'saltmarsh-shop', kind: 'customer' }],
  }
  const source = await installation({
    bindings: {
      PIER_ORIGIN: 'https://stock.example.test', PIER_SESSION: 'synthetic-provider-session',
      PIER_CUSTOMER_ID: 'saltmarsh-shop',
    },
    outboundService: request => new URL(request.url).pathname === '/api/pier/state'
      ? Response.json(stock)
      : new Response('Unexpected provider request', { status: 500 }),
  })
  t.after(() => source.close())
  const member = await source.signIn(staff.email)
  const { operator } = await source.api('/auth/session', undefined, { as: member })
  await source.command('staff.configure', { actorId: operator.id, staffRole: staff.role })
  await source.command('shop.configure', { timeZone })

  let prepared = await source.command('product.prepare', product)
  const search = (query, report = 0) => source.api(
    '/api/stall/discover?' + new URLSearchParams({ q: query, report: String(report) }),
    undefined,
    { as: '' },
  )
  const [category] = product.details.categories
  assert.equal((await search(category)).total, 0)
  const published = await source.command('product.approve', { sku: prepared.id, revision: prepared.revision })
  const catalogue = await source.api('/api/stall/catalogue', undefined, { as: '' })
  assert.deepEqual(catalogue.products[0].categories, [category])
  assert.deepEqual((await search(category, 1)).order, [product.sku])
  prepared = await source.command('product.prepare', {
    ...product, revision: published.revision, details: { categories: [nextCategory] },
  })
  assert.equal((await search(nextCategory)).total, 0)

  const flow = async (type, payload, opts) => (await source.api('/api/stall/workflows', { type, payload }, opts)).result
  const rule = await flow('workflow.save', { rule: { ...workflow, assigneeId: operator.id } })
  const owner = (await source.api('/auth/session')).operator
  const otherRule = await flow('workflow.save', { rule: { ...workflow, name: 'Owner-only stock check', assigneeId: owner.id } })
  for (const entry of [rule, otherRule]) await flow('workflow.activate', { id: entry.id, revision: entry.revision })
  await flow('workflow.run', {})

  const assigned = await source.api('/api/stall/workflows', undefined, { as: member })
  assert.equal(assigned.canManage, false)
  assert.deepEqual(assigned.rules, [])
  assert.deepEqual(assigned.tasks.map(task => task.ruleName), [workflow.name])
  assert.equal(assigned.notifications.length, 1)
  const [task] = assigned.tasks
  assert.equal(Date.parse(task.dueAt) - Date.parse(task.createdAt), 90 * 60_000)
  await flow('workflow.task.complete', { id: task.id }, { as: member })
  await flow('workflow.run', {}, { as: member, status: 403 })
  await source.command('product.prepare', product, { as: member, status: 403 })
  await source.command('refund.prepare', {}, { as: member, status: 403 })
  await source.api('/api/stall/exports/records', undefined, { as: member, status: 403 })
  await source.api('/api/stall/portability/exports', {}, { as: member, status: 403 })

  for (let index = 0; index < 26; index++) await search('trail query ' + index, 1)
  assert.equal((await source.api('/api/stall/search-report')).top.length, 25)
  const records = await source.api('/api/stall/exports/records')
  assert.equal(records.searchTerms.length, 27)
  assert.ok(records.searchTerms.some(term => term.query === category.toLowerCase() && term.noResults === 0))
  assert.equal(records.products[0].revision, prepared.revision)
  assert.deepEqual(records.products[0].value.details.categories, [category])
  assert.deepEqual(records.products[0].value.draft.details.categories, [nextCategory])
  const csv = readCsv(await (await source.request('/api/stall/exports/products')).text())
  assert.deepEqual(csv.map(row => JSON.parse(row.details).categories), [[category], [nextCategory]])

  const saved = await archive(source)
  const destination = await installation({ bindings: { OWNER_EMAIL: 'recovery@example.test' } })
  t.after(() => destination.close())
  await restore(destination, saved)
  const recovered = await destination.api('/api/stall/exports/records')
  assert.deepEqual(recovered.products, records.products)
  assert.deepEqual(recovered.searchTerms, records.searchTerms)
  assert.equal(recovered.timeZone, timeZone)
  assert.equal((await destination.api('/auth/session')).operator.email, 'recovery@example.test')
  assert.ok(!(await destination.api('/api/stall/staff')).staff.some(person => person.email === staff.email))
  const restoredWork = await destination.api('/api/stall/workflows')
  assert.equal(restoredWork.rules.find(entry => entry.id === rule.id).localAuthority, false)
  assert.equal(restoredWork.tasks.find(entry => entry.id === task.id).status, 'completed')

  const rehired = await destination.signIn(staff.email)
  await destination.api('/api/stall/workflows', undefined, { as: rehired, status: 403 })
  const recoveredStaff = (await destination.api('/auth/session', undefined, { as: rehired })).operator
  assert.notEqual(recoveredStaff.id, operator.id)
  await destination.command('staff.configure', { actorId: recoveredStaff.id, staffRole: staff.role })
  assert.deepEqual((await destination.api('/api/stall/workflows', undefined, { as: rehired })).tasks, [])
})
