import { pickupLabels, type PickupLocation, type PickupSummary } from '../pickup'

export function PickupPlace({ place }: { place?: PickupLocation }) {
  return place && <div className="st-stack">
    {place.name && <strong>{place.name}</strong>}
    {place.address && <address>{place.address}</address>}
    {place.hours && <p>Hours: {place.hours}</p>}
    {place.instructions && <p>Pickup instructions: {place.instructions}</p>}
  </div>
}

export function ShopperPickup({ pickup }: { pickup: PickupSummary }) {
  return <section className="st-stack" aria-label="Local pickup">
    <h3>Local pickup</h3>
    <p>{pickupLabels[pickup.status]}</p>
    <PickupPlace place={pickup} />
  </section>
}
