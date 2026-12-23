import { Actions, Dot } from '../../shell/Actions'
import { Painting } from '../parts'
import { theoOrder } from '../kiln'

/** 12 · The closing: Theo's parcel on a sunny doorstep, its address set as live text on the plate's blank label,
 * under the last promise. The plate never shrinks below its own size, so the label stays legible: narrower screens
 * crop its sides around the parcel. */
export function Closing() {
  return <section className="closing" aria-labelledby="closing-title">
    <div className="closing-art">
      <div className="closing-plate">
        <Painting name="closing" widths={[1536, 2304, 3072]} sizes="max(100vw, 1536px)" />
        <div className="parcel-label" aria-hidden="true">
          <p>{theoOrder.name}</p>
          <p>{theoOrder.city}</p>
        </div>
      </div>
    </div>
    <div className="closing-copy site-wrap">
      <h2 id="closing-title">Leave the lights on<Dot /></h2>
      <p className="closing-sub">Open source online shops for makers.</p>
      <Actions demo={false} />
      <p className="hero-note">Free and open source, MIT licensed.</p>
    </div>
  </section>
}
