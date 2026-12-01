import { useEffect, useRef, useState } from 'react'
import { policyBodyLimit, policyPath, policyTitleLimit, policyTitles, type PolicyPage, type PolicySlug } from '../policy-content'
import { errorMessage, request } from './api'
import { PolicyArticle } from './policy-article'
import { When } from './presentation'
import { Notice } from './primitives'

type PolicyAction = 'policy.save' | 'policy.publish' | 'policy.cancel'
const loadPolicies = () => request<{ pages: PolicyPage[] }>('/api/stall/policy-pages')

export function PolicyPages() {
 const [pages, setPages] = useState<PolicyPage[]>(), [slug, setSlug] = useState<PolicySlug>('shipping')
 const [busy, setBusy] = useState(false), [problem, setProblem] = useState(''), [notice, setNotice] = useState('')
 const locked = useRef(false)
 useEffect(() => {
  void loadPolicies().then(({ pages }) => setPages(pages), error => setProblem(errorMessage(error)))
 }, [])
 useEffect(() => {
  if (!pages || busy) return
  const untilPublication = Math.min(...pages.flatMap(page =>
   page.scheduled ? [page.scheduled.publishAt - page.checkedAt] : [],
  ))
  if (!Number.isFinite(untilPublication)) return
  let active = true
  const timer = window.setTimeout(async () => {
   try {
    const { pages: refreshed } = await loadPolicies()
    if (!active || locked.current) return
    // Keep each draft's original revision so an open editor cannot overwrite a concurrent save.
    setPages(current => current?.map(page => {
     const latest = refreshed.find(item => item.slug === page.slug)
     if (!latest) return page
     const { published, scheduled, checkedAt } = latest
     return { ...page, published, scheduled, checkedAt }
    }))
   } catch (error) {
    if (active && !locked.current) setProblem(errorMessage(error))
   }
  }, Math.min(Math.max(1000, untilPublication), 2_147_483_647))
  return () => {
   active = false
   window.clearTimeout(timer)
  }
 }, [pages, busy])

 const page = pages?.find(page => page.slug === slug)
 async function run(page: PolicyPage, type: PolicyAction, values: object = {}) {
  if (locked.current) return false
  locked.current = true
  setBusy(true); setProblem(''); setNotice('')
  try {
   const { result } = await request<{ result: PolicyPage }>('/api/stall/commands', {
    type, payload: { slug: page.slug, revision: page.revision, ...values },
   })
   setPages(current => current?.map(item => item.slug === result.slug ? result : item))
   setNotice(type === 'policy.save' ? 'Draft saved.' : type === 'policy.cancel' ? 'Schedule cancelled.' : result.scheduled ? 'Publication scheduled.' : 'Policy published.')
   return true
  } catch (error) {
   setProblem(errorMessage(error))
   return false
  } finally {
   locked.current = false
   setBusy(false)
  }
 }

 return <section className="st-panel st-stack" aria-labelledby="policy-pages-title">
  <h2 id="policy-pages-title">Storefront policies</h2>
  {problem && <Notice error>{problem}</Notice>}
  {notice && <Notice>{notice}</Notice>}
  {!pages && !problem && <p role="status">Loading policies…</p>}
  {pages && <div className="st-tabs" aria-label="Policies" role="group">{pages.map(item =>
   <button key={item.slug} type="button" aria-current={slug === item.slug ? 'true' : undefined} disabled={busy} onClick={() => {
    setSlug(item.slug); setProblem(''); setNotice('')
   }}>{policyTitles[item.slug]}</button>
  )}</div>}
  {page && <PolicyEditor key={page.slug} page={page} busy={busy} run={(type, values) => run(page, type, values)} />}
 </section>
}

function PolicyEditor({ page, busy, run }: { page: PolicyPage; busy: boolean; run: (type: PolicyAction, values?: object) => Promise<boolean> }) {
 const [title, setTitle] = useState(page.draft.title), [body, setBody] = useState(page.draft.body)
 const [preview, setPreview] = useState(false), [publishAt, setPublishAt] = useState('')
 const dirty = title.trim() !== page.draft.title || body.trim() !== page.draft.body
 const canPublish = !!page.revision && !!page.draft.body && !dirty

 return <>
  <div className="st-stack">
   {page.slug === 'returns' && <p>Set return eligibility, fees and exchange rules under Settings → Return policy.</p>}
   {page.published
    ? <p>Live since <When at={new Date(page.published.publishAt).toISOString()} /> · <a href={policyPath(page.slug)}>View live policy</a></p>
    : <p>Unpublished · <span className="st-mono">{policyPath(page.slug)}</span></p>}
   {page.scheduled && <>
    <p>Scheduled for <When at={new Date(page.scheduled.publishAt).toISOString()} /></p>
    <details className="st-panel">
     <summary>Preview scheduled policy</summary>
     <PolicyArticle content={page.scheduled} preview />
    </details>
   </>}
  </div>
  <form className="st-stack" aria-label="Policy draft" onSubmit={event => {
   event.preventDefault()
   void run('policy.save', { title, body })
  }}>
   <label>Policy title<input required maxLength={policyTitleLimit} value={title} onChange={event => setTitle(event.target.value)} disabled={busy} /></label>
   <label>Policy text<textarea rows={8} maxLength={policyBodyLimit} value={body} onChange={event => setBody(event.target.value)} disabled={busy} /></label>
   <div className="st-actions">
    <button disabled={busy || !dirty}>Save draft</button>
    <button type="button" className="st-secondary" aria-expanded={preview} aria-controls="policy-preview" onClick={() => setPreview(!preview)}>{preview ? 'Hide draft preview' : 'Preview draft'}</button>
   </div>
  </form>
  {preview && <section id="policy-preview" className="st-panel st-stack" aria-labelledby="policy-preview-title">
   <h3 id="policy-preview-title">Private draft preview</h3>
   <PolicyArticle content={{ title: title.trim(), body: body.trim() }} preview />
  </section>}
  <form className="st-stack" aria-label="Publish policy" onSubmit={async event => {
   event.preventDefault()
   if (!busy && canPublish && await run('policy.publish', { publishAt: publishAt ? Date.parse(publishAt + 'Z') : null })) setPublishAt('')
  }}>
   <label>Publish at · UTC<input type="datetime-local" step={1} value={publishAt} disabled={busy} onChange={event => setPublishAt(event.target.value)} />
    <small>Leave blank to publish now. Published policies appear in the storefront footer.</small>
   </label>
   {!canPublish && <p className="st-small">Save a draft with policy text to publish it.</p>}
   <div className="st-actions">
    <button disabled={busy || !canPublish}>{publishAt ? 'Schedule publication' : 'Publish now'}</button>
    {page.scheduled && <button type="button" className="st-secondary" disabled={busy} onClick={() => void run('policy.cancel')}>Cancel schedule</button>}
   </div>
  </form>
 </>
}
