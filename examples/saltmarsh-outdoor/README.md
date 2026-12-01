# Saltmarsh Outdoor Co.

Saltmarsh is an example online outdoor retailer that packs dry bags and trail essentials from a small warehouse in Biddeford, Maine. Shoppers can find a bag by closure type. The warehouse uses one standard ground rate for general orders and ships them without offering local pickup or delivery.

## Run the example

In a fresh Stall checkout for the example, from the checkout root:

```sh
cp examples/saltmarsh-outdoor/branding.json src/branding.json
rer dev
```

Install rer first if needed, using [the root README](../../README.md#from-clone-to-app). Finish setup through the private `RER_OPEN` link and open `/shop` on the `RER_READY` origin. The header and tab show **Saltmarsh Outdoor Co.**, with a pine-green accent and the heading **Gear for Maine weather**.

## Prepare the catalog and shipping profile

1. In **Products → Prepare a product**, enter the SKU, name, price ($28.95) and description from [product.json](product.json). In **Optional product details**, select **Add custom field**, set key `closure`, label `Closure`, type **Text** and value `Roll-top buckle`. Select **Prepare revision**.
2. Search for `roll-top buckle` in **Products**, then open the result to see the prepared field. To publish, connect a Pier installation with an active sellable `SM-DRY-10` SKU and approve the exact revision. On `/shop`, search for `roll top buckle` to see the published card and field. Under **Settings → Business exports**, download **Products** and look for `closure` in the `details` cell, or download **All business records (JSON)**.
3. In **Shipping → Profiles**, edit **General**. Set **Ships from** to `Biddeford, Maine warehouse`. Keep service code `standard`, rename it **Standard ground**, choose **Flat** and enter `8.95`. Leave zones blank to serve any US ZIP, clear **Allow local pickup** and **Allow local delivery**, and select **Save profile**. On `/shop`, choose a quantity to see the $8.95 option. Stripe is needed to pay for the order.

For API verification, `product.json` is the `product.prepare` payload and [shipping-profile.json](shipping-profile.json) is the `shipping.profile.save` payload before adding the current General profile `revision` from `/api/stall/state`. Both use the shop desk's [command endpoint](../../docs/COMMANDS.md) and native session. The [adaptation test](../../tests/api/adaptation.test.mjs) runs these payloads with a test Pier edge, so it can check a published search result and shipping quote with no external accounts.
