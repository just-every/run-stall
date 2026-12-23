import { Drawing, Heading, Section } from '../parts'
import { downloads, report, SEP, usd } from '../kiln'
import '../../styles/sections/month-end.css'

/** 10 · Oct 31, month end: the sales report and the order downloads, offset on the tangerine counter. */
export function MonthEnd() {
  return <Section id="month-end" className="month-end">
    <Heading id="month-end" eyebrow="Oct 31 · Month end" title="October, added up" className="centred">
      Sales, refunds and payment fees in one report, and every order ready to download for your bookkeeper.
    </Heading>
    <Drawing className="counter-art" label={`Sales report for ${report.month}, ${report.orders} paid orders: ${report.rows.map(row => `${row.label} ${usd(row.cents)}`).join(', ')}. Business exports to download: ${downloads.map(row => `${row.label}, ${row.file}`).join('; ')}.`}>
      <span className="counter" />
      <div className="card report">
        <p className="report-head"><span className="card-title">Sales report{SEP}{report.month}</span><span className="count-chip">{report.orders} paid orders</span></p>
        <ul className="ledger">{report.rows.map(row => <li key={row.label} className={row.label === 'Net collected' ? 'net' : undefined}><span>{row.label}</span><b>{usd(row.cents)}</b></li>)}</ul>
      </div>
      <div className="card books">
        <p className="card-title">Business exports</p>
        <ul className="ledger files">{downloads.map(row => <li key={row.file}><span>{row.label}</span><code>{row.file}</code><svg viewBox="0 0 24 24"><path d="M12 4v11M7 10.5l5 5 5-5M5 20h14" /></svg></li>)}</ul>
      </div>
    </Drawing>
  </Section>
}
