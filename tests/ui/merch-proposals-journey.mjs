import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { startJourney } from './journey-kit.mjs'
import { sendFile, solidPng } from '../api/network.mjs'

// AI-005: real agent preparation, cited review, selective approval and source refusals.
let journey, journeyError
try {
  const sku = 'synthetic-stall-1501', collection = 'synthetic-stall-1502', variant = '1504', archived = 'synthetic-stall-1505'
  const newVariant = 'synthetic-stall-1506'
  journey = await startJourney({ name: 'merch-proposals', skus: [variant, newVariant] })
  const { h, page, capture } = journey
  const imageResponse = await sendFile(h, '/api/stall/media', solidPng(400, 400, [159, 117, 73]), 'image/png')
  assert.equal(imageResponse.status, 200)
  const image = await imageResponse.json()
  const details = { handle: sku, categories: ['Lighting'], attributes: [{ name: 'Finish', value: 'Brushed bronze' }], media: [{ id: image.id, kind: 'image', alt: 'Bronze table lamp on a desk' }],
    options: [{ name: 'Color', values: ['Bronze', 'Copper'] }, { name: 'Size', values: ['Small', 'Large'] }],
    variants: [{ sku: variant, options: { Color: 'Bronze', Size: 'Small' }, unitCents: 5400 }, { sku: archived, options: { Color: 'Copper', Size: 'Small' }, archived: true }] }
  let product = await h.command('product.prepare', { sku, name: 'Desk lamp', description: 'Adjustable table light.', unitCents: 4900, active: true, details })
  product = await h.command('product.approve', { sku, revision: product.revision })
  await h.command('collection.save', { handle: collection, title: 'Desk essentials', description: 'For the workspace.', kind: 'manual', skus: [], published: true })
  const credential = await h.api('/api/stall/agent-token', {}), agent = { as: '', headers: { authorization: `Bearer ${credential.token}` } }
  const bundle = await h.api(`/api/stall/merchandising?sku=${sku}`, undefined, agent)
  assert.ok(bundle.sources.some(source => source.id === `media:${image.id}`))
  const changes = [
    { field: 'name', value: 'Desk lamp · Lighting', citations: ['name', 'category:0'] },
    { field: 'description', value: 'Adjustable table light. · Brushed bronze', citations: ['description', 'attribute:0'] },
    { field: 'alt', target: image.id, value: 'Bronze table lamp on a desk · Desk lamp', citations: [`media:${image.id}`, 'name'] },
    { field: 'attribute', target: 'Finish', value: 'Brushed bronze', citations: ['attribute:0'] },
    { field: 'seoTitle', value: 'Desk lamp · Lighting', citations: ['name', 'category:0'] },
    { field: 'seoDescription', value: 'Adjustable table light.', citations: ['description'] },
    { field: 'collection', target: collection, value: collection, citations: [`collection:${collection}`] },
    { field: 'channel', value: 'google_product', citations: ['sku'] }
  ]
  const proposal = await h.command('merch.prepare', { sku, revision: bundle.revision, changes, requests: ['inventory', 'certification', 'reviews'] }, agent)
  // Fabricated claims go through the same public command transport as a real agent.
  for (const change of [
    { field: 'description', value: 'Certified safe for children', citations: ['description'] },
    { field: 'inventory', value: '100', citations: ['sku'] },
    { field: 'description', value: 'Five star customer favorite', citations: ['synthetic-stall-1503'] }
  ]) {
    const response = await h.request('/api/stall/commands', { method: 'POST', body: { type: 'merch.prepare', payload: { sku, revision: bundle.revision, changes: [change] } }, ...agent })
    assert.equal(response.status, 400)
    assert.equal((await response.json()).error.code, 'UNSUPPORTED_CLAIM')
  }
  // Load a fresh desk document so it reads the fixtures created after setup.
  await page.goto(journey.ready.url + `/app?journey=merch-proposals#products/${sku}`)
  const panel = page.getByRole('region', { name: 'Merchandising proposals', exact: true }), draft = panel.locator(`[data-proposal-id="${proposal.id}"]`)
  await draft.getByText('Unsupported requests refused', { exact: true }).waitFor()
  await panel.getByText('What are the product measurements and size guidance?', { exact: true }).first().waitFor()
  await panel.getByText('What materials are confirmed by the merchant?', { exact: true }).first().waitFor()
  await panel.getByText('What safety instructions or restrictions are confirmed?', { exact: true }).first().waitFor()
  await panel.locator('summary', { hasText: 'Approved source bundle' }).click()
  await capture('AI-005-source-and-refusals', panel)
  await panel.locator('summary', { hasText: 'Approved source bundle' }).click()
  const select = field => draft.locator(`[data-change-field="${field}"]`).getByRole('checkbox')
  await select('seoTitle').check()
  await draft.getByRole('button', { name: 'Preview selected changes', exact: true }).click()
  await draft.getByRole('button', { name: 'Approve 1 selected change', exact: true }).waitFor()
  // A changed selection discards the previous exact preview.
  await select('alt').check()
  assert.equal(await draft.getByRole('button', { name: /^Approve \d+ selected/ }).count(), 0)
  await select('collection').check(); await select('channel').check()
  await Promise.all([page.waitForResponse(response => new URL(response.url()).pathname === '/api/stall/merchandising'), panel.getByRole('button', { name: 'Refresh proposals', exact: true }).click()])
  for (const field of ['seoTitle', 'alt', 'collection', 'channel']) assert.equal(await select(field).isChecked(), true, `refresh retains ${field}`)
  await draft.getByRole('button', { name: 'Preview selected changes', exact: true }).click()
  await draft.getByRole('button', { name: 'Approve 4 selected changes', exact: true }).waitFor()
  await draft.getByRole('region', { name: 'Channel feed validation' }).getByText('Valid mapping', { exact: true }).waitFor()
  await draft.getByText(/Inventory is a timestamped validation observation/).waitFor()
  await capture('AI-005-selective-review', draft)
  const selected = ['seoTitle', 'alt', 'collection', 'channel'].map(field => proposal.changes.find(change => change.field === field).id)
  await draft.getByRole('button', { name: 'Approve 4 selected changes', exact: true }).click()
  await panel.locator(`[data-proposal-id="${proposal.id}"] > summary`, { hasText: 'Approved' }).waitFor()
  const saved = (await h.api('/api/stall/state')).products.find(row => row.id === sku)
  assert.equal(saved.value.name, product.value.name)
  assert.equal(saved.value.description, product.value.description)
  assert.equal(saved.value.details.seo.title, changes.find(change => change.field === 'seoTitle').value)
  assert.equal(saved.value.details.seo.description, undefined)
  assert.equal(saved.value.details.media[0].alt, changes.find(change => change.field === 'alt').value)
  const approved = (await h.api(`/api/stall/merchandising?sku=${sku}`)).proposals.find(row => row.id === proposal.id)
  assert.deepEqual(approved.selected, selected)
  assert.equal(approved.feed.connected, false); assert.equal(approved.feed.valid, true)
  const group = (await h.api('/api/stall/state')).merchandising.collections.find(row => row.id === collection)
  assert.ok(group.value.skus.includes(sku))
  await panel.locator(`[data-proposal-id="${proposal.id}"] > summary`).click()
  await capture('AI-005-approved-selection', panel.locator(`[data-proposal-id="${proposal.id}"]`))
  // A draft open in the browser must refuse a product change that happened elsewhere.
  const freshBundle = await h.api(`/api/stall/merchandising?sku=${sku}`, undefined, agent)
  const stale = await h.command('merch.prepare', { sku, revision: freshBundle.revision, changes: [{ field: 'seoDescription', value: saved.value.description, citations: ['description'] }] }, agent)
  await panel.getByRole('button', { name: 'Refresh proposals', exact: true }).click()
  const staleDraft = panel.locator(`[data-proposal-id="${stale.id}"]`)
  await staleDraft.getByRole('checkbox').check()
  const revision = await h.command('product.prepare', { ...saved.value, approval: undefined, revision: saved.revision, description: 'Updated approved table light.', details: {
    ...saved.value.details, variants: [...saved.value.details.variants, { sku: newVariant, options: { Color: 'Copper', Size: 'Large' }, unitCents: 6500 }]
  } })
  await h.command('product.approve', { sku, revision: revision.revision })
  await staleDraft.getByRole('button', { name: 'Preview selected changes', exact: true }).click()
  await staleDraft.getByRole('alert').filter({ hasText: 'A cited source changed.' }).waitFor()
  const refused = await h.request('/api/stall/commands', { method: 'POST', body: { type: 'merch.approve', payload: { id: stale.id, revision: stale.revision, selected: stale.changes.map(change => change.id) } } })
  assert.equal(refused.status, 409)
  assert.equal((await refused.json()).error.code, 'SOURCE_CHANGED')
  await capture('AI-005-stale-refusal', staleDraft)
  await panel.getByRole('button', { name: 'Refresh proposals', exact: true }).click()
  await staleDraft.getByText('The product has changed.', { exact: false }).waitFor()
  assert.equal(await staleDraft.getByRole('button', { name: 'Preview selected changes', exact: true }).isDisabled(), true)

  await page.getByRole('button', { name: 'Google Shopping feed', exact: true }).click()
  await page.getByText(/1 included · 2 excluded/).waitFor()
  await page.getByText('Variant is archived.', { exact: false }).waitFor()
  await capture('CHANNEL-001-feed-review', page.locator('main'))
  const downloading = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download Google Shopping XML', exact: true }).click()
  const download = await downloading
  assert.equal(download.suggestedFilename(), 'google-shopping.xml')
  const xml = await readFile(await download.path(), 'utf8')
  const items = await page.evaluate(xml => {
    const doc = new DOMParser().parseFromString(xml, 'application/xml')
    if (doc.querySelector('parsererror')) throw new Error('The feed is not well-formed XML.')
    const namespace = 'http://base.google.com/ns/1.0'
    return Array.from(doc.querySelectorAll('item'), item => Object.fromEntries(['id', 'price', 'availability', 'link'].map(key => [key, item.getElementsByTagNameNS(namespace, key)[0]?.textContent])))
  }, xml)
  assert.deepEqual(items, [{ id: variant, price: '54.00 USD', availability: 'in_stock', link: `${h.origin}/shop/${sku}?variant=${variant}` }])
  const landing = new URL(items[0].link)
  await page.goto(journey.ready.url + landing.pathname + landing.search)
  await page.getByRole('button', { name: 'Bronze', exact: true, pressed: true }).waitFor()
  await page.getByRole('button', { name: 'Add to basket · $54.00', exact: true }).waitFor()
  await page.getByRole('button', { name: 'Clear variant selection', exact: true }).click()
  await page.getByRole('button', { name: 'Copper', exact: true }).click()
  // The price can render while the new variant's delivery quote is still checking stock.
  const [quote] = await Promise.all([
    page.waitForResponse(response => new URL(response.url()).pathname === '/api/stall/shipping/quote'
      && response.request().method() === 'POST' && response.request().postDataJSON().lines[0].sku === newVariant),
    page.getByRole('button', { name: 'Large', exact: true }).click()
  ])
  assert.equal(quote.status(), 200)
  assert.ok((await quote.json()).services.length > 0, 'The selected variant has a shipping option')
  await page.getByRole('button', { name: 'Add to basket · $65.00', exact: true }).waitFor()
  await journey.dev.assertRunning()
} catch (error) { journeyError = error; throw error }
finally { await journey?.finish(journeyError) }
assert.deepEqual(journey.errors, [])
console.log('AI-005 and CHANNEL-001 merchandising journey passed: cited approval, stale source refusal, feed exclusions, XML download and variant landing')
