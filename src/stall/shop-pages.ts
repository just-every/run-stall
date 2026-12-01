import type { Bindings } from '../auth.server'
import { audit, changed, commit, live } from './access'
import { handleOf } from './listing-checks'
import { listingState } from './listing'
import { fail, requirePerson, text, type Actor } from './model'
import { authorize } from './permissions'
import { isPolicySlug, policyBodyLimit, policySlugs, policyTitleLimit, policyTitles, type PolicyPage, type PolicyPublication, type PolicySlug } from './policy-content'
import { products } from './store'

type Draft = { title: string; body: string; revision: string }
const releaseColumns = 'title, body, publish_at AS publishAt'
const databaseTime = "CAST(round(unixepoch('subsec') * 1000) AS INTEGER)"

export function publishedPolicy(db: D1Database, slug: PolicySlug, now = Date.now()) {
 return db.prepare(`SELECT ${releaseColumns} FROM st_policy_publications WHERE slug=? AND publish_at<=? ORDER BY publish_at DESC, id DESC LIMIT 1`)
  .bind(slug, now).first<PolicyPublication>()
}

const policyDraft = (db: D1Database, slug: PolicySlug) =>
 db.prepare('SELECT title, body, revision FROM st_policy_pages WHERE slug=?').bind(slug).first<Draft>()

async function deskPolicy(db: D1Database, slug: PolicySlug, now = Date.now()): Promise<PolicyPage> {
 const [draft, published, scheduled] = await Promise.all([
  policyDraft(db, slug),
  publishedPolicy(db, slug, now),
  db.prepare(`SELECT ${releaseColumns} FROM st_policy_publications WHERE slug=? AND publish_at>? ORDER BY publish_at, id LIMIT 1`)
   .bind(slug, now).first<PolicyPublication>(),
 ])
 return { slug, draft: { title: draft?.title ?? policyTitles[slug], body: draft?.body ?? '' }, revision: draft?.revision ?? null, published, scheduled, checkedAt: now }
}

export async function policyDesk(env: Bindings, actor: Actor) {
 requirePerson(actor)
 authorize(actor, 'marketing')
 await live(env, actor)
 const now = Date.now()
 return Promise.all(policySlugs.map(slug => deskPolicy(env.DB, slug, now)))
}

export async function policyCommand(db: D1Database, actor: Actor, type: string, input: Record<string, unknown>) {
 requirePerson(actor)
 authorize(actor, 'marketing')
 const { slug } = input
 if (!isPolicySlug(slug)) fail('INPUT', 'Choose the shipping or returns policy.', 400)
 const draft = await policyDraft(db, slug)
 if (input.revision !== (draft?.revision ?? null)) fail('CHANGED', 'Reload the policy before saving another change.')
 const revision = crypto.randomUUID(), now = Date.now()
 let statements: D1PreparedStatement[], action: string

 if (type === 'policy.save') {
  const title = text(input.title, 'Policy title', policyTitleLimit)
  if (typeof input.body !== 'string' || input.body.length > policyBodyLimit)
   fail('INPUT', `Use at most ${policyBodyLimit} characters for the policy text.`, 400)
  const body = input.body.trim()
  const write = draft
   ? db.prepare('UPDATE st_policy_pages SET title=?, body=?, revision=? WHERE slug=? AND revision=?').bind(title, body, revision, slug, draft.revision)
   : db.prepare('INSERT INTO st_policy_pages (slug, title, body, revision) VALUES (?, ?, ?, ?)').bind(slug, title, body, revision)
  statements = [write, changed(db)]
  action = 'policy.draft.saved'
 } else {
  if (!draft) fail('INPUT', 'Save a draft before publishing.', 400)
  const write = db.prepare('UPDATE st_policy_pages SET revision=? WHERE slug=? AND revision=?').bind(revision, slug, draft.revision)
  // Decide what is still scheduled when the write runs, after any queue delay.
  const clearSchedule = db.prepare(`DELETE FROM st_policy_publications WHERE slug=? AND publish_at>${databaseTime}`).bind(slug)
  statements = [write, changed(db), clearSchedule]
  if (type === 'policy.cancel') {
   statements.push(changed(db))
   action = 'policy.schedule.cancelled'
  } else {
   if (!draft.body) fail('INPUT', 'Add policy text to the draft before publishing.', 400)
   const publishAt = input.publishAt
   if (publishAt !== null && (typeof publishAt !== 'number' || !Number.isSafeInteger(publishAt) || publishAt <= now || publishAt > 8.64e15))
    fail('INPUT', 'Choose a publication time in the future.', 400)
   const insert = 'INSERT INTO st_policy_publications (slug, title, body, publish_at)'
   const publication = publishAt === null
    ? db.prepare(`${insert} VALUES (?, ?, ?, ${databaseTime})`).bind(slug, draft.title, draft.body)
    : db.prepare(`${insert} SELECT ?, ?, ?, ? WHERE ?>${databaseTime}`).bind(slug, draft.title, draft.body, publishAt, publishAt)
   statements.push(publication, changed(db))
   action = publishAt === null ? 'policy.published' : 'policy.scheduled'
  }
 }
 await commit(db, actor, [...statements, audit(db, actor, slug, action)])
 return deskPolicy(db, slug)
}

export async function policyBusinessRecords(db: D1Database) {
 const [drafts, publications] = await Promise.all([
  db.prepare('SELECT slug, title, body, revision FROM st_policy_pages ORDER BY slug').all(),
  db.prepare(`SELECT id, slug, ${releaseColumns} FROM st_policy_publications ORDER BY publish_at, id`).all(),
 ])
 return { drafts: drafts.results, publications: publications.results }
}

/** An unknown or unpublished product handle is a real 404 document, not a 200 page that says so. */
export async function unknownProductPage(request: Request, env: Bindings): Promise<boolean> {
 const match = request.method === 'GET' && /^\/shop\/([^/]+)\/?$/.exec(new URL(request.url).pathname)
 if (!match) return false
 let handle: string
 try { handle = decodeURIComponent(match[1]) } catch { return true }
 return !(await products(env.DB).catch(() => [])).some(product => listingState(product.value) === 'published' && handleOf(product.value) === handle)
}
