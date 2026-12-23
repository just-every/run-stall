# Adapt Stall to a shop

Start by choosing which changes belong in source and which belong to the shop's
data. Keep source changes in the shop's own Git history. Configure products,
catalog categories, business time and workflows through the desk so they
travel with the installation archive. [Harbour & Vine](../examples/harbour-and-vine/README.md)
shows both using a local wine-shop rehearsal.

## Set the customer-facing identity

Set `name`, `primaryColor` and optional `storefront.heading` and
`storefront.description` in `src/branding.json`. The name reaches the Lobby,
sign-in, storefront, desk and order confirmations. The accent changes the shop
and desk palette. Setup preserves the storefront copy when saving name or color.
[Harbour & Vine's branding](../examples/harbour-and-vine/branding.json) shows
the file format. To change artwork, replace the corresponding files in
`public/brand`. Save the actual source revision with each installation backup.

## Set the currency and delivery countries

A shop sells in US dollars and delivers within the United States unless
`src/branding.json` says otherwise. For an Australian shop that also posts to
New Zealand, add:

```json
"market": { "currency": "aud", "shipsTo": ["AU", "NZ"] }
```

`currency` is `usd`, `aud` or `nzd`. `shipsTo` lists `US`, `AU` or `NZ`, with the
shop's home country first. Set it before publishing the first price and keep it:
saved prices are plain cents, and a change does not convert them. The market
applies to the storefront, checkout, staff-recorded sales, refunds, order mail,
receipts, the agent tools and [moving in](MOVE-IN.md#move-a-whole-shop),
which refuses orders in another currency. Stripe collects a delivery address only in the
country the shopper was quoted for. Give a country its own rate under
[Shipping profiles](SHIPPING.md#delivery-countries).

If a shop changes its market after it has sold something, each earlier order keeps
the currency it was paid in. Totals in Reports, customers and promotions leave it
out and name it beside them. A draft order must be edited and saved again before it
can be shared or paid. A promotion already used in the earlier currency stops
applying, because its budget cannot add up two currencies. The desk says so: create
a new one. Check the amounts of the promotions nobody has used yet.

Outside US dollars, Pier reserves and dispatches the stock without a price or
payment, because it keeps sales in US dollars. Stripe Tax and store credit are
also US-dollar only and refuse to start.

### Prices that already hold GST

If the shop charges GST inside its prices, name it in the same `market`:

```json
"market": {
  "currency": "aud",
  "shipsTo": ["AU", "NZ"],
  "includedTax": { "name": "GST", "percent": 10, "number": "ABN 12 345 678 901" }
}
```

No price changes. Each new order delivered in the shop's home country records the
GST inside its total, goods and postage together, and an order sent abroad records
none. Name other `countries` only if they are charged it too. The checkout, order
mail and Shop desk show the amount, and the customer's PDF receipt becomes a tax
invoice with the shop's name and `number`. Reports and the agent's sales tools
count the GST left after refunds. Orders placed before the change keep what they
recorded. Leave `includedTax` out if the shop is not registered for GST.

Stall applies one rate to the whole order. It does not handle GST-free products,
file a return or pay the tax office. Ask an accountant which sales need GST.

Give a new shop its time zone in the setup answers, as `company.timeZone` with an
IANA name such as `Australia/Melbourne`. When `company` leaves it out, setup uses
the zone of the computer it runs on and says so. A shop that already has a saved
zone, products or history keeps its own: change that in **Settings → Shop time zone**.

## Carry a catalog value through the shop

| Use | Editor | Shop listing | Shop search | Business export |
| --- | --- | --- | --- | --- |
| Group shoppers can browse, such as wine style | Shop listing → Categories | Category above the product title | Category words match search and appear in the category filter | `details.categories` |
| Named characteristic shoppers can filter, such as material | Shop listing → Attributes | Attribute on the product page | Attribute name and value match search and appear in filters | `details.attributes` |
| Additional public fact, such as capacity | Optional product details → Custom fields | Field label and value on the listing | Field label and displayed value match search. Use an attribute when shoppers need a facet | `details.customFields` |

Create the value while preparing the product draft. Review and approve the
revision after the matching SKU is available in Pier, then verify on `/shop`.
Customer results use approved, sellable listings. Pending changes are available
to the owner through **Settings → Business exports**. See [Products](PRODUCTS.md)
and [Collections, menus and search](SHOPFRONT.md).

In the product CSV, `details` is a JSON cell, and `state` distinguishes the
current row from the pending draft. In the all-records JSON, find current
details at `products[].value.details` and pending details at
`products[].value.draft.details`. Both formats are for inspection. Use
[native catalog CSV](MOVE-IN.md#complete-native-catalog-files) to move current
products and collections through a reviewed import, or an
[installation archive](BACKUP-RESTORE.md) to restore pending revisions and
other shop data as well.

Under **Shop desk → Shipping**, configure the **General** profile for
items without an explicit profile. Assign a custom profile when an item needs
different delivery rates or restrictions. See [Shipping profiles](SHIPPING.md).

## Adapt a staff workflow

Open **Settings → Shop time zone** first. Workflows use it for daily
schedules and quiet hours. Under **Workflows and follow-up**, create a rule
with the trigger, named responsible staff account, time limits and internal
action that fit the shop. **Dry-run rule** explains currently matching records
and projected dispatch and due times. **Save workflow draft** records the
policy. **Activate rule** grants local scheduling authority. **Run active
workflows now** scans immediately. Staff grants, active assignees and local
activation need review after a restore. [Workflow guide](WORKFLOWS.md)

## Verify changes in a single checkout

With dependencies installed, run the source and adaptation checks:

```sh
SEED_VERIFY_SHARD=source pnpm run verify:app
node --test tests/api/harbour-adaptation.test.mjs
```

The adaptation test runs Stall's product, search, export, workflow and archive
paths against a synthetic stock edge. The full verification plan also has
integration tests that check out Pier automatically. Use the checks above when
working with Stall alone. See [Backup and restore](BACKUP-RESTORE.md#rehearse-a-restore-and-upgrade)
to test a change against data from your existing shop.
