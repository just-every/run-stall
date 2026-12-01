import { Drawing, Heading, Mark, Section } from '../parts'
import { agentLog, SEP, substitutionOrder } from '../kiln'
import '../../styles/sections/agent.css'

/** The order agent's stock shortfall and shopper-approved replacement. */
export function Agent() {
  return <Section id="order-agent" className="agent">
    <Heading id="order-agent" eyebrow="Tuesday 2:14 PM · The order agent" title={<>Paid order.<br /> A replacement they choose.</>}>
      For a paid order with no stock reserved, the order agent checks live stock and proposes a same-price replacement. You approve the offer, and the shopper accepts it on their private order page. Stall rechecks stock before preparing a shipment draft. Staff can also record carrier damage claims against dispatched parcels.
    </Heading>
    <Drawing className="agent-art" label={`The order agent's log for order #${substitutionOrder.order}, ${substitutionOrder.name}. ${agentLog.map(row => row.text.replaceAll('\u00a0', ' ')).join('. ')}.`}>
      <div className="card log">
        <p className="log-head"><span className="card-title">Order #{substitutionOrder.order}{SEP}{substitutionOrder.name}</span><span className="count-chip">Agent</span></p>
        <ol className="log-rows">{agentLog.map(row => <li key={row.time} className={row.kind}>
          <span className="time">{row.time}</span>
          <span className="node">{row.kind === 'alert' ? <Mark kind="alert" /> : row.kind === 'reply' ? <span className="avatar">L</span> : row.kind === 'step' ? <i /> : <Mark kind="done" />}</span>
          <span className="what">{row.text}</span>
        </li>)}</ol>
        <p className="card-foot">Shipment draft{SEP}Awaiting staff fulfillment</p>
      </div>
    </Drawing>
  </Section>
}
