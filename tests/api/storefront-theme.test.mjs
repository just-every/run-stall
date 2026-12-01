import assert from 'node:assert/strict'
import test from 'node:test'
import { installation } from './harness.mjs'

test('STORE-001: native theme transport protects private revisions and rejects stale or invalid writes', async () => {
  const h = await installation()
  try {
    const editor = '/api/stall/theme/editor'
    const preview = id => '/api/stall/theme/preview?revision=' + id
    const initial = await h.api(editor)
    const theme = { ...initial.published.theme, heroTitle: 'Private studio opening' }
    const publishedId = initial.published.id
    const save = { publishedId, draftId: null, theme }
    const shopper = await h.signIn('theme-shopper@example.test')
    const admin = await h.signIn('theme-admin@example.test', 'admin')
    const { token } = await h.api('/api/stall/agent-token', {})
    const agent = { headers: { authorization: 'Bearer ' + token }, as: '' }

    for (const [options, status] of [[{ as: '' }, 401], [{ as: shopper }, 403], [agent, 403]]) {
      await h.api(editor, undefined, { ...options, status })
      await h.command('theme.save', save, { ...options, status })
    }
    await h.command('theme.save', save, { headers: { origin: 'https://other-shop.example.test' }, status: 403 })
    for (const change of [{ accent: '#123;display:none' }, { logoUrl: '/\\other-shop.example.test/logo.png' }, { heroImageUrl: 'http://other-shop.example.test/hero.png' }]) {
      await h.command('theme.save', { ...save, theme: { ...theme, ...change } }, { status: 400 })
    }

    const first = await h.command('theme.save', save, { as: admin })
    assert.equal(first.published.id, publishedId)
    assert.deepEqual(await h.api(preview(first.draft.id), undefined, { as: admin }), theme)
    const refused = await h.request(preview(first.draft.id), { as: '' })
    assert.equal(refused.status, 401)
    assert.equal(refused.headers.get('cache-control'), 'no-store')
    assert.ok(!(await refused.text()).includes(theme.heroTitle))
    await h.api(preview(first.draft.id), undefined, { as: shopper, status: 403 })
    await h.api(preview(first.draft.id), undefined, { ...agent, status: 403 })
    await h.command('theme.save', save, { status: 409 })
    await h.command('theme.rollback', { publishedId, draftId: first.draft.id, revisionId: first.draft.id }, { status: 409 })

    const second = await h.command('theme.save', { ...save, draftId: first.draft.id, theme: { ...theme, heroTitle: 'Revised studio opening' } })
    await h.api(preview(first.draft.id), undefined, { status: 404 })
    await h.command('theme.publish', { publishedId, draftId: first.draft.id }, { status: 409 })
    assert.deepEqual(await h.api(editor), second)

    const live = await h.command('theme.publish', { publishedId, draftId: second.draft.id }, { as: admin })
    assert.deepEqual(live.published, second.draft)
    assert.equal(live.draft, null)

    const third = await h.command('theme.save', { publishedId: live.published.id, draftId: null, theme })
    const restored = await h.command('theme.rollback', { publishedId: live.published.id, draftId: third.draft.id, revisionId: publishedId }, { as: admin })
    assert.deepEqual(restored.published, initial.published)
    assert.deepEqual(restored.draft, third.draft)
    assert.ok(restored.history.some(item => item.id === live.published.id))
    await h.command('theme.publish', { publishedId: live.published.id, draftId: third.draft.id }, { status: 409 })
  } finally { await h.close() }
})
