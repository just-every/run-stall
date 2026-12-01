import { audit, changed, commit } from './access'
import { fail, requirePerson, text, type Actor } from './model'
import { authorize } from './permissions'
import { defaultTheme, originalThemeId, type StorefrontTheme, type ThemeEditorState, type ThemeRevision } from './theme'

const original: ThemeRevision = { id: originalThemeId, theme: defaultTheme }
type ThemeRow = { id: string; value_json: string }
const revision = (row: ThemeRow): ThemeRevision => ({ id: row.id, theme: JSON.parse(row.value_json) })

export function authorizeTheme(actor: Actor) {
  requirePerson(actor)
  authorize(actor, 'admin')
}

function optionalText(value: unknown, name: string, limit: number) {
  return typeof value === 'string' && !value.trim() ? '' : text(value, name, limit)
}

function imageUrl(value: unknown, name: string) {
  const url = optionalText(value, name, 2048)
  if (!url) return ''
  if (!/[\\\u0000-\u0020\u007f]/.test(url)) {
    if (/^\/(?!\/)/.test(url)) return url
    try {
      const parsed = new URL(url)
      if (parsed.protocol === 'https:' && !parsed.username && !parsed.password) return parsed.href
    } catch { /* Report the same field error for malformed and unsupported URLs. */ }
  }
  return fail('INPUT', `${name} must be an HTTPS image URL or a path on this shop.`, 400)
}

function color(value: unknown, name: string) {
  if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value)) fail('INPUT', `${name} must be a six-digit hex color.`, 400)
  return value.toLowerCase()
}

function validateTheme(value: unknown): StorefrontTheme {
  if (!value || typeof value !== 'object') fail('INPUT', 'Enter a storefront theme.', 400)
  const { starter, typography, logoUrl, accent, heroColor, heroTitle, heroText, heroImageUrl } = value as Record<string, unknown>
  if (starter !== 'classic' && starter !== 'studio') fail('INPUT', 'Choose a starter theme.', 400)
  if (typography !== 'modern' && typography !== 'editorial') fail('INPUT', 'Choose a typography style.', 400)
  return {
    starter, typography, logoUrl: imageUrl(logoUrl, 'Logo'), accent: color(accent, 'Accent color'),
    heroColor: color(heroColor, 'Hero background'), heroTitle: text(heroTitle, 'Hero heading', 100),
    heroText: optionalText(heroText, 'Hero description', 300), heroImageUrl: imageUrl(heroImageUrl, 'Hero image'),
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

export async function themeCommand(db: D1Database, actor: Actor, type: string, payload: Record<string, unknown>) {
  authorizeTheme(actor)
  const expectedLive = text(payload.publishedId, 'Published revision', 60)
  const publishedId = expectedLive === originalThemeId ? null : expectedLive
  const expectedDraft = payload.draftId === null ? null : text(payload.draftId, 'Draft revision', 60)
  const now = new Date().toISOString()
  const statements = [db.prepare('INSERT OR IGNORE INTO st_theme_state(id) VALUES(1)')]
  let id: string
  if (type === 'theme.save') {
    const theme = validateTheme(payload.theme)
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
