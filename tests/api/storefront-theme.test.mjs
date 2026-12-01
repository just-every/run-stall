import assert from 'node:assert/strict'
import test from 'node:test'
import { archive, installation, restore } from './harness.mjs'

const editor = '/api/stall/theme/editor'
const preview = id => '/api/stall/theme/preview?revision=' + id

test('STORE-001: native theme transport protects private revisions and rejects stale or invalid writes', async () => {
  const h = await installation()
  try {
    const initial = await h.api(editor)
    const theme = { ...initial.published.theme, heroTitle: 'Private studio opening' }
    const publishedId = initial.published.id
    const save = { publishedId, draftId: null, theme }
    const shopper = await h.signIn('theme-shopper@example.test')
    const admin = await h.signIn('theme-admin@example.test', 'admin')
    const staff = await h.signIn('theme-staff@example.test')
    const { operator: staffAccount } = await h.api('/auth/session', undefined, { as: staff })
    await h.command('staff.configure', { actorId: staffAccount.id, staffRole: 'administrator' })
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

    const second = await h.command('theme.save', { ...save, draftId: first.draft.id, theme: { ...theme, heroTitle: 'Revised studio opening' } }, { as: staff })
    await h.api(preview(first.draft.id), undefined, { status: 404 })
    await h.command('theme.publish', { publishedId, draftId: first.draft.id }, { status: 409 })
    assert.deepEqual(await h.api(editor), second)
    assert.deepEqual(await h.api(preview(second.draft.id), undefined, { as: staff }), second.draft.theme)
    await h.command('staff.configure', { actorId: staffAccount.id, staffRole: 'marketing' })
    await h.api(preview(second.draft.id), undefined, { as: staff, status: 403 })
    await h.command('theme.publish', { publishedId, draftId: second.draft.id }, { as: staff, status: 403 })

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

test('STORE-001: the owner can export and restore every theme field and revision without transferring authority', async () => {
  const source = await installation()
  let destination, empty
  try {
    const initial = await source.api(editor)
    const first = await source.command('theme.save', {
      publishedId: initial.published.id, draftId: null,
      theme: {
        starter: 'studio', typography: 'editorial', accent: '#174581', heroColor: '#f1e1ce',
        heroTitle: 'Kiln opening', heroText: 'Fresh from the studio.',
        logoUrl: '/brand/icon-192.png', heroImageUrl: 'https://images.example.test/hero.webp',
      },
    })
    const live = await source.command('theme.publish', { publishedId: initial.published.id, draftId: first.draft.id })
    const state = await source.command('theme.save', {
      publishedId: live.published.id, draftId: null,
      theme: { ...live.published.theme, heroTitle: 'Next opening', logoUrl: '/brand/icon-512.png' },
    })
    const before = (await source.api('/api/stall/exports/records')).storefrontTheme
    assert.deepEqual(before, {
      draftId: state.draft.id, publishedId: state.published.id,
      revisions: [
        { ...state.published, publishedAt: state.history[0].publishedAt },
        { ...state.draft, publishedAt: null },
        { ...initial.published, publishedAt: null },
      ],
    })
    destination = await installation()
    await destination.api(preview(state.draft.id), undefined, { status: 404 })
    await restore(destination, await archive(source))
    await destination.api(preview(state.draft.id), undefined, { as: source.cookie, status: 401 })
    assert.deepEqual(await destination.api(editor), state)
    assert.deepEqual(await destination.api(preview(state.draft.id)), state.draft.theme)
    assert.deepEqual((await destination.api('/api/stall/exports/records')).storefrontTheme, before)

    // Exercise theme validation after the archive's integrity checks pass.
    const unsupported = { ...state.draft.theme, unknownSection: 'unsupported' }
    await source.db.prepare('UPDATE st_theme_revisions SET value_json=? WHERE id=?')
      .bind(JSON.stringify(unsupported), state.draft.id).run()
    empty = await installation()
    assert.deepEqual(await restore(empty, await archive(source), { status: 400 }), { error: 'staged_validation' })
    assert.deepEqual(await empty.api(editor), initial)
  } finally {
    await Promise.all([source.close(), destination?.close(), empty?.close()])
  }
})
