import type { FirstRunContent } from '@runeditrun/rer/modules/first-run'
import type { Bindings } from '../auth.server'
import branding from '../branding.json'
import { systemAudit } from './access'
import { handleOf } from './listing-checks'
import { Problem, type ProductValue } from './model'
import { canonicalTimeZone } from './preferences'
import { defaultTheme } from './theme'
import { validateTheme } from './theme-values.mjs'

function offerDrafts(content: FirstRunContent) {
  if (content.currency !== 'USD' || !Array.isArray(content.offers)) return []
  const drafts: Omit<ProductValue, 'draft'>[] = []
  const handles = new Set<string>()
  // A generated SKU must not displace a supplied stock identifier.
  const offers = [...content.offers].sort((a, b) => Number(b?.sku !== undefined) - Number(a?.sku !== undefined))
  for (const offer of offers) {
    if (!offer || typeof offer.name !== 'string' || !offer.name.trim() || offer.name.length > 160 || offer.minutes !== undefined) continue
    if (offer.currency !== undefined && (typeof offer.currency !== 'string' || offer.currency.trim().toUpperCase() !== 'USD')) continue
    const price = offer.price
    if (typeof price !== 'number' || !/^\d+(\.\d{1,2})?$/.test(String(price)) || price <= 0 || price > 1000000) continue
    const name = offer.name.trim()
    const sku = offer.sku === undefined ? handleOf({ sku: name.slice(0, 100) }).toUpperCase()
      : typeof offer.sku === 'string' ? offer.sku.trim() : ''
    if (!sku || sku.length > 100 || /[\u0000-\u001f\u007f]/.test(sku)) continue
    const handle = handleOf({ sku })
    if (handles.has(handle)) continue
    handles.add(handle)
    const description = typeof offer.description === 'string' ? offer.description.slice(0, 4000) : ''
    drafts.push({ sku, name, description, unitCents: Math.round(price * 100), active: true })
  }
  return drafts
}

export async function applyFirstRun({ DB: db }: Bindings, content: FirstRunContent) {
  const now = new Date().toISOString()
  const statements: D1PreparedStatement[] = []
  // Restore and erasure both record a durable epoch. Do not seed any part of
  // that shop, even after erasure removes the completed transfer jobs.
  const noPortabilityHistory = 'NOT EXISTS (SELECT 1 FROM rer_portability_epochs)'
  const company = branding as typeof branding & { storefront?: { heading?: string; description?: string } }
  const theme = validateTheme({
    ...defaultTheme,
    heroTitle: company.storefront?.heading ?? branding.name.slice(0, 100),
    heroText: company.storefront?.description ?? (typeof content.about === 'string' ? content.about.slice(0, 300) : ''),
  })
  const themeId = crypto.randomUUID()
  statements.push(
    db.prepare(`INSERT INTO st_theme_revisions(id,value_json,published_at)
      SELECT ?,?,? WHERE NOT EXISTS (SELECT 1 FROM st_theme_state)
      AND NOT EXISTS (SELECT 1 FROM st_theme_revisions) AND ${noPortabilityHistory}`).bind(themeId, JSON.stringify(theme), now),
    systemAudit(db, themeId, 'theme.published', 'installer', true),
    db.prepare('INSERT INTO st_theme_state(id,published_id) SELECT 1,id FROM st_theme_revisions WHERE id=?').bind(themeId),
  )
  if (typeof content.timeZone === 'string') {
    try {
      statements.push(
        db.prepare(`INSERT INTO st_preferences(id,time_zone) SELECT 1,? WHERE ${noPortabilityHistory} ON CONFLICT(id) DO NOTHING`).bind(canonicalTimeZone(content.timeZone)),
        systemAudit(db, 'shop', 'shop.configured', 'installer', true),
      )
    } catch (error) {
      // RER can accept fixed offsets. The shop scheduler needs a named zone.
      if (!(error instanceof Problem) || !['INPUT', 'TIME_ZONE'].includes(error.code)) throw error
      statements.push(db.prepare(`INSERT INTO st_audit(id,subject,actor,action,at)
        SELECT ?,'shop','installer','shop.time-zone-skipped',? WHERE ${noPortabilityHistory}
        AND NOT EXISTS (SELECT 1 FROM st_preferences)
        AND NOT EXISTS (SELECT 1 FROM st_audit WHERE actor='installer' AND action='shop.time-zone-skipped')`).bind(crypto.randomUUID(), now))
    }
  }
  const drafts = offerDrafts(content)
  const offerCount = Array.isArray(content.offers) ? content.offers.length : 0
  const untouchedCatalog = `NOT EXISTS (SELECT 1 FROM st_products) AND ${noPortabilityHistory}
    AND NOT EXISTS (SELECT 1 FROM st_audit WHERE actor='installer' AND action='product.prepared')`
  if (offerCount > drafts.length) {
    const summary = `${drafts.length} of ${offerCount} offers staged. Drafts need distinct SKUs and positive USD prices in whole cents for goods.`
    statements.push(db.prepare(`INSERT INTO st_audit(id,subject,actor,action,at)
      SELECT ?,?,'installer','offers.skipped',? WHERE ${untouchedCatalog}
      AND NOT EXISTS (SELECT 1 FROM st_audit WHERE actor='installer' AND action='offers.skipped' AND subject=?)`).bind(crypto.randomUUID(), summary, now, summary))
  }
  if (drafts.length) {
    const rows = drafts.map(draft => ({
      id: draft.sku, revision: crypto.randomUUID(), auditId: crypto.randomUUID(),
      value: { ...draft, active: false, draft },
    }))
    const data = JSON.stringify(rows)
    // Only start an untouched catalog. Read and write within the same D1 batch
    // so a concurrent install or staff write cannot acquire these identities.
    statements.push(
      db.prepare(`INSERT INTO st_products(id,value_json,revision)
        SELECT value ->> '$.id',value -> '$.value',value ->> '$.revision' FROM json_each(?)
        WHERE ${untouchedCatalog}`).bind(data),
      db.prepare(`INSERT INTO st_audit(id,subject,actor,action,at)
        SELECT value ->> '$.auditId',p.id,'installer','product.prepared',?
        FROM json_each(?) JOIN st_products p ON p.revision=value ->> '$.revision'`).bind(now, data),
    )
  }
  await db.batch(statements)
}
