import { audit, changed, commit } from './access'
import { fail, requirePerson, text, type Actor } from './model'
import { authorize } from './permissions'
import { defaultTheme, originalThemeId, type StorefrontTheme, type ThemeEditorState, type ThemeRevision } from './theme'
import { validateTheme } from './theme-values.mjs'

const original: ThemeRevision = { id: originalThemeId, theme: defaultTheme }
type ThemeRow = { id: string; value_json: string }
const revision = (row: ThemeRow): ThemeRevision => ({ id: row.id, theme: JSON.parse(row.value_json) })

export function authorizeTheme(actor: Actor) {
  requirePerson(actor)
  authorize(actor, 'admin')
}

export async function themeRecords(db: D1Database) {
  const [states, revisions] = await db.batch<ThemeRow & { draft_id: string | null; published_id: string | null; published_at: string | null }>([
    db.prepare('SELECT draft_id,published_id FROM st_theme_state WHERE id=1'),
    db.prepare('SELECT id,value_json,published_at FROM st_theme_revisions ORDER BY published_at DESC,rowid DESC'),
  ])
  return {
    draftId: states.results[0]?.draft_id ?? null,
    publishedId: states.results[0]?.published_id ?? originalThemeId,
    revisions: [...revisions.results.map(row => ({ ...revision(row), publishedAt: row.published_at })), { ...original, publishedAt: null }],
  }
}

export async function publishedTheme(db: D1Database): Promise<StorefrontTheme> {
  const row = await db.prepare('SELECT r.id,r.value_json FROM st_theme_state s JOIN st_theme_revisions r ON r.id=s.published_id WHERE s.id=1').first<ThemeRow>()
  return row ? revision(row).theme : defaultTheme
}

export async function themeEditorState(db: D1Database): Promise<ThemeEditorState> {
  const [state, history] = await db.batch<ThemeRow & { published_at: string | null; isDraft: number; isLive: number; title: string }>([
    db.prepare('SELECT r.id,r.value_json,r.id=s.draft_id AS isDraft,r.id=s.published_id AS isLive FROM st_theme_state s JOIN st_theme_revisions r ON r.id IN (s.draft_id,s.published_id) WHERE s.id=1'),
    db.prepare("SELECT id,published_at,json_extract(value_json,'$.heroTitle') AS title FROM st_theme_revisions WHERE published_at IS NOT NULL ORDER BY published_at DESC,rowid DESC"),
  ])
  const draft = state.results.find(row => row.isDraft)
  const published = state.results.find(row => row.isLive)
  return {
    draft: draft ? revision(draft) : null,
    published: published ? revision(published) : original,
    history: [...history.results.map(row => ({ id: row.id, title: row.title, publishedAt: row.published_at })), { id: original.id, title: 'Original Classic theme', publishedAt: null }],
  }
}

export async function previewTheme(db: D1Database, id: string): Promise<StorefrontTheme> {
  if (id === originalThemeId) return defaultTheme
  const row = await db.prepare(`SELECT id,value_json FROM st_theme_revisions WHERE id=?
    AND (published_at IS NOT NULL OR id=(SELECT draft_id FROM st_theme_state WHERE id=1))`).bind(id).first<ThemeRow>()
  if (!row) fail('NOT_FOUND', 'This theme revision is no longer available.', 404)
  return revision(row).theme
}

export async function refreshStorefront(db: D1Database, actor: Actor, payload: Record<string, unknown>) {
  authorize(actor, 'admin')
  if (actor.businessTool !== 'stall.storefront.refresh' || !actor.businessConsent || !actor.businessGuards)
    fail('FORBIDDEN', 'Use signed storefront authority.', 403)
  const { published, draft } = await themeEditorState(db)
  if (draft || published.id !== payload.publishedId) fail('CHANGED', 'Inspect the live theme and leave any pending draft for the desk.')
  let theme: StorefrontTheme
  try { theme = validateTheme({ ...published.theme, heroTitle: payload.heroTitle, heroText: payload.heroText }) }
  catch (error) { return fail('INPUT', (error as Error).message, 400) }
  const id = crypto.randomUUID()
  await commit(db, actor, [
    db.prepare('INSERT OR IGNORE INTO st_theme_state(id) VALUES(1)'),
    db.prepare('INSERT INTO st_theme_revisions(id,value_json,published_at) VALUES(?,?,?)').bind(id, JSON.stringify(theme), new Date().toISOString()),
    db.prepare('UPDATE st_theme_state SET published_id=? WHERE id=1 AND draft_id IS NULL AND published_id IS ?')
      .bind(id, published.id === originalThemeId ? null : published.id),
    changed(db), audit(db, actor, id, 'theme.publish'),
  ])
  return { publishedId: id }
}

export async function themeCommand(db: D1Database, actor: Actor, type: string, payload: Record<string, unknown>) {
  authorizeTheme(actor)
  const expectedLive = text(payload.publishedId, 'Published revision', 60)
  const publishedId = expectedLive === originalThemeId ? null : expectedLive
  const expectedDraft = payload.draftId === null ? null : text(payload.draftId, 'Draft revision', 60)
  const now = new Date().toISOString()
  const statements = [db.prepare('INSERT OR IGNORE INTO st_theme_state(id) VALUES(1)')]
  let id: string
  if (type === 'theme.save') {
    let theme: StorefrontTheme
    try { theme = validateTheme(payload.theme) }
    catch (error) { return fail('INPUT', (error as Error).message, 400) }
    id = crypto.randomUUID()
    statements.push(
      db.prepare('INSERT INTO st_theme_revisions(id,value_json) VALUES(?,?)').bind(id, JSON.stringify(theme)),
      db.prepare('UPDATE st_theme_state SET draft_id=? WHERE id=1 AND draft_id IS ? AND published_id IS ?').bind(id, expectedDraft, publishedId),
      changed(db),
      db.prepare('DELETE FROM st_theme_revisions WHERE id=? AND published_at IS NULL').bind(expectedDraft),
    )
  } else if (type === 'theme.publish') {
    if (!expectedDraft) fail('INPUT', 'Save a draft before publishing.', 400)
    id = expectedDraft
    statements.push(
      db.prepare('UPDATE st_theme_state SET published_id=draft_id,draft_id=NULL WHERE id=1 AND draft_id=? AND published_id IS ?').bind(id, publishedId),
      changed(db),
      db.prepare('UPDATE st_theme_revisions SET published_at=? WHERE id=?').bind(now, id),
    )
  } else {
    id = text(payload.revisionId, 'Rollback revision', 60)
    if (id === expectedLive) fail('INPUT', 'Choose a different published revision.', 400)
    statements.push(
      db.prepare(`UPDATE st_theme_state SET published_id=? WHERE id=1 AND draft_id IS ? AND published_id IS ?
        AND (?=? OR EXISTS (SELECT 1 FROM st_theme_revisions WHERE id=? AND published_at IS NOT NULL))`)
        .bind(id === originalThemeId ? null : id, expectedDraft, publishedId, id, originalThemeId, id),
      changed(db),
    )
  }
  await commit(db, actor, [...statements, audit(db, actor, id, type)])
  return themeEditorState(db)
}
