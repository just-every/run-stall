# An invented Shopify shop that moves in

`company.mjs` writes everything one small shop would have on its last day in
Shopify. `prepare.mjs` turns those exports into the files Stall and Pier take.
Every name, address, order and product is made up. The order of the whole move is
in [Move a whole shop](../../docs/MOVE-IN.md#move-a-whole-shop). The rules that
hold for every old shop are in [`../move-in/shared.mjs`](../move-in/shared.mjs).

```sh
node examples/shopify-move-in/company.mjs /tmp/shop 2026-12-21        # the shop as it is
node examples/shopify-move-in/company.mjs /tmp/shop 2026-12-21 fixed  # after its missing SKUs are filled in
node examples/shopify-move-in/prepare.mjs /tmp/shop /tmp/ready '#1894' Brisbane
node examples/shopify-move-in/company.mjs /tmp/shop 2026-12-21 fixed AU  # the same shop in Australia, in AUD with GST inside its prices
```

`prepare.mjs` takes the shop's currency and delivery countries from `market` in
`src/branding.json`. Orders in another currency stay behind and are named.

The third argument names orders that finish in Shopify, here the one with a
return on its way. The last is a warehouse name for Pier. Nothing is sent
anywhere. The same day always writes the same files.

| File | Shopify's page for its layout |
| --- | --- |
| `products_export.csv` | [Using CSV files to import and export products](https://help.shopify.com/en/manual/products/import-export/using-csv) |
| `inventory_export.csv` | [Inventory CSV](https://help.shopify.com/en/manual/products/inventory/inventory-csv) |
| `customers_export.csv` | [Importing and exporting customers](https://help.shopify.com/en/manual/customers/import-export-customers) |
| `orders_export.csv` | [Exporting orders](https://help.shopify.com/en/manual/fulfillment/managing-orders/exporting-orders) |
| `redirects_export.csv` | [URL redirects](https://help.shopify.com/en/manual/online-store/menus-and-links/url-redirect) |
| `gift_cards_export.csv` | Not written here. `prepare.mjs` reads it when it is there: [Managing purchased gift cards](https://help.shopify.com/en/manual/products/gift-card-products/manage-purchased-gift-cards) |
| `settings.json` | No export. Collections, rates by region, discount codes, the open return and what people are used to, written down from the admin. |

The mess is on purpose: customers entered twice, one of them with a later "no"
to marketing, orders without an email address, products without a SKU or sharing
one, an accented handle, a count below zero, old prices on open orders and
an order to Canada.

`prepare.mjs` writes `pier-*.csv`, `stock.csv` (opening stock and what should be
for sale after the open orders), `customers-N.json`, `consent-N.json`,
`history-N.json`, `open-orders.json`, and `report.json` with the totals to check,
what stays in Shopify, the gift cards that still hold money, what does not move,
and whose consent needs proof.

`tests/shopify-move-in.test.mjs` moves this shop into the built Worker.
