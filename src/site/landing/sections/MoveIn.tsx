import { Fragment } from 'react'
import { Drawing, Heading, Lights, Mark, Section } from '../parts'
import { importCheck, importFiles, imported, npxLine, startLine } from '../kiln'
import '../../styles/sections/move-in.css'

/** A command's unbreakable runs: words break only at spaces and after `github.com/`, and the last word stays with
 * the run before it, so no line ends with one word alone. Plain spaces, so the command copies as typed. */
function commandParts(line: string) {
  const parts = line.split(' ').flatMap((word, i) => word.split(/(?<=github\.com\/)/).map((text, j) => ({ text, before: j ? 'wbr' : i ? ' ' : '' })))
  const last = parts.length > 1 && parts[parts.length - 1].before === ' ' ? parts.pop() : undefined
  if (last) parts[parts.length - 1].text += ` ${last.text}`
  return parts.map((part, k) => <Fragment key={k}>{part.before === 'wbr' ? <wbr /> : part.before}<span className="nowrap">{part.text}</span></Fragment>)
}

/** 02 · Sunday, move in: the Shopify export files and the one line that starts Stall, with the npx alternative. */
export function MoveIn() {
  return <Section id="move-in" className="move-in">
    <div className="move-copy">
      <Heading id="move-in" eyebrow="Sunday · Move in" title={<>Bring the <span className="nowrap">whole shop</span></>}>
        Products, customers, orders and redirects come over from your Shopify export files. A script prepares your customers and orders; you check and approve each step.
      </Heading>
      <figure className="terminal" aria-label="Start Stall on your own computer">
        <Lights />
        <pre><code><span className="line"><span className="prompt" aria-hidden="true">$ </span>{commandParts(startLine)}</span><span className="line comment"><span className="prompt" aria-hidden="true"># </span>{commandParts(`Already have Node 22 or later? ${npxLine}`)}</span></code></pre>
      </figure>
    </div>
    <Drawing className="move-art" label={`The import from your Shopify export files, ${importFiles.join(', ')}: ${imported.map(row => `${row.count.toLocaleString('en-US')} ${row.label.toLowerCase()}`).join(', ')}. ${importCheck.noSku} products had no SKU; SKUs were added and the file previewed again. Applied after your review.`}>
      <div className="card import">
        <p className="card-title">Import from Shopify</p>
        <ul className="import-source">{importFiles.map(file => <li key={file}>{file}</li>)}</ul>
        <ul className="import-rows">{imported.map(row => <li key={row.label}><span>{row.label}</span><b>{row.count.toLocaleString('en-US')}</b><Mark kind="done" /></li>)}</ul>
        <p className="import-note warn"><svg className="warn-icon" viewBox="0 0 24 24"><path d="M12 3.2 22 20.5H2z" /><path d="M12 9.5v5M12 17.4v.1" /></svg>{importCheck.noSku} products had no SKU</p>
        <p className="import-note fixed"><Mark kind="ok" />SKUs added{'\u00a0·\u00a0'}previewed again</p>
        <span className="import-bar" />
        <p className="card-foot">Applied after your review</p>
      </div>
    </Drawing>
  </Section>
}
