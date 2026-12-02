import type { D1UndoReport } from '../../modules/import-kit/src/d1/undo-types'
import type { Diagnostic, ImportJob, RetainedOriginal } from '../../modules/import-kit/src/types'
import { shortId } from './presentation'
import { Badge, Empty, RecordDetail } from './primitives'

export interface Journal { rows?: unknown[]; job: ImportJob; originals: RetainedOriginal[]; undoReport: D1UndoReport; rejectedRows: { row: number; sourceId: string; reason: string }[]; sourceCoverage?: Diagnostic[]; sourceWarnings?: Diagnostic[] }

export function SourceCoverage({ items }: { items: Diagnostic[] }) {
  if (!items.length) return null
  return <details><summary>WooCommerce field coverage</summary><ul>{items.map(item => <li key={item.message}>{item.message}</li>)}</ul></details>
}

function downloadOriginal(name: string, base64: string) {
  const bytes = Uint8Array.from(atob(base64), character => character.charCodeAt(0))
  const url = URL.createObjectURL(new Blob([bytes], { type: 'text/csv' }))
  const link = document.createElement('a')
  link.href = url; link.download = name
  document.body.appendChild(link); link.click(); link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function ImportJournal({ jobs, journal, busy, onOpen, onUndo, onResume }: {
  jobs: ImportJob[]; journal: Journal | null; busy: boolean; onOpen: (id: string) => void; onUndo: (id: string) => void; onResume: () => void
}) {
  return <div className="st-stack">
    <h2>Import journal</h2>
    {jobs.length === 0 ? <Empty><h3>No imports recorded</h3>Applied imports will appear here with their progress and undo history.</Empty> :
      <div className="st-table-wrap"><table className="st-journal-table"><caption className="st-sr-only">Product import jobs</caption><thead><tr><th scope="col">Job</th><th scope="col">Status</th><th scope="col">Progress</th><th scope="col"><span className="st-sr-only">Journal</span></th></tr></thead><tbody>{jobs.map(job => <tr key={job.id}>
        <th scope="row">{`Import ${shortId(job.id)}`}<small>{job.namespace}</small></th>
        <td data-label="Status"><Badge value={job.state} /></td>
        <td data-label="Progress"><span className="st-progress"><span className="st-progress-bar" aria-hidden="true"><span style={{ width: `${job.total ? Math.min(100, Math.round(job.checkpoint / job.total * 100)) : 0}%` }} /></span>{job.checkpoint} / {job.total}</span></td>
        <td className="st-journal-open"><button className="st-secondary" onClick={() => onOpen(job.id)} disabled={busy}>View</button></td>
      </tr>)}</tbody></table></div>}
    {journal && <div className="st-panel st-stack">
      <div className="st-heading-row"><h3>Import {shortId(journal.job.id)}</h3><Badge value={journal.job.state} /></div>
      <p>{journal.job.checkpoint} / {journal.job.total} records processed · {journal.job.namespace}</p>
      {journal.job.error && <p role="alert">{journal.job.error}</p>}
      {!!journal.sourceWarnings?.length && <section aria-label="Source coverage"><h3>Source coverage</h3><ul>{journal.sourceWarnings.map(warning => <li key={warning.code}>{warning.message}</li>)}</ul></section>}
      {journal.rejectedRows.length > 0 && <section aria-label="Rejected CSV rows"><h3>Rejected CSV rows</h3><p>These reviewed rows were excluded; their original bytes remain in source custody.</p><ul>{journal.rejectedRows.map(entry => <li key={entry.row}>CSV row {entry.row}: {entry.reason}</li>)}</ul></section>}
      <RecordDetail value={journal.job} label="Job journal" />
      {journal.rows && <RecordDetail value={journal.rows} label="Catalog row outcomes" />}
      <RecordDetail value={journal.originals.map(original => ({ name: original.name, size: original.size, status: original.original.status, sha256: original.sha256 }))} label="Source custody" />
      {journal.sourceCoverage && <SourceCoverage items={journal.sourceCoverage} />}
      {journal.originals.map(({ name, original }) => name === 'woocommerce-products.csv' && original.status === 'retained' &&
        <div className="st-actions" key={name}><button className="st-secondary" onClick={() => downloadOriginal(name, original.base64)}>Download original WooCommerce CSV</button></div>)}
      {journal.undoReport.dispositions.length > 0 && <section aria-label="Product undo outcomes" className="st-stack">
        <h3>Product undo outcomes</h3>
        <p className="st-small">{journal.undoReport.cursor} product changes assessed. {journal.undoReport.nextOffset !== null && 'The detailed report below is paged; resume undo while work remains.'}</p>
        <ul>{journal.undoReport.dispositions.map(row => <li key={row.effectId}>
          <strong>{row.targetId} · {row.disposition === 'retained' ? 'Kept' : 'Reversed'}</strong>
          <p>{row.reason === 'edited' ? 'A later native edit or publication changed this product.' : row.reason === 'dependency' ? 'An existing record still needs this product.' : 'The untouched import change was reversed.'}</p>
          {row.protectedBy.map((edge, index) => <p className="st-small" key={index}>Protected by {{ st_orders: 'order', st_products: 'product', st_collections: 'collection', st_shipping_assignments: 'shipping assignment' }[edge.cause.table as string] ?? edge.cause.table} {edge.cause.recordId}{edge.cause.field ? ` · ${edge.cause.field}` : ''}</p>)}
        </li>)}</ul>
      </section>}
      <RecordDetail value={journal.undoReport} label="Undo report" />
      {['queued', 'applying', 'failed'].includes(journal.job.state) && <>
        <p>Resume the next batch from this job’s retained CSV and reviewed fingerprint.</p>
        <div className="st-actions"><button disabled={busy || !journal.originals.some(original => original.original.status === 'retained')} onClick={onResume}>{journal.job.mappingVersion==='stall-shopify-admin-products-v1' ? 'Confirm Shopify prices are USD and resume apply' : 'Resume apply from retained source'}</button></div>
      </>}
      {!['undone', 'rolled_back'].includes(journal.job.state) && <>
        <p>Undo restores products only where later changes and commerce history permit it. Review the undo report for anything preserved.</p>
        <button className="st-danger" disabled={busy} onClick={() => onUndo(journal.job.id)}>{journal.job.state === 'undoing' ? 'Resume undo' : 'Review undo'}</button>
      </>}
    </div>}
  </div>
}
