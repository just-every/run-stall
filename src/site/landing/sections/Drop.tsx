import { Drawing, Heading, Lights, Lock, Mug, Section } from '../parts'
import { batch, checkout, dollars, glazes, mugs, shop, usd } from '../kiln'
import '../../styles/sections/drop.css'

/** 04 · Friday 10:00 PM, the drop: the collection page, lapped by a checkout. */
export function Drop() {
  const line = mugs[checkout.glaze]
  return <Section id="drop" className="drop">
    <Heading id="drop" eyebrow="Friday 10:00 PM · The drop" title="Checked before they pay" className="centred">
      Cards and discount codes. Stock is checked again before payment and reserved after it. Payment runs through your own Stripe account, with Apple Pay and Google Pay where Stripe offers them.
    </Heading>
    <Drawing className="drop-art" label={`${shop.domain}/collections/kiln-batch-12 at the opening minute: ${glazes.map(g => `${mugs[g].name} ${dollars(mugs[g].price)}, ${mugs[g].stock} left`).join('; ')}. A checkout for one ${line.name}: ${usd(checkout.lines)}, code ${checkout.code} ${usd(-checkout.discount)}, ${checkout.service} ${usd(checkout.shipping)}, total ${usd(checkout.total)}, Pay with Stripe.`}>
      <div className="card store">
        <div className="browser-bar"><Lights /><span className="address"><Lock />{shop.domain}/collections/kiln-batch-12</span></div>
        <p className="store-title">{batch.name}</p>
        <ul className="store-grid">{glazes.map(g => <li key={g} className="store-item">
          <Mug glaze={g} className="store-mug" />
          <p className="store-line"><b>{mugs[g].name}</b><span>{dollars(mugs[g].price)}</span></p>
          <p className="store-left">{mugs[g].stock} left</p>
        </li>)}</ul>
      </div>
      <div className="card pay">
        <p className="card-title">Checkout</p>
        <p className="pay-item"><Mug glaze={checkout.glaze} className="pay-thumb" /><b>{line.name}{'\u00a0×\u00a0'}1</b><span>{usd(checkout.lines)}</span></p>
        <dl className="pay-rows">
          <div><dt>Code {checkout.code}</dt><dd>{usd(-checkout.discount)}</dd></div>
          <div><dt>{checkout.service}</dt><dd>{usd(checkout.shipping)}</dd></div>
        </dl>
        <p className="pay-total"><b>Total</b><b>{usd(checkout.total)}</b></p>
        <span className="pay-button">Pay {usd(checkout.total)} with Stripe</span>
      </div>
    </Drawing>
  </Section>
}
