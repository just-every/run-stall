import { Drawing, Heading, Mug, Section, Tick } from '../parts'
import { dollars, juneReturn, mugs, SEP, shop, usd } from '../kiln'
import '../../styles/sections/returns.css'

/** 09 · Oct 27, returns: June asks for a return from her account on the cork panel (the booth wall); the shop's
 * decision, receipt, inspection and refund run as one record, drawn as a parcel tracker. */
export function Returns() {
  const r = juneReturn
  return <Section id="returns" className="returns">
    <Heading id="returns" eyebrow="Oct 27 · Returns" title={<>Returns without <span className="nowrap">the back&#8209;and&#8209;forth</span></>}>
      Publish your policy and customers can ask for a return from their account. Your decision, the inspection and the refund stay in one record.
    </Heading>
    <Drawing className="returns-art" label={`June K.'s account on ${shop.domain}: order ${r.accountCode}, delivered ${r.delivered}, ${mugs.fog.name} ${dollars(mugs.fog.price)}; reason ${r.reason}; note: ${r.note} Send request for review. Return for order ${r.code}: ${r.steps.map(step => `${step.title} ${step.detail}`).join(', ')}; marked for restock, 1 Fog; refund ${usd(r.refund)} through Stripe ${r.stripe}; Refunded.`}>
      <div className="cork">
        <div className="card account">
          <p className="account-url">{shop.domain}/order</p>
          <p className="card-title">Order {r.accountCode}{SEP}<span className="nowrap">Delivered {r.delivered}</span></p>
          <p className="account-item"><Mug glaze="fog" className="account-mug" /><span>{mugs.fog.name}{SEP}{dollars(mugs.fog.price)}</span></p>
          <p className="field-label">Reason</p>
          <p className="choice"><i />{r.reason}</p>
          <p className="field-label">Note for the shop</p>
          <p className="account-note">{r.note}</p>
          <span className="start">Send request for review</span>
        </div>
      </div>
      <svg className="hand-off" viewBox="0 0 92 24"><path d="M2 12h80" /><path d="m76 5 8 7-8 7" /></svg>
      <div className="card rma">
        <p className="rma-head"><span className="card-title">Return{SEP}Order {r.code}</span><span className="refunded">Refunded</span></p>
        <ol className="tracker">{r.steps.map(step => <li key={step.title}><span className="stop"><Tick /></span><b>{step.title}</b><span>{step.detail}</span></li>)}</ol>
        <dl className="rma-rows">
          <div><dt>Reason</dt><dd>{r.reason}</dd></div>
          <div><dt>Restock</dt><dd>Marked for restock{SEP}<span className="nowrap">1 Fog</span></dd></div>
          <div><dt>Refund</dt><dd>{usd(r.refund)}{SEP}Stripe {r.stripe}</dd></div>
        </dl>
      </div>
    </Drawing>
  </Section>
}
