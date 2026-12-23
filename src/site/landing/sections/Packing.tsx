import { Drawing, Heading, Mark, Section, Seq, Tick } from '../parts'
import { packing, parcels, SEP } from '../kiln'
import '../../styles/sections/packing.css'

/** 07 · Saturday 8:00 AM, packing day: the run of parcels on the birch panel (the booth floor). */
export function Packing() {
  return <Section id="packing" className="packing">
    <Heading id="packing" eyebrow="Saturday 8:00 AM · Packing day" title="Every parcel in one run">
      One pick list and a packing slip for each order. Add your tracking numbers, and Stall emails them.
    </Heading>
    <Drawing className="birch" label={`Packing for ${packing.day}, ${packing.count} orders: ${parcels.map(row => `order ${row.code} ${row.to}, ${row.items}, tracking number ${row.tracking}${row.fix ? `, address corrected from ${row.fix.was} to ${row.fix.now.replaceAll('\u00a0', ' ')}` : ''}, shipped`).join('; ')}. ${packing.count} packing slips. Tracking emails sent ${packing.count} of ${packing.count}.`}>
      <div className="card labels">
        <div className="labels-head"><p className="card-title"><Seq text={`Packing${SEP}${packing.day}${SEP}${packing.count}\u00a0orders`} /></p><span className="print-all">Print all</span></div>
        <div className="label-table">
          <p className="label-cols"><span>Order</span><span>Ship to</span><span>Items</span><span>Tracking number</span><span>Status</span></p>
          {parcels.map(row => <div key={row.code} className={`label-row${row.fix ? ' fixed' : ''}`}>
            <b className="l-order"><span className="l-word">Order </span>{row.code}</b>
            <span className="l-to"><span className="l-name">{row.to}</span>{row.fix ? <Seq className="l-fix" parts={[<s>{row.fix.was}</s>, <span className="ok">{row.fix.now}</span>]} /> : null}</span>
            <span className="l-items">{row.items}</span>
            <span className="l-tracking"><span className="l-word">Tracking </span>{row.tracking}</span>
            <span className="printed"><Tick />Shipped</span>
          </div>)}
        </div>
        <div className="labels-foot"><b>{packing.count} packing slips</b><span className="sent"><Mark kind="ok" />Tracking emails sent {packing.count}/{packing.count}</span></div>
      </div>
    </Drawing>
  </Section>
}
