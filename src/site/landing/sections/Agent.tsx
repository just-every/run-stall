import { Drawing, Heading, Mark, Section } from '../parts'
import { agentLog, SEP, substitutionOrder } from '../kiln'
import '../../styles/sections/agent.css'

/** A paid order short of stock: your own agent's proposal and the shopper-approved replacement. */
export function Agent() {
  return <Section id="order-agent" className="agent">
    <Heading id="order-agent" eyebrow="Tuesday 2:14 PM · Short stock" title={<>Paid order.<br /> A replacement they choose</>}>
      For a paid order with no stock reserved, you or an agent you connect can propose a same-price replacement from live stock. You approve the offer and tell the shopper, who accepts it on their private order page. Stall rechecks stock and drafts the shipment; you reserve and send the goods. Staff can also record carrier damage claims against dispatched parcels.
    </Heading>
    <Drawing className="agent-art" label={`The log for order ${substitutionOrder.code}, ${substitutionOrder.name}, with your agent. ${agentLog.map(row => row.text.replaceAll('\u00a0', ' ')).join('. ')}. Shipment draft; you reserve and send.`}>
      <div className="card log">
        <p className="log-head"><span className="card-title">Order {substitutionOrder.code}{SEP}{substitutionOrder.name}</span><span className="count-chip">Your agent</span></p>
        <ol className="log-rows">{agentLog.map(row => <li key={row.time} className={row.kind}>
          <span className="time">{row.time}</span>
          <span className="node">{row.kind === 'alert' ? <Mark kind="alert" /> : row.kind === 'reply' ? <span className="avatar">L</span> : row.kind === 'step' ? <i /> : <Mark kind="done" />}</span>
          <span className="what">{row.text}</span>
        </li>)}</ol>
        <p className="card-foot">Shipment draft{SEP}You reserve and send</p>
      </div>
    </Drawing>
  </Section>
}
