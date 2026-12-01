import { useEffect, useRef, useState, type FormEvent } from 'react'
import { previewHref, starters, typography, type StorefrontTheme, type ThemeEditorState } from '../theme'
import { errorMessage, request } from './api'
import { Notice, Section } from './primitives'
import { When } from './presentation'

const endpoint = '/api/stall/theme/editor'
type Action = 'save' | 'publish' | 'rollback'

export function StorefrontThemeEditor() {
  const [state, setState] = useState<ThemeEditorState | null>(null)
  const [theme, setTheme] = useState<StorefrontTheme | null>(null)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const lock = useRef(false)

  function show(next: ThemeEditorState) {
    setState(next)
    setTheme((next.draft ?? next.published).theme)
  }

  async function load() {
    setBusy(true)
    setError('')
    setNotice('')
    try { show(await request<ThemeEditorState>(endpoint)) }
    catch (failure) { setError(errorMessage(failure)) }
    finally { setBusy(false) }
  }
  useEffect(() => { void load() }, [])

  async function run(action: Action, revisionId?: string) {
    if (!state || lock.current) return
    lock.current = true
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const { result } = await request<{ result: ThemeEditorState }>('/api/stall/commands', {
        type: `theme.${action}`,
        payload: {
          publishedId: state.published.id, draftId: state.draft?.id ?? null,
          ...(action === 'save' ? { theme } : { revisionId }),
        },
      })
      show(result)
      setNotice({ save: 'Private draft saved.', publish: 'Theme published.', rollback: 'Previous theme restored.' }[action])
    } catch (failure) { setError(errorMessage(failure)) }
    finally { lock.current = false; setBusy(false) }
  }

  const saved = state && (state.draft ?? state.published).theme
  const dirty = theme && saved && (Object.keys(theme) as (keyof StorefrontTheme)[]).some(key => theme[key] !== saved[key])
  function change<Key extends keyof StorefrontTheme>(key: Key, value: StorefrontTheme[Key]) {
    setTheme(current => current && { ...current, [key]: value })
  }
  function save(event: FormEvent) { event.preventDefault(); void run('save') }

  return <Section id="storefront-theme" title="Storefront theme">
    {notice && <Notice>{notice}</Notice>}
    {error && <><Notice error>{error}</Notice><button className="st-secondary" type="button" disabled={busy} onClick={() => void load()}>Reload saved theme</button></>}
    {!state && busy && <p role="status">Loading the storefront theme…</p>}
    {state && theme && <>
      <p>Live theme · <strong>{state.published.theme.heroTitle}</strong></p>
      <form className="st-stack" onSubmit={save}>
        <fieldset className="st-theme-fields st-stack" disabled={busy}>
          <legend className="st-sr-only">Theme appearance</legend>
          <div className="st-form-grid">
            <label>Starter theme<select value={theme.starter} onChange={event => setTheme(starters[event.target.value as StorefrontTheme['starter']].theme)}>
              {Object.entries(starters).map(([id, starter]) => <option key={id} value={id}>{starter.label}</option>)}
            </select></label>
            <label>Typography<select value={theme.typography} onChange={event => change('typography', event.target.value as StorefrontTheme['typography'])}>
              {Object.entries(typography).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select></label>
            <label>Logo image URL<input value={theme.logoUrl} onChange={event => change('logoUrl', event.target.value)} placeholder="Public HTTPS image URL" maxLength={2048} /></label>
            <label>Accent color<input type="color" value={theme.accent} onChange={event => change('accent', event.target.value)} /></label>
            <label>Hero background<input type="color" value={theme.heroColor} onChange={event => change('heroColor', event.target.value)} /></label>
          </div>
          <label>Hero heading<input value={theme.heroTitle} onChange={event => change('heroTitle', event.target.value)} required maxLength={100} /></label>
          <label>Hero description<textarea value={theme.heroText} onChange={event => change('heroText', event.target.value)} maxLength={300} rows={3} /></label>
          <label>Hero image URL<input value={theme.heroImageUrl} onChange={event => change('heroImageUrl', event.target.value)} placeholder="Optional public HTTPS image URL" maxLength={2048} /></label>
        </fieldset>
        <div className="st-actions">
          <button type="submit" disabled={busy || !dirty}>Save draft</button>
          {state.draft && <a className="st-button st-secondary" href={previewHref('/shop', state.draft.id)} target="_blank" rel="noreferrer">Preview saved draft</a>}
          <button className="st-secondary" type="button" disabled={busy || !state.draft || !!dirty} onClick={() => void run('publish')}>Publish draft</button>
        </div>
      </form>
      <details className="st-stack"><summary>Published revisions</summary>
        <ul className="st-theme-history st-stack">{state.history.map(item => <li key={item.id} className="st-row">
          <p><strong>{item.title}</strong>{item.publishedAt && <small><When at={item.publishedAt} /></small>}</p>
          {item.id === state.published.id ? <span>Live</span> : <div className="st-actions">
            <a href={previewHref('/shop', item.id)} target="_blank" rel="noreferrer" aria-label={`Preview ${item.title}`}>Preview</a>
            <button className="st-secondary" type="button" disabled={busy || !!dirty} aria-label={`Roll back to ${item.title}`} onClick={() => void run('rollback', item.id)}>Roll back</button>
          </div>}
        </li>)}</ul>
      </details>
    </>}
  </Section>
}
