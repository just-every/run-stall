import assert from 'node:assert/strict'
import test from 'node:test'
import { build } from 'esbuild'
import { withFirstRun } from '@runeditrun/rer/modules/first-run'
import { archive, installation, restore } from './harness.mjs'

async function loadFirstRun() {
  const { outputFiles: [bundle] } = await build({
    entryPoints: ['src/stall/first-run.server.ts'],
    bundle: true, format: 'esm', platform: 'node', write: false,
  })
  const { applyFirstRun } = await import('data:text/javascript;base64,' + Buffer.from(bundle.contents).toString('base64'))
  return (h, content) => withFirstRun({ fetch: () => h.api('/api/stall/state') }, { content, apply: applyFirstRun })
}

test('company setup prepares an untouched shop once and preserves native staff changes', async () => {
  const firstRun = await loadFirstRun()
  const h = await installation()
  const state = () => h.api('/api/stall/state')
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
  const installer = data => firstRun(h, data)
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
      ['offers.skipped', 'product.prepared', 'product.prepared', 'shop.configured', 'theme.published'])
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

test('offer prices are staged only in USD and every omitted offer is accounted for', async () => {
  const firstRun = await loadFirstRun()
  const h = await installation()
  try {
    const data = {
      currency: 'USD',
      offers: [
        { name: 'Paper Bag', price: 1 },
        { name: 'Imported Box', price: 15, currency: 'CAD' },
        { name: 'Foreign Coin', price: 1, currency: 'EUR' },
        { name: 'Another Bag', sku: 'PAPER_BAG', price: 0.29, currency: 'usd' },
      ],
    }
    const { products, audit } = await firstRun(h, data).fetch(null, { DB: h.db })
    assert.deepEqual(products.map(({ id, value }) => [id, value.draft.unitCents]), [['PAPER_BAG', 29]])
    const report = audit.filter(event => event.actor === 'installer' && event.action === 'offers.skipped')
    assert.equal(report.length, 1)
    assert.match(report[0].subject, /1 of 4/)
  } finally {
    await h.close()
  }
})

test('a fixed offset from RER does not block the storefront or valid draft setup', async () => {
  const firstRun = await loadFirstRun()
  const h = await installation()
  try {
    const data = { timeZone: '+05:30', currency: 'USD', offers: [{ name: 'Notebook', price: 12 }] }
    const state = await firstRun(h, data).fetch(null, { DB: h.db })
    assert.equal(state.timeZone, 'America/Chicago')
    assert.equal(state.products[0].value.draft.unitCents, 1200)
    assert.equal(state.audit.filter(event => event.actor === 'installer' && event.action === 'shop.time-zone-skipped').length, 1)
  } finally {
    await h.close()
  }
})

test('first startup after a restore preserves the archive’s empty shop records', async () => {
  const firstRun = await loadFirstRun()
  const source = await installation()
  const destination = await installation()
  try {
    const lines = await archive(source)
    assert.equal((await restore(destination, lines)).phase, 'complete')
    const before = await destination.api('/api/stall/state')
    const theme = await destination.api('/api/stall/theme/editor')
    const data = { about: 'Different shop copy.', timeZone: 'Pacific/Auckland', currency: 'USD', offers: [{ name: 'Notebook', price: 12 }] }
    const after = await firstRun(destination, data).fetch(null, { DB: destination.db })
    assert.deepEqual(after.products, before.products)
    assert.deepEqual(after.audit, before.audit)
    assert.equal(after.timeZone, before.timeZone)
    assert.deepEqual(await destination.api('/api/stall/theme/editor'), theme)

    await destination.command('customer.erase', { email: 'retired@example.test', confirm: 'ERASE' })
    assert.equal(await destination.db.prepare("SELECT id FROM rer_portability_jobs WHERE kind='import'").first(), null)
    const erased = await destination.api('/api/stall/state')
    const updated = await firstRun(destination, { ...data, about: 'Updated setup answers.' }).fetch(null, { DB: destination.db })
    assert.deepEqual(updated.products, erased.products)
    assert.deepEqual(updated.audit, erased.audit)
    assert.equal(updated.timeZone, erased.timeZone)
    assert.deepEqual(await destination.api('/api/stall/theme/editor'), theme)
  } finally {
    await Promise.all([source.close(), destination.close()])
  }
})
