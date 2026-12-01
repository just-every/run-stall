import assert from 'node:assert/strict'
import test from 'node:test'
import { archive, installation, restore } from './harness.mjs'

test('STORE-003: policy commands protect drafts, keep the live version during edits and preserve publication history', async () => {
 const shop = await installation(), secondShop = await installation()
 try {
  const desk = options => shop.api('/api/stall/policy-pages', undefined, options)
  const menus = async h => (await h.api('/api/stall/menus', undefined, { as: '' })).menus
  const command = (action, payload, options) => shop.command('policy.' + action, { slug: 'shipping', ...payload }, options)
  const initial = { revision: null, title: 'First shipping policy', body: 'Ships on weekdays.' }
  await desk({ as: '', status: 401 })
  const staff = await shop.signIn('policy-staff@example.test')
  await desk({ as: staff, status: 403 })
  await command('save', initial, { as: staff, status: 403 })
  const operator = (await shop.api('/auth/session', undefined, { as: staff })).operator
  await shop.command('staff.configure', { actorId: operator.id, staffRole: 'marketing' })
  assert.equal((await desk({ as: staff })).pages[0].revision, null)
  const { token } = await shop.api('/api/stall/agent-token', {})
  const agent = { as: '', headers: { authorization: `Bearer ${token}` }, status: 403 }
  await desk(agent)
  await command('save', initial, agent)
  await command('save', initial, { as: staff, headers: { origin: 'https://another-shop.example.test' }, status: 403 })

  const saved = await command('save', initial, { as: staff })
  const footerPath = '/shop/pages/shipping'
  const custom = { label: 'Delivery information', href: shop.origin + '/shop/pages/%73hipping?from=footer' }
  const help = { label: 'Order help', href: '/order' }
  await shop.command('menu.save', { name: 'footer', items: [help, custom].map(({ label, href }) => ({ label, to: { type: 'link', href } })) })
  assert.deepEqual((await menus(shop)).footer, [help])
  assert.deepEqual((await menus(secondShop)).footer, [])
  assert.equal((await secondShop.api('/api/stall/policy-pages')).pages[0].revision, null)
  await command('publish', { revision: saved.revision, publishAt: Date.now() - 60000 }, { status: 400 })
  const first = await command('publish', { revision: saved.revision, publishAt: null }, { as: staff })
  assert.equal(first.published.title, initial.title)
  assert.deepEqual((await menus(shop)).footer, [help, custom])
  await shop.command('staff.configure', { actorId: operator.id, staffRole: 'catalog' })
  await desk({ as: staff, status: 403 })
  await command('save', { ...initial, revision: first.revision }, { as: staff, status: 403 })

  const second = await command('save', { revision: first.revision, title: 'Revised shipping policy', body: 'Ships every day.' })
  await command('publish', { revision: first.revision, publishAt: null }, { status: 409 })
  const future = Date.now() + 600000
  const scheduled = await command('publish', { revision: second.revision, publishAt: future })
  assert.equal(scheduled.published.body, initial.body)
  assert.equal(scheduled.scheduled.body, 'Ships every day.')
  const third = await command('save', { revision: scheduled.revision, title: 'Final shipping policy', body: 'Ships Monday and Thursday.' })
  assert.equal(third.scheduled.body, 'Ships every day.')
  const cancelled = await command('cancel', { revision: third.revision })
  assert.equal(cancelled.scheduled, null)
  assert.equal(cancelled.published.body, initial.body)
  const final = await command('publish', { revision: cancelled.revision, publishAt: null })
  assert.equal(final.published.body, third.draft.body)
  assert.deepEqual((await menus(shop)).footer, [help, custom])
  const returns = await command('save', { slug: 'returns', revision: null, title: 'Workshop returns', body: 'Contact the workshop first.' })
  await command('publish', { slug: 'returns', revision: returns.revision, publishAt: future })

  const exported = (await shop.api('/api/stall/exports/records')).policyPages
  assert.deepEqual(exported.publications.map(item => item.title), [initial.title, third.draft.title, returns.draft.title])
  await restore(secondShop, await archive(shop))
  assert.deepEqual((await secondShop.api('/api/stall/exports/records')).policyPages, exported)
  // Absolute menu destinations retain their original address on transfer.
  assert.deepEqual((await menus(secondShop)).footer, [help, custom, { label: third.draft.title, href: footerPath }])
 } finally {
  await Promise.all([secondShop.close(), shop.close()])
 }
})
