# Shipping profiles

Open **Shop desk → Shipping** as an owner or administrator. A **shipping profile** says how a group of products ships: where it ships from, which ZIP codes it serves, which services it offers at what rate, and whether it can be picked up or delivered locally. Every product starts in the **General** profile. Put oversized, fragile, free-shipping or local-only goods in their own profile. A shop has the General profile and up to 99 custom ones.

## Profiles

Select **New profile** (or **Edit** beside a profile).

- **Zones** limit the ZIP codes the profile's shipped services serve, one zone per line as `East coast: 0, 1, 2, 3`. A prefix is one to five leading digits. No zones means every US ZIP code.
- Each **service** has a code (such as `ups-ground`), a name shoppers see and a rate: **Free**, **Flat**, **By weight** or **By price**. Bands are `limit=charge` lines in rising order (grams for weight, dollars for price); the first band at or above the basket's total applies, and a basket past the last band is not offered that service. A **handling fee** is added once per profile in the basket and a **surcharge** once per item. Weight bands use each product's or variant's **Weight · g**; a profile priced by weight cannot rate an item with no weight.
- A service can name the **zones** it serves. Use one service per region to charge a different rate in each. A service without zones serves every zone of the profile.
- A profile with **no shipped service** is pickup-only or local-delivery-only.
- **Allow local pickup** and **Allow local delivery** say whether the profile's items may be received those ways.

The earlier single flat charge is the General profile's one "Domestic shipping" service (named "Shipping" in a shop with several delivery countries). **Settings → Shipping charge** keeps editing it while the General profile stays that simple; once you give General more services or zones, Settings points you here.

## Delivery countries

A shop whose [market](EXTEND-YOUR-SHOP.md#set-the-currency-and-delivery-countries) lists more than one country chooses, for each service, where it **delivers to**. A service delivers to every country until you choose. For its own New Zealand rate, an Australian shop saves two services: one for Australia and one for New Zealand. A basket sees only the services for its address, and a country with no service is refused before payment. In a profile's saved value this is `services[].countries`, such as `["NZ"]`. Both services may use the same code, so a basket across profiles finds that service in each of them.

An agent with `shipping:publish` can do the same for flat charges: `stall.shipping.set` takes `shippingRates` with one charge for each delivery country. It keeps to the General profile, and refuses once a country there has several services, zones, bands or fees.

Zones hold the home country's postal codes. A profile with zones ships to another country only through a service that names it.

## Delivery estimates

In the profile editor, enable **Show estimated delivery dates**. Set the daily cutoff in the shop’s time zone (**Settings → Business time zone**), the number of handling business days, the weekdays the shop ships, and any holidays as YYYY-MM-DD dates. Set minimum and maximum transit business days for each shipped service that should show an estimate.

An order received before the cutoff on an open day starts handling that day. At or after the cutoff, on a closed weekday, or on a holiday, it starts on the next open day. Each handling or transit day advances to the next open date. Setting zero handling days makes dispatch possible on the first handling day. For a mixed basket, checkout shows when all items are estimated to arrive, provided every contributing profile has timing for the service.

Carrier-calculated live rates, state-based zones, per-location pickup and delivery areas, timing for pickup and local delivery, and label purchase remain part of SHIP-001 and SHIP-002.

## Pickup and local delivery

On **Pickup and delivery**, set the pickup place (name, address, hours, instructions) and the local-delivery area (ZIP prefixes, fee, minimum order). A shopper is offered pickup or local delivery when every profile in the basket allows it. Local delivery is offered only for a ZIP code inside the area and above the minimum; the basket says how much more is needed.

## What a shopper sees

The shop asks for a ZIP code when it needs one and lists the offered services with exact prices. For a basket that spans profiles:

- a shipped service is offered only when every profile in the basket allows it, and costs the sum of each profile's rate for its own items;
- an item whose profile has no shipped service removes shipped services for the whole basket and the shop names that item;
- an item whose profile does not serve the ZIP code is named, and checkout refuses a shipped service before payment while the rest of the basket stays.

Each quote carries the profile revisions it used. Editing a profile or reassigning a product changes the revision, so an open quote is refused at checkout and the shopper reviews the new option and total. Passing a cutoff that changes the estimated dates also requires a fresh review. The product page shows the estimate for the chosen item and quantity after any required options are filled in. The paid order keeps the profile revisions, service, ZIP code, charge and quoted dates shown at checkout. The order desk and records export show the saved dates.

Stripe collects the delivery address after quote review. If the paid address has a different ZIP code or country from the reviewed quote, Stall holds stock reservation. The merchant refunds the payment, and the shopper checks out again with the correct ZIP. Pickup orders collect no shipping address.

## Assigning products

Choose a product in **Products** and use **Shipping profile** to move it (and its variants, each of which may override the product). To move many at once use **Shipping → Products**: tick products in the grid and choose a profile, or paste a catalog CSV:

```csv
SKU,Shipping Profile
DESK-A,oversized
STICKERS,stickers
```

Both show every change for review first; **Apply reviewed assignment** applies exactly what you reviewed (a changed profile or assignment asks for a fresh review). The Shopify move-in CSV is unchanged: shipping profiles are assigned after products arrive.

## Backup, export and access

Profiles, places and assignments are included in the archive and in the **records** business export; each order's export shows its shipping service, ZIP code and profile revisions. Only a signed-in owner or administrator changes profiles, places and assignments. An agent can set only the General profile's flat charges, through `stall.shipping.set`.
