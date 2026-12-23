import { Drawing, Heading, Mug, Section } from '../parts'
import { basket, mugs, SEP } from '../kiln'
import '../../styles/sections/sold-out.css'

/** 05 · Friday 10:43 PM, sold out: the one reminder Dana asked for, and the basket its link restores. */
export function SoldOut() {
  const kept = mugs[basket.kept], gone = mugs[basket.gone]
  return <Section id="sold-out" className="sold-out">
    <Heading id="sold-out" eyebrow="Friday 10:43 PM · Sold out" title={<>Sold out.<br /> <span className="nowrap">A way back</span></>}>
      Signed-in shoppers can ask for a reminder. A day later they get a link back to their basket, and Stall shows what has sold out. Stall’s emails need your own mail service.
    </Heading>
    <Drawing className="sold-art" label={`The reminder to ${basket.name}: Your basket is waiting, with the link Restore your basket. The restored basket: current prices and availability apply; ${gone.name}, this item is sold out; ${kept.name} × 1; Review current total.`}>
      <div className="card note">
        <p className="note-to">To: {basket.name}</p>
        <p className="note-subject">Your basket is waiting</p>
        <p className="note-text">You asked for one reminder about the basket you left at checkout.</p>
        <span className="note-button">Restore your basket</span>
      </div>
      <div className="card cart">
        <p className="card-title">Your restored basket</p>
        <p className="cart-current">Current prices and availability apply.</p>
        <p className="cart-out"><svg className="warn-icon" viewBox="0 0 24 24"><path d="M12 3.2 22 20.5H2z" /><path d="M12 9.5v5M12 17.4v.1" /></svg><span><b>{gone.name}</b>{SEP}This item is sold out.</span></p>
        <p className="cart-line"><Mug glaze={basket.kept} className="cart-mug" /><b>{kept.name}{'\u00a0×\u00a0'}1</b></p>
        <span className="cart-button">Review current total</span>
      </div>
    </Drawing>
  </Section>
}
