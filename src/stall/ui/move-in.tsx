import { currencyCode } from '../market'
import { humanLabel, shortId } from './presentation'
import { useEffect, useRef, useState } from 'react'
import type { Diagnostic, ImportJob, ImportPlan } from '../../modules/import-kit/src/types'
import { request, errorMessage } from './api'
import { RecordDetail, Notice, Section } from './primitives'
import { ImportJournal, SourceCoverage, type Journal } from './import-journal'
import { Dialog } from './dialog'
import { ReviewImport } from './review-import'
import { MovedRecords } from './moved-records'
import { OpenOrders } from './open-orders'
import type { RedirectPreview } from '../imports/redirects'

interface Preview { missingPhotos?: string[]; reviewedAt?: string; plan: ImportPlan; fingerprint: string; counts: ImportPlan['counts']; diagnostics: Diagnostic[]; existingJob?: ImportJob }

function decodeCSV(bytes: BufferSource) {
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
}

function RedirectImport() {
  const endpoint = '/api/stall/imports/redirects'
  const [csv, setCsv] = useState('')
  const [preview, setPreview] = useState<RedirectPreview | null>(null)
  const [excluded, setExcluded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<{ added: number; unchanged: number } | null>(null)
  const lock = useRef(false)

  async function act(action: () => Promise<void>) {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError('')
    try { await action() } catch (error) { setError(errorMessage(error)) }
    finally { lock.current = false; setBusy(false) }
  }
  function resetPreview() { setPreview(null); setExcluded(false); setResult(null) }
  function changeSource(value: string) { resetPreview(); setError(''); setCsv(value) }
  const rejectedRows = preview?.rows.filter(row => row.status === 'error').map(row => row.row) ?? []
  return <section className="st-panel st-stack" aria-labelledby="redirect-import-heading">
    <h2 id="redirect-import-heading">Import Shopify redirects</h2>
    <p>Use a Shopify CSV with columns <code>Redirect from</code> and <code>Redirect to</code>. Use the published Stall product path, such as <code>/shop/studio-mug</code>, as the destination. A Shopify destination like <code>/products/studio-mug</code> works if the published Stall handle matches.</p>
    <label>Shopify redirects CSV file<input type="file" accept=".csv,text/csv" disabled={busy} onChange={event => {
      const file = event.target.files?.[0]
      event.target.value = ''
      if (file) void act(async () => {
        if (file.size > 256 * 1024) throw new Error('Choose a UTF-8 CSV of at most 256 KiB.')
        const bytes = await file.arrayBuffer()
        let source: string
        try { source = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes) }
        catch { throw new Error('Choose a CSV encoded in UTF-8.') }
        changeSource(source)
      })
    }} /></label>
    <label>Redirects CSV source<textarea rows={5} value={csv} spellCheck={false} disabled={busy} onChange={event => changeSource(event.target.value)} /></label>
    <div className="st-actions"><button disabled={busy || !csv.trim()} onClick={() => void act(async () => {
      resetPreview()
      setPreview(await request<RedirectPreview>(endpoint + '/preview', { csv }))
    })}>Preview redirects</button></div>
    {error && <Notice error>{error}</Notice>}
    {preview && <>
      {!result && <p>{preview.counts.ready} ready · {preview.counts.unchanged} already applied · {preview.counts.errors} rejected</p>}
      <div className="st-table-wrap"><table style={{ overflowWrap: 'anywhere' }}>
        <caption className="st-sr-only">Shopify redirect preview</caption>
        <thead><tr><th scope="col">CSV row</th><th scope="col">Old path</th><th scope="col">Destination</th><th scope="col">Result</th></tr></thead>
        <tbody>{preview.rows.map(row => <tr key={row.row}>
          <th scope="row">{row.row}</th>
          <td>{row.from || '—'}{row.status !== 'error' && row.from !== row.source && <div>Stored as {row.source}</div>}</td>
          <td>{row.to || '—'}{row.status !== 'error' && row.to !== row.destination && <div>Published URL {row.destination}</div>}</td>
          <td>{row.status === 'error' ? row.message : row.status === 'unchanged' ? 'Already applied' : result ? 'Applied' : 'Ready'}</td>
        </tr>)}</tbody>
      </table></div>
      {rejectedRows.length > 0 && preview.counts.ready + preview.counts.unchanged > 0 && <label className="st-checkbox"><input type="checkbox" checked={excluded} disabled={busy || !!result} onChange={event => setExcluded(event.target.checked)} />Skip the rejected rows and apply the valid redirects.</label>}
      <div className="st-actions"><button disabled={busy || !!result || !(preview.counts.ready + preview.counts.unchanged) || (rejectedRows.length > 0 && !excluded)} onClick={() => void act(async () => {
        setResult(await request(endpoint + '/apply', { csv, fingerprint: preview.fingerprint, excludedRows: rejectedRows }))
      })}>Apply reviewed redirects</button></div>
    </>}
    {result && <Notice>Redirects applied. Added {result.added} · Already applied {result.unchanged}.</Notice>}
  </section>
}

