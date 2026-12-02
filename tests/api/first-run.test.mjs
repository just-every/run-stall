import assert from 'node:assert/strict'
import test from 'node:test'
import { build } from 'esbuild'
import { withFirstRun } from '@runeditrun/rer/modules/first-run'
import { installation } from './harness.mjs'

test('company setup prepares an untouched shop once and preserves native staff changes', async () => {
  const { outputFiles: [bundle] } = await build({
    entryPoints: ['src/stall/first-run.server.ts'],
    bundle: true, format: 'esm', platform: 'node', write: false,
  })
  const { applyFirstRun } = await import('data:text/javascript;base64,' + Buffer.from(bundle.contents).toString('base64'))
  const h = await installation()
  const state = () => h.api('/api/stall/state')
  const worker = { fetch: () => state() }
  const content = {
    about: 'Printed by hand in our paper studio.',
    timeZone: 'America/New_York',
    currency: 'USD',
    offers: [
      { name: 'Fern Cards', price: 18.50, sku: 'CARDS', description: 'Six blank cards.' },
      { name: 'Pocket Notebook', price: 12 },
      { name: 'Letterpress lesson', price: 50, minutes: 90 },
      { name: 'Price on request' },
      { name: 'Fractional cent price', price: 1.001 },
    ],
  }
  const installer = data => withFirstRun(worker, { content: data, apply: applyFirstRun })
  const freshRequest = (runtime, bindings = {}) => runtime.fetch(null, { DB: h.db, ...bindings })
  try {
    assert.equal((await freshRequest(installer(content), { RER_DEMO: '1' })).products.length, 0)
    await Promise.all([freshRequest(installer(content)), freshRequest(installer(content))])
    const first = await state()
    assert.equal(first.timeZone, 'America/New_York')
    assert.deepEqual(first.products.map(({ id, value }) => [id, value.draft.unitCents]), [['CARDS', 1850], ['POCKET-NOTEBOOK', 1200]])
    assert.ok(first.products.every(({ value }) => !value.active && !value.approval))
    assert.deepEqual((await h.api('/api/stall/catalogue', undefined, { as: '' })).products, [])
    assert.equal(first.orders.length, 0)
    assert.deepEqual(first.audit.filter(row => row.actor === 'installer').map(row => row.action).sort(),
      ['product.prepared', 'product.prepared', 'shop.configured', 'theme.published'])
    const original = await h.api('/api/stall/theme/editor')
    assert.equal(original.published.theme.heroText, content.about)
    assert.equal((await h.db.prepare('SELECT COUNT(*) AS count FROM rer_first_run').first()).count, 1)

    const draft = await h.command('theme.save', {
      publishedId: original.published.id, draftId: null,
      theme: { ...original.published.theme, heroText: 'An owner edit.' },
    })
    await h.command('shop.configure', { timeZone: 'America/Los_Angeles' })
    const cards = first.products[0]
    await h.command('product.prepare', { ...cards.value.draft, name: 'Owner-edited cards', revision: cards.revision })
    const edited = await state()
    const changed = await freshRequest(installer({ ...content, about: 'New setup answers.', timeZone: 'UTC',
      offers: [{ name: 'New offer', price: 10 }] }))
    assert.deepEqual(changed.products, edited.products)
    assert.deepEqual(changed.audit, edited.audit)
    assert.equal(changed.timeZone, 'America/Los_Angeles')
    assert.deepEqual(await h.api('/api/stall/theme/editor'), draft)
  } finally {
    await h.close()
  }
})