export function MoveIn({ reload, canImportRedirects }: { reload: () => Promise<void>; canImportRedirects: boolean }) {
  const [csv, setCsv] = useState('')
  const [namespace, setNamespace] = useState('')
  const [preview, setPreview] = useState<Preview | null>(null)
  const [applied, setApplied] = useState<ImportJob | null>(null)
  const [jobs, setJobs] = useState<ImportJob[]>([])
  const [journal, setJournal] = useState<Journal | null>(null)
  const [excludeRejected, setExcludeRejected] = useState(false)
  const [undoId, setUndoId] = useState('')
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  async function list() { const result = await request<{ jobs: ImportJob[] }>('/api/stall/imports'); setJobs(result.jobs) }
  useEffect(() => { void list().catch(error => setError(errorMessage(error))) }, [])
  async function act(action: () => Promise<void>) {
    if (lock.current) return
    lock.current = true; setBusy(true); setError(''); setNotice('')
    try { await action() } catch (error) { setError(errorMessage(error)) }
    finally { lock.current = false; setBusy(false) }
  }
  const input = { csv, ...(namespace.trim() ? { namespace: namespace.trim() } : {}) }
  function changed() { setPreview(null); setApplied(null); setExcludeRejected(false); setNotice('') }
  async function downloadCatalog() {
    const response = await fetch('/api/stall/imports/catalog.csv', { credentials: 'same-origin', cache: 'no-store' })
    if (!response.ok) {
      const body = await response.json().catch(() => null) as { error?: { message?: string } } | null
      throw new Error(body?.error?.message ?? 'The catalog download could not finish. Try again.')
    }
    const url = URL.createObjectURL(await response.blob()), anchor = document.createElement('a')
    anchor.href = url; anchor.download = 'stall-catalog.csv'
    document.body.appendChild(anchor); anchor.click(); anchor.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  async function dryRun() {
    const next = await request<Preview>('/api/stall/imports/preview', input)
    const squarespace = next.plan.mappingVersion === "stall-squarespace-products-v1";
    setPreview(squarespace && next.existingJob ? null : next); setApplied(next.existingJob ?? null); setExcludeRejected(!!next.existingJob)
    if (next.existingJob) {
      setJournal(await request<Journal>(`/api/stall/imports/${encodeURIComponent(next.existingJob.id)}`))
      setNotice(squarespace
        ? 'This file already has an import job. Its progress and available actions are in History.'
        : `This file already has a reviewed import in this namespace. Job ${shortId(next.existingJob.id)} is ${humanLabel(next.existingJob.state)}.`)
      await list()
    }
  }
  async function apply() {
    if (!preview) return
    const next = () => request<ImportJob>('/api/stall/imports/apply', { ...input, fingerprint: preview.fingerprint, reviewedAt: preview.reviewedAt, ...(excludeRejected ? { excludedRows } : {}) })
    let job = await next()
    setApplied(job)
    // A whole shop is one reviewed file, so its remaining batches follow without another press.
    const whole = diagnostics.some(diagnostic => ['SHOPIFY_STOCK', 'WOOCOMMERCE_STOCK'].includes(diagnostic.code))
    for (let done = -1; whole && job.state === 'applying' && job.checkpoint > done;) { done = job.checkpoint; setNotice(`Applied ${job.checkpoint} of ${job.total}.`); job = await next(); setApplied(job) }
    setNotice(job.state === 'completed' ? 'Import completed. Review the journal for the applied product and collection values.' : `Import is ${humanLabel(job.state)}: ${job.checkpoint} / ${job.total}. Use Resume apply to continue the next batch.`)
    await list(); await reload()
  }
  /** Copies are found again by address, so an interrupted run continues where it stopped. */
  async function copyPhotos(urls: string[]) {
    const failed: string[] = []
    for (const [index, url] of urls.entries()) {
      setNotice(`Copying photo ${index + 1} of ${urls.length}.`)
      try { await request('/api/stall/media/copy', { url }) } catch (error) { failed.push(`${url}: ${errorMessage(error)}`) }
    }
    await dryRun()
    setNotice(`${urls.length - failed.length} photos copied. The review below is new.`)
    if (failed.length) setError(`${failed.length} photos were not copied. ${failed.slice(0, 5).join(' ')}`)
  }
  async function undo(id: string) {
    await request(`/api/stall/imports/${encodeURIComponent(id)}/undo`, {})
    const next = await request<Journal>(`/api/stall/imports/${encodeURIComponent(id)}`)
    setJournal(next); setUndoId('')
    setNotice(next.job.state === 'undone' ? 'Undo finished. Review the journal for preserved records.' : `Undo is ${humanLabel(next.job.state)}. Resume it from the journal if work remains.`)
    await list(); await reload()
  }
  async function resumeJournal() {
    if (!journal) return
    const original = journal.originals.find(original => original.kind === 'artifact' && original.original.status === 'retained')?.original
    if (!original || original.status !== 'retained') throw new Error('The original CSV is unavailable. This import cannot be resumed from its journal.')
    const bytes = Uint8Array.from(atob(original.base64), character => character.charCodeAt(0))
    const source = decodeCSV(bytes)
    const prefix = journal.job.mappingVersion === 'stall-shopify-products-v1' ? '' : `${journal.job.mappingVersion}:`
    const namespace = journal.job.namespace.slice(journal.job.namespace.startsWith(prefix) ? prefix.length : 0).replace(/:[a-f0-9]{64}$/, '')
    const job = await request<ImportJob>('/api/stall/imports/apply', { csv: source, namespace, fingerprint: journal.job.fingerprint, excludedRows: journal.rejectedRows.map(entry => entry.row) })
    setJournal(await request<Journal>(`/api/stall/imports/${encodeURIComponent(job.id)}`))
    setNotice(job.state === 'completed' ? 'Import completed.' : `Import is ${humanLabel(job.state)}: ${job.checkpoint} / ${job.total}. Resume again to continue.`)
    await list(); await reload()
  }
  const resume = applied && !['completed', 'undone', 'rolled_back', 'undoing'].includes(applied.state)
  const excludedRows = preview?.plan.entries.filter(entry => entry.rejection).map(entry => entry.source.location.row!) ?? []
  const coverage = preview?.diagnostics.filter(item => item.code === 'IMPORT_WOOCOMMERCE_FIELD') ?? []
  const diagnostics = preview?.diagnostics.filter(item => item.code !== 'IMPORT_WOOCOMMERCE_FIELD') ?? []
  const canApply = preview && preview.counts.mapped > 0 && (!excludedRows.length || excludeRejected) && !preview.diagnostics.some(diagnostic => diagnostic.severity === 'error' && diagnostic.code !== 'REJECTED') && !applied
  return <Section id="move-in" title="Move in">
    <p>Stage products from Shopify, WooCommerce, Squarespace Commerce or BigCommerce, or use a native catalog file for complete product and collection edits. Native catalog publication is approved by the exact reviewed apply after current Pier validation.</p><div className="st-actions"><button className="st-secondary" disabled={busy} onClick={() => void act(downloadCatalog)}>Export native catalog CSV</button><a href="/docs/move-in">Catalog file guide</a></div>
    {error && <Notice error>{error}</Notice>}{notice && <Notice>{notice}</Notice>}
    <div className="st-panel st-stack">
      <div className="st-heading-row"><h2><span className="st-step-number">1.</span> Add your CSV</h2></div>
      <p className="st-small">Upload the WooCommerce Products export as downloaded, or the Shopify products export as downloaded. Use {currencyCode} prices and SKUs that match Pier. A full Shopify export, or a WooCommerce export with variable products, brings variants, tags and photos, and your approval publishes the products that were live there and are stocked in Pier. Other files stage products for approval.</p>
      <p className="st-small">For Squarespace, upload the original Products CSV from <strong>Products → Export all</strong>. Physical products with one SKU are staged for approval. To bring options, photos, customers and unsent orders too, prepare your exports as the move-in guide describes under Move a whole Squarespace shop.</p>
      <p className="st-small">For BigCommerce, use the downloaded Products CSV from the Modern export or the Legacy Bulk Edit template. Stall stages single-SKU physical products using the base {currencyCode} price.</p>
      <label>Choose a CSV file<input type="file" accept=".csv,text/csv" disabled={busy} onChange={event => {
        const picker = event.currentTarget
        const file = picker.files?.[0]
        if (file) void act(async () => {
          changed()
          picker.value = ''
          if (file.size > 512 * 1024) throw new Error('Choose a CSV of at most 512 KiB. The CSV source below is unchanged.')
          const bytes = await file.arrayBuffer()
          try { setCsv(decodeCSV(bytes)) }
          catch { throw new Error('Choose a UTF-8 CSV file. The CSV source below is unchanged.') }
        })
      }} /></label>
      <label>CSV source<textarea value={csv} rows={9} spellCheck={false} disabled={busy} onChange={event => { changed(); setCsv(event.target.value) }} /></label>
      <label>Source namespace (optional)<input value={namespace} disabled={busy} onChange={event => { changed(); setNamespace(event.target.value) }} /><small>Leave blank to use the source format’s default. Keep the same namespace when resuming this source.</small></label>
      <div className="st-actions"><button disabled={busy || !csv.trim()} onClick={() => void act(dryRun)}>Run dry run</button></div>
      {resume && <Notice>Keep this exact CSV and reviewed fingerprint to resume job {shortId(applied.id)}. Changing the source requires a new dry run.</Notice>}
    </div>
    <div className="st-panel st-stack"><h2><span className="st-step-number">2.</span> Review & apply</h2>
      {!preview && <p>Run a dry run to review the product changes before applying them.</p>}
      {preview && <>
      <dl className="st-counts">{Object.entries(preview.counts).filter(([, value]) => typeof value === 'number').map(([key, value]) => <div key={key}><dt>{humanLabel(key)}</dt><dd>{String(value)}</dd></div>)}</dl>
      {diagnostics.length ? <ul className="st-diagnostics">{diagnostics.map((diagnostic, index) => <li key={index}><strong>{humanLabel(diagnostic.severity)}: {humanLabel(diagnostic.code)}</strong><p>{diagnostic.message}</p>{diagnostic.location?.row && <small>CSV row {diagnostic.location.row}</small>}</li>)}</ul> : <p>No diagnostics reported.</p>}
      {!!preview.missingPhotos?.length && !applied && <div className="st-actions"><button className="st-secondary" disabled={busy} onClick={() => void act(() => copyPhotos(preview.missingPhotos!))}>Copy {preview.missingPhotos.length} photos into this shop</button></div>}
      <SourceCoverage items={coverage} />
      {excludedRows.length > 0 && <label className="st-checkbox"><input type="checkbox" disabled={busy || !!applied} checked={excludeRejected} onChange={event => setExcludeRejected(event.target.checked)} />Exclude the {excludedRows.length} rejected CSV rows listed above; apply only the valid reviewed rows.</label>}
      <label>Reviewed fingerprint<input readOnly value={preview.fingerprint} className="st-mono" /></label>
      <RecordDetail value={preview.plan.entries.map(entry => ({ row: entry.source.location.row, sourceId: entry.source.sourceId, before: (entry.source.payload as { previous?: unknown }).previous, effects: entry.effects, unmapped: entry.unmapped, rejection: entry.rejection }))} label="Review planned product changes" />
      <p>Applying writes these product changes. Existing staged product details may be updated. Rejected rows make no product changes and remain in the journal and original source. Each request processes a bounded batch; resume until complete.</p>
      <div className="st-actions"><button disabled={busy || (!canApply && !resume)} onClick={() => void act(apply)}>{resume ? 'Resume apply' : applied?.state === 'completed' ? 'Import completed' : 'Apply reviewed import'}</button></div>
      </>}
    </div>
    <div className="st-heading-row"><h2>History</h2><button className="st-secondary" disabled={busy} onClick={() => void act(list)}>Refresh journal</button></div>
    <ImportJournal jobs={jobs} journal={journal} busy={busy} onOpen={id => void act(async () => setJournal(await request<Journal>(`/api/stall/imports/${encodeURIComponent(id)}`)))} onUndo={id => setUndoId(id)} onResume={() => void act(resumeJournal)} />
    {undoId && <Dialog title="Undo this import?" busy={busy} onClose={() => setUndoId('')}><p>Restore the before-images for job {shortId(undoId)}. Later changes and orders can prevent reversal. Review the journal afterwards.</p><div className="st-actions"><button autoFocus className="st-secondary" disabled={busy} onClick={() => setUndoId('')}>Cancel</button><button className="st-danger" disabled={busy} onClick={() => { const id = undoId; setUndoId(''); void act(() => undo(id)) }}>Undo import</button></div></Dialog>}
    {canImportRedirects && <RedirectImport />}
    <MovedRecords />
    <OpenOrders reload={reload} />
    <ReviewImport />
  </Section>
}
