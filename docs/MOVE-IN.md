# Move products into Stall

Stall accepts BigCommerce, Squarespace Commerce and WooCommerce product exports,
Shopify's own product export, and complete native catalog files.
Use **Edit complete catalog fields** in the bulk editor to change
existing products and collections together, or use the native file format.

Prices here are in US dollars, the currency of a shop that names no
[market](EXTEND-YOUR-SHOP.md#set-the-currency-and-delivery-countries). A shop
with a market brings prices in its own currency instead. Set the market first:
these product files name no currency, and Stall converts nothing.

## Move in from WooCommerce

In WordPress, open **Products → All Products → Export** and choose **Generate
CSV** with all columns and the default custom-meta setting. Upload the downloaded
`wc-product-export-….csv` directly to **Shop desk → Move in** as an owner or
administrator. Stall recognizes the English-language headers in the built-in
export. [WooCommerce's export guide](https://woocommerce.com/document/product-csv-importer-exporter/#export)

A file with **variable products** brings the whole shop. A file of simple
products alone stages drafts.

### A shop with variable products

Keep each variable product and its variations in the same file, of at most
512 KiB. Connect Pier first.

- A variable product becomes one product with variants. Prices, sale prices
  without dates, weights, categories, tags, photos and descriptions come along.
  A variation without its own weight or cost takes the parent's.
- Your approval publishes products that were live in WooCommerce when Pier has
  every SKU. Drafts, private and hidden products arrive as drafts, and so does a
  product with a SKU Pier does not know.
- Every variation needs its own SKU. A variation without one, a shared SKU, a
  SKU with spaces, and "any colour" sold under one SKU are named in the preview.
  Mend them in WooCommerce and export again.
- A sale with dates is not a price: the product comes at its regular price and
  the preview names it. Make the sale a promotion.
- **Copy photos** fetches each photo while the old site still answers. Do it
  before you apply.
- Virtual, downloadable, grouped and external products do not move.
- No quantity is read. The preview names products without a count, products
  that share one count between variations, and products WooCommerce keeps
  selling below zero. Stall stops at zero.
- `/product/…` and `/product-category/…` addresses lead to the same product or
  collection here when the name matches. The file does not hold the old
  addresses, so compare the old sitemap with your product list. Import a redirect
  for each one that differs; the redirect file below takes any old path.

### A shop with simple products only

Use up to 200 rows and 256 KiB per file. Run a dry run, review the changes, explicitly exclude any rejected rows, and
select **Apply reviewed import**. Use **Resume apply** until complete. Stall
stages physical **simple** products with a positive **Regular price**, an
existing or planned Pier **SKU**, a **Name**, and a plain-text **Description**
(falling back to **Short description**). Product **ID** identifies the source row
in the preview and journal. Rows with missing SKUs, duplicate IDs or SKUs, and
unsupported types such as grouped and downloadable products are reported by CSV
line. Rows that conflict with a native listing, including a SKU or handle
already in use, are listed for review so the rest of the file can be staged.
Expand **WooCommerce field coverage** in the dry run to see every
populated column kept only in the source, including extension columns, and
which descriptions were converted to plain text. Customers and orders use separate exports.
Review and approve staged listings in **Products** after confirming their SKUs
in Pier.

The journal retains the field coverage, row outcomes, and undo controls.
Use **Download original WooCommerce CSV** to recover the exact uploaded file.
Uploading the same file with the same namespace reopens the existing review and
job. If a later product edit stops a partial apply, review undo for the existing
job and run a new dry run with a new source namespace. A sample is in
[fixtures/woocommerce-products.csv](../fixtures/woocommerce-products.csv).

## Move a whole Shopify shop

This is the order that keeps every paid order, count and old address. An agent
can do the preparation and the checks from exported files. Each upload and
approval is made by a signed-in owner or administrator, because it changes
customers, consent, money records or the public shop.

[examples/shopify-move-in](../examples/shopify-move-in/README.md) holds an
invented shop with 140 products and a script that turns Shopify's exports into
the files named below.

A shop outside the United States sets its
[market](EXTEND-YOUR-SHOP.md#set-the-currency-and-delivery-countries) and its
time zone before step 3. `prepare.mjs` reads that market. It writes the
currency on every order (`movedFrom.currency` on an open order, `currency` on a
history row), and Stall refuses an order in any currency but the shop's own. An
order without one is in US dollars. A Shopify price outside the United States
usually holds its tax already, such as GST. Those orders keep their full totals
and say `taxCents: null`, which means not recorded; how much of each was tax stays
in the export. A shop outside US dollars also reads an omitted `taxCents` as not
recorded. In a US dollar shop an omitted one is 0.

1. **Export.** Products, customers, orders, redirects and gift cards as "plain
   CSV", and inventory with all states. No export holds collection membership, shipping
   rates, discount rules, menus, pages or a return on its way: write those down.
2. **Mend the source.** Give every variant its own SKU. The preview names each
   row that has none, or that shares one.
3. **Prepare.** Run `prepare.mjs`. Its totals must add up: paid money in the
   order export equals history, open orders, orders that finish in Shopify and
   orders without an email address.
4. **Stock.** Import the `pier-*.csv` files through Pier's reviewed import.
   Opening stock is what Shopify calls **Available**, plus the units in the
   paid orders that move. Those orders reserve their own share, so what the
   shop can sell stays Shopify's Available. A count below zero opens at zero.
5. **Products.** Upload `products_export.csv` to **Shop desk → Move in**,
   preview, copy the photos, preview again and apply. Then the collections as a
   [native catalog file](#complete-native-catalog-files).
6. **Rates, promotions, redirects.** One service per region under **Shipping**,
   each promotion by hand, then the redirect file.
7. **Customers.** In **Shop desk → Move in → Bring in customers, marketing
   choices and past orders**, choose every `customers-N.json`, `consent-N.json`
   and `history-N.json` together. Compare the counts with `report.json`, approve
   once, and the files go in one after another. If one is refused, the page names
   it and continues from there. Shopify's export has no date for a yes to
   marketing. Carry every no. Ask the owner for dated proof before anyone is
   marked subscribed.
8. **Cut over.** Close Shopify's checkout, export orders and inventory once
   more, and prepare again from those files. In **Open orders**, check the
   order numbers and the total, and move them. From then on send those orders
   only from Stall. Archive them in Shopify without fulfilling them there, so
   Shopify sends no second shipping message.
9. **Look for late orders.** Someone who had the payment page open can still pay
   after your last export. Note its newest order number, and look in Shopify's
   orders again the same day and the next mornings. Export a higher number once
   more, prepare a file with only that order and record it the same way: the
   ones already here are not doubled. Until then the new shop can sell the same
   last piece, and then you decide whose order to cancel and refund.
10. **Point the domain last.** Stall takes orders at its own address only. Let the
    old one, such as `www`, *forward* there and keep the rest of the address, so
    old product and collection links lead on to the same product. Old `/pages/` and
    `/blogs/` addresses end at a page that is not there.

A moved order whose parcel number you type yourself sends no message by itself.
Open the order and press **Email …** to tell the customer.

An open order keeps its Shopify number, date, prices, discount, shipping, tax
and note. No confirmation is sent. Moving the same order again returns the
order that is already here; different details are refused, and so is an order
that is also in the history. For a present, add `"giftReceipt": true` inside
`movedFrom`; its packing slip then shows no prices. Its money stays with
Shopify Payments: **refund it in Shopify** and record that refund in Stall.

These finish in Shopify: orders to a country the shop does not deliver to, orders in another currency, unpaid orders even when
already sent, partly sent or partly refunded orders, cancelled orders whose
money is not back with the customer, and any order with a return on its way.
Name those last ones when you prepare; a name that is not in the export stops
the script. Import each as history when it has settled. Leave Shopify open until then.

### What does not come across

- Orders still to be sent to a country the shop does not deliver to. Without a
  market, that is anywhere outside the United States, Canada included.
- Outside US dollars, what each unit cost. Pier keeps costs in US dollars, so
  opening stock goes in at no cost.
- Money. Payments and refunds of moved orders stay with Shopify Payments.
- A yes to marketing without dated proof. Every no comes along, for email and,
  when the customer export has that column, for texts.
- **Sales tax at the checkout.** Stripe Tax works in Stripe's test mode only, so
  a shop taking real cards charges no sales tax. A shop that must collect it
  should stay in Shopify, or decide with its accountant to pay it out of its
  prices.
- Who has already used a discount code. A code for one use per customer starts
  again for everybody. Each promotion also needs an end date, a most uses and a
  most money to give away.
- Free shipping "from" an amount after the discount. Stall looks at the goods
  before a discount code.
- Sales over a counter. There is no till, and a sale entered by hand needs the
  customer's email and address.
- Boxes an app put together from other products. Pack them, give them a SKU and
  count them as finished pieces.
- [Gift cards that still hold money](#gift-cards-that-still-hold-money), and
  selling new ones. Free products, and products without their own SKU.
- Customer phone numbers, notes and default addresses.
- Redirects to other sites or to content pages. The preview names them.
- Menus, pages, themes, apps, metafields and videos. Copy those by hand.

Copying photos fetches public HTTPS addresses only and keeps images only. At
most 2,000 copied photos, or 400 MiB, can wait for a product to use them. Apply
the import, then copy the rest.

This was tested with one invented shop. Its files follow Shopify's help pages.
They are not a real export, so check the totals of your own before you cut over.

### Gift cards that still hold money

A sold gift card is money the shop owes. Stall sells none and has no field for
their codes, and Shopify's export names each card by its last four characters
only. With `gift_cards_export.csv` beside the other exports, `report.json` lists
every card that still holds money, who bought it, who it was sent to and what is
left. Without that file the script says the amount is unknown.

Stop selling gift cards in Shopify before you cut over, and tell the customers on
that list to write to you. The buyer is often not the person holding the card, so
give nothing out from the list alone. When someone writes, ask for the code and
find it in Shopify, which stays the record of what is left. Then either:

- **Pay it back**, outside Stall or as a Stripe refund. This always works.
- **Give store credit.** In **Customers**, find or add that mailbox and issue
  **Goodwill credit** for what is left. It pays only for a whole order, shipping
  included, and only once the customer has signed in with that mailbox. **Gift**
  is a record and cannot be spent.
- **For an order that costs more than the card**, let the customer pay it in full
  and refund the card's amount on that order.

Deactivate the card in Shopify in the same minute, so it is not spent twice. Keep
Shopify, or your last export, for as long as cards are open.

### Going back after a move

Product imports can be undone from their journal. Moved orders and imported
history have no bulk undo. v0.1.12 runs on the same store with migration 0067
kept, and sends a moved order from the same reservation. While it runs:

- It shows Stall's own order IDs, not the Shopify numbers, and an agent cannot
  find an order by its Shopify number.
- A refund of items on a moved order leaves out the sales tax. Do not prepare
  one there.
- Every regional shipping rate is offered to every address. Keep one rate that
  is right for everyone, or close checkout.
- Old addresses that lead to a collection or the whole shop answer 404.
- It does not know which history belongs to a moved order. Do not import history.

After the return to v0.1.13 the numbers, rates and addresses are back, and
moving the same order again still returns the one already here.

## Move a whole WooCommerce shop

The order of work is the same as for Shopify, and the same limits hold. These
are the parts that differ. An agent can prepare everything from a read-only
WooCommerce key; the owner makes each upload and approval.

1. **Tell the owner first what stops.** Stall charges sales tax in Stripe's test
   mode only. A shop that collects US sales tax would owe it from its own pocket
   on every live sale. Decide that before anything else.
2. **Read the old shop.** Products come as the CSV export. WooCommerce has no
   built-in file for orders and customers: read `orders`, `customers` and
   `coupons` from its REST API (`/wp-json/wc/v3/…`, 100 to a page). Save the
   sitemaps for the old addresses. Write down postage rules, pages and the
   members of email-restricted coupons.
3. **Mend the SKUs.** The dry run names each variation without its own SKU. An
   order for such a variation shows the parent's SKU, or none: match order lines
   by `variation_id`, not by SKU.
4. **Stock into Pier.** Opening stock is WooCommerce's **Stock** plus the units in
   the paid orders that move, because WooCommerce has already taken those out.
   Count products that share one number between variations, and those without a
   number. A negative number is owed to someone: open at zero.
5. **Products**, then collections, postage, promotions and redirects. Upload the
   export under **Move in**, copy the photos while the old site answers, preview
   again and apply.
6. **History and customers.** One history row for each finished order:

   | Row | From the WooCommerce order |
   | --- | --- |
   | `recordId`, `createdAt` | `number`, `date_created_gmt` with a `Z` |
   | `status` | `shipped` for completed, `partially_refunded` when it has refunds, `refunded`, `cancelled` |
   | `lines` | `line_items`, with `unitCents` from `subtotal` divided by `quantity` |
   | `shippingCents`, `taxCents`, `discountCents`, `totalCents` | `shipping_total`, `total_tax`, `discount_total`, `total` |
   | `refunds` | `refunds`, each `total` without its minus sign |

   Failed orders stay behind. Orders without an email address cannot come in:
   keep the export for the books.
7. **Open orders** are those with status `processing`. Orders `on-hold` or
   `pending` are not paid and finish in WooCommerce, like the others named under
   [What does not come across](#what-does-not-come-across). Close the old
   checkout, read the orders once more, then move them. Do not mark a moved
   order completed in WooCommerce: that sends the customer a second message.
8. **The address last.** Pier's connection holds the shop's address. When the shop
   moves from a trial address to its own, connect it in Pier again under the new
   address and save the new key in Stall. Register Stripe's webhook at the final
   address. Pair the business's agent only then: a pairing made at the trial
   address is refused at the new one. Keep the old shop reachable, for the
   refunds of orders it was paid for and for the books.

This was tried with one invented shop of 14 products and 904 orders. Its files
follow WooCommerce's published export and API formats; they are not a real
export.

## Coming from Etsy

Etsy has no shop to copy, only downloads. Most sellers keep Etsy open and sell in
both places, so read [what stays by hand](#selling-in-both-places) first.

1. **Download.** On Etsy: **Shop Manager → Settings → Options → Download Data**
   for the listings, and once per year for the sold orders. Put the files in one
   folder.
2. **Make the count sheet.** `node examples/etsy-move-in/prepare.mjs <folder>
   <output folder>` writes `pieces.csv`, one row for each thing on the shelf.
   Etsy's file has one price and one count for all sizes of a piece, no listing
   number, and often a missing or shared SKU.
3. **Fill it in.** Count the shelf and write the price and count of each size.
   Read every row with a **Check**. Shorten the names. Write `no` under **Move**
   for reserved listings and downloads, and for pieces there is only one of if
   they stay on Etsy alone. Write `draft` for a piece that needs a name or an
   initial from the buyer: Etsy's file does not say which these are, and applying
   the file publishes every piece that is not a draft.
4. **Prepare.** Run the same command again. It names what is still missing, or
   writes the files and `report.json`. Where the text of a listing mentions Etsy
   ("message me on Etsy"), the product arrives as a draft. Rewrite those texts in
   your copy of the Etsy file and run it again, or edit the drafts in Products.
5. **Stock.** In Pier, open **Imports**, then **Import Pier native CSV instead**,
   and take the three `pier-*.csv` files through its review.
6. **Products.** Upload `products.csv` to **Shop desk → Move in**, copy the
   photos while the Etsy listings still exist, preview again and apply. The
   preview calls the file a Shopify export because it uses the same columns.
7. **Drafts.** Under **Products**, add the field for the name or initial, rewrite
   the texts that name Etsy, and publish each draft.

### What does not come across from Etsy

- Customers. No Etsy download has a buyer's email address, and a purchase on Etsy
  is not a yes to marketing. The shop starts with an empty customer list.
- Past sales. Order history here is kept by email address. Keep Etsy's files for
  the books; `report.json` adds them up by year.
- Reviews, favorites, the star rating, sections, shipping profiles and policies.
- Orders already paid on Etsy. Send and refund those on Etsy.

### Selling in both places

Stall and Pier have no connection to Etsy. The shelf is one, and the two counts
agree only while someone corrects them:

- After every Etsy sale, take the piece off the shelf in Pier at once. Enter a
  sales order there for one customer such as "Etsy sales", with Etsy's order
  number, and dispatch it when the parcel goes. The shop here shows the lower
  count as soon as the order is saved. Do not enter the sale in Stall: it would
  count as the shop's own.
- After every sale here, lower the quantity on Etsy. `report.json` lists where
  Etsy's count and the shelf differ on the first day.
- A piece there is only one of can be sold twice in the time between. Offer it in
  one place, or be ready to [cancel the second order](RETURNS.md#cancel-an-order-you-cannot-send)
  and refund it.
- Etsy's fees and payouts are not in Stall's sales figures. Compare the two after
  the fees of each.

This was tested with one invented shop. Etsy's help pages were not read for it.
The column names come from published copies of the files, so compare the totals
with your own shop before you apply anything.

## Move in from Shopify

Choose the `products_export.csv` that Shopify writes, unchanged, in **Shop desk
→ Move in**. Both the current and the older column names are read. A file can
hold up to 512 KiB; export in parts by collection if yours is larger.

- A product with options becomes one product with variants. A product without
  options is one listing. Names, descriptions, prices, compare-at prices, tags,
  types, weights and photo order come along.
- Active products published in the online store are published when Pier has every
  SKU. The rest arrive as drafts, archived products as archived.
- **Copy photos** fetches each photo from Shopify into this shop. Do it before
  you apply: a product applied without its photos arrives without them.
- `/products/…` and `/collections/…` addresses lead to the same product or
  collection here without a redirect file. A saved redirect wins.

The preview names every product that cannot move and why: no SKU, a shared SKU,
a price of zero, a gift card, or a SKU with spaces or slashes. It also lists the
columns kept only in the retained file, such as vendor and metafields. The
six-column file below still works.

## Shopify's six-column subset

The first move-in kit imports listing metadata from a deliberately small Shopify
product CSV subset. It uses Base import-kit for a read-only dry-run, exact reviewed
fingerprint, retained source bytes, resumable journal and protected partial undo. It never
imports inventory, customers, cards, orders, images, options, tax calculations or
fulfillment settings, and never writes to Pier.

Start with two products while keeping your existing shop open. The importer takes
listing metadata only; it does not migrate your Shopify shop as a whole.

1. Keep your original Shopify export. Prepare a private copy containing only the
   six columns documented below, optionally followed by `Stall Details`, with one row per unique handle and SKU. Use USD
   prices and the same SKUs as Pier. Remove extra columns and variant or image
   continuation rows; a full Shopify export may not match this supported subset.
2. Sign in as an owner or administrator and open **Shop desk → Move in**. Under
   **1. Add your CSV**, choose the file or paste it into **CSV source**. Leave
   **Source namespace (optional)** blank for `shopify-products`, or use a stable
   label containing letters, digits, dot, underscore, colon or dash. Keep the same
   namespace when resuming this source.
3. Select **Run dry run**. Under **2. Review & apply**, read the counts and every
   diagnostic, then expand **Review planned product changes**. Check names,
   descriptions, SKUs, exact prices and all optional details against their before-images. A dry run does not change products.
4. Correct rejected value rows and run another dry run, or explicitly check
   **Exclude the … rejected CSV rows listed above** to apply only valid rows.
   Structural problems, ambiguous duplicate SKUs/handles and unsupported columns
   require correcting the file. A file with no valid rows cannot be applied.
   Review the warning that all products remain unpublished. The **Reviewed fingerprint** binds this source
   and the destination state you inspected; changed input needs a new review.
5. Select **Apply reviewed import**. If the job needs another batch, select
   **Resume apply** until complete. Existing staged product details may be
   replaced by the reviewed changes.
6. Open **Products**, select each staged listing (the **Staged** tab lists them), then **Edit product**, check its
   details and select **Available for publication**. Prepare a revision, then
   separately approve it. The [products guide](PRODUCTS.md) covers publication;
   matching SKUs must exist and be active in Pier.

If you leave before completion, return to **Move in → History**, select
**Refresh journal**, then **View** the job. **Resume apply from retained source**
uses its saved CSV and reviewed fingerprint. Inspect any reported conflict before
starting another import.

To undo, view the job and inspect **Job journal**, **Source custody** and **Undo
report**. Select **Review undo**, then **Undo import** in the confirmation dialog.
Use **Resume undo** if more work remains. New jobs reverse untouched products
while keeping products changed by native edits, publication or orders.
**Product undo outcomes** names each kept/reversed SKU and protecting order.
Older v1 jobs retain their original strict behavior: a conflict stops the whole
undo. Existing jobs remain readable and resumable after an upgrade. Undo keeps
the journal and retained source; it is not customer erasure.

## BigCommerce Products CSV

In BigCommerce, go to **Products → Export**, start the export and download the
CSV. For stores using the Legacy experience, choose **Bulk Edit** and keep
product options enabled so Stall can identify products with variants or rules.
Upload the original UTF-8 file to **Shop desk → Move in**. Stall detects the
format from its headers. Leave the optional namespace blank for
`bigcommerce-products`, or keep the same namespace when resuming. The limit is
200 CSV records and 256 KiB. For larger stores, export product selections in
separate files so related rows stay together.

Run a dry run, review the changes, explicitly exclude the listed CSV rows and
apply. Eligible products are single-SKU physical listings with a positive base
USD price. Stall uses the export ID as source evidence and the SKU as the Pier
reference, converts the price to cents and strips description HTML. Duplicate
product IDs or SKUs, variants and their parent products, rules, digital products,
and image or video rows are reported by line. Other fields such as dates,
categories, stock, sale prices, publication and media URLs stay in the retained
CSV. To publish, first confirm the base price and active Pier SKU, then use the
usual product approval. **History** can resume or undo the import. Uploading
the same file in the same namespace returns its existing job.

See the [Modern export instructions](https://support.bigcommerce.com/s/article/Modern-to-Modern-Product-Transfer?language=en_US)
and [Legacy Bulk Edit instructions](https://support.bigcommerce.com/s/article/Updating-via-Import?language=en_US).
Sample files are available for [Modern](../fixtures/bigcommerce-products.csv)
and [Legacy](../fixtures/bigcommerce-bulk-edit.csv) exports.

## Import Shopify product redirects

1. Publish the destination products in Stall. Copy their current storefront
   paths, such as `/shop/stoneware-mug`. A Shopify destination like
   `/products/stoneware-mug` resolves when the published Stall handle matches
   it. The six-column product import keeps the original Shopify handle in the
   journal. Check the published URL because Stall can derive a different handle
   from the SKU.
2. In **Shop desk → Move in → Import Shopify redirects**, choose a UTF-8 Shopify
   redirect file with the exact columns `Redirect from` and `Redirect to`.
   Each file can hold up to 200 redirects and use up to 256 KiB.
3. Select **Preview redirects**. Check the original values and the published
   Stall URLs. Correct rejected rows and preview again, or check **Skip the
   rejected rows and apply the valid redirects** to exclude those rows.
4. Select **Apply reviewed redirects**. Open an accepted old path on the Stall
   storefront to check that it goes directly to the product. Reapplying the
   same mappings reports them as already applied.

The same file format takes any old shop's paths. A Squarespace product address,
`/<store page>/p/<slug>`, needs no redirect when the published Stall handle is
the same slug. When it differs, add a row such as
`/shop/p/old-mug,/shop/stoneware-mug`.

Use local URL paths without query strings or fragments. The import supports
published products, published collections and the whole shop as destinations.
External URLs, redirect chains, and redirects to content pages are reported in
preview. Stall stores the normalized old path and the destination product ID. A later change to the
product handle updates where the old path leads. The owner can download the
mappings from Business exports or include them in an installation archive.

## Prepare the supported CSV

Shopify documents product CSVs, their columns, decimal prices and legacy-column
compatibility in [Using CSV files to import and export products](https://help.shopify.com/en/manual/products/import-export/using-csv).
The legacy headers used here are also listed in Shopify's
[CSV import troubleshooting guide](https://help.shopify.com/en/manual/products/import-export/common-import-issues).
This kit accepts the six legacy headers below, optionally followed by `Stall Details`. It does not implement every
Shopify import feature or accept arbitrary full exports. Prepare a private copy
with only these supported columns; do not replace your original Shopify export.

```csv
Handle,Title,Body (HTML),Variant SKU,Variant Price,Published
stoneware-mug,Stoneware mug,"<p>A handmade mug, glazed in blue.</p>",MUG-BLUE,24.50,TRUE
```

A two-product example is in [fixtures/shopify-products.csv](../fixtures/shopify-products.csv).
Use UTF-8, comma separators and these exact case-sensitive headers in this order.
An optional UTF-8 BOM, LF or CRLF, quoted commas, escaped double quotes and quoted
multiline descriptions are supported. Empty lines are ignored. Limits are 256 KiB
and 200 product rows per import, including rejected value rows.

| Column | Mapping and restrictions |
| --- | --- |
| Handle | Required unique Shopify handle, at most 160 characters; letters, digits and dashes. Retained as source evidence; not used as the destination ID. |
| Title | Required trimmed product name, at most 160 characters. |
| Body (HTML) | Description, up to 4,000 characters. Formatting is stripped to plain text; source HTML remains in the retained CSV. Scripts/styles are removed; common entities are decoded. HTML is never executed. May be empty. |
| Variant SKU | Required unique stable SKU, at most 100 characters; letters, digits, dot, underscore, colon and dash. Becomes both the Stall product ID and Pier SKU reference. |
| Variant Price | Positive decimal in the installation's currency, at most two decimal places, no symbols, exponent or thousands separators. Converted exactly to integer cents, up to 1,000,000.00 (the native product limit). Zero-price products are outside this kit. |
| Published | Required TRUE or FALSE, case-insensitive. Both become `active:false`. |

One row, one distinct handle and one distinct SKU are supported. Repeated SKUs,
multiple variants for a handle, image continuation rows, unknown columns and
blank required cells are rejected. Value errors name their physical CSV line
(including blank lines and multiline fields) in preview; an explicitly excluded
row remains in custody and makes no product change. Structural ambiguity refuses
the entire source. Resolve variants in your source copy rather
than allowing this kit to guess a combination. Currency conversion is not
performed; check the installation currency before review.


### Optional Stall Details extension

Append a seventh header, `Stall Details`, to import the optional facts already
supported by the [product editor](PRODUCTS.md#optional-product-details). This is
Stall's extension, not a Shopify export column. Each cell is a complete JSON
object using `costCents`, `weightGrams`, `dimensionsMm` (`length`, `width`, `height`),
`taxCategory`, `hsCode`, `countryOfOrigin` and `customFields`. Custom fields have
`key`, `label`, `type` (`text`, `number` or `boolean`) and a matching `value`.
Unknown keys, invalid units/types and duplicate custom-field keys are rejected
at their physical CSV row before any change. Tax categories and format-checked
HS/origin facts do not claim tax or customs verification.

For example, the JSON object `{"costCents":735,"weightGrams":350}` is written as
this CSV cell (including the surrounding quotes):

```csv
"{""costCents"":735,""weightGrams"":350}"
```

The extended object **replaces all optional details**, including pending native
facts, after exact reviewed apply. A literal `{}` clears the details; a blank
cell is invalid. Review the full current/pending before-image and planned values.
A six-column CSV still refuses products with current or pending optional details
instead of silently dropping them. The staged bulk grid retains the same refusal.
Published and ordered products remain protected for both CSV forms.

New jobs use mapping v4. Older v1/v2/v3 jobs keep their retained mapping, source,
fingerprint and resume/undo semantics. Original source, row outcomes, business
CSV/JSON exports and installation archives preserve the supported facts.

## API reference: review, apply and publish

1. A signed-in owner or admin, or their current Stall agent credential, submits
   `{csv, namespace?}` to `POST /api/stall/imports/preview`. Namespace defaults to
   `shopify-products` for Shopify or `bigcommerce-products` for BigCommerce. Use a
   stable export-source label.
   Preview changes no data. Review every mapped product and warning.
2. A human owner or admin submits the same CSV and namespace with the preview's
   exact `fingerprint` to `POST /api/stall/imports/apply`. Agents cannot apply or
   undo. If preview contains rejected entries, include `excludedRows:[...]`
   listing exactly their physical CSV row numbers. Missing, extra or duplicate
   exclusions are refused. All-invalid plans are refused even with exclusions.
   Source bytes, mapping and complete existing product before-images bind
   that fingerprint. A stale review fails; preview and review again.
3. Apply processes bounded batches of up to ten source records, including excluded rows. While the returned job
   is `applying`, repeat the same apply request with the original fingerprint and exclusions.
   A replay resumes the same journal job instead of duplicating products.
4. All results are unpublished drafts, including rows whose Published value was
   TRUE. Confirm each SKU exists and is valid in Pier, then use Stall's separate
   human product approval flow. Import does not create stock or publish listings.

The destination row is `st_products(id=sku,value_json,revision)`. Its imported JSON
is `{sku,name,description,unitCents,active:false}`, with optional validated `details` when the extended column is present. Updating a reviewed
existing draft replaces its listing metadata; the journal retains the complete
original draft. Published products and any SKU referenced by an existing order
are refused. Concurrent edits, including same-revision edits, are fenced in the
native SQL transaction. Live operator role, version, session expiry/revocation or
agent grant expiry are checked within Base's reads and writes.

## Journal and undo

`GET /api/stall/imports` returns `{jobs:[...]}`. Each job includes `id`, `state`,
`checkpoint`, `total`, `fingerprint` and `error`. `GET /api/stall/imports/:id`
returns `{job,originals,undoReport,rejectedRows}` with the exact retained CSV bytes.
Each rejected row has its physical `row`, source identity and `reason`. Preview
returns `{plan,fingerprint,counts,diagnostics}`; plan entries expose mapped effects
and before-images. Keep source files free of personal data: this kit is only for
public product metadata and has no customer-erasure custody.

A human owner or admin can `POST /api/stall/imports/:id/undo` with an empty JSON
object. Repeat while `state` is `undoing`. Undo deletes a newly imported draft or
restores an existing draft only while it still matches this import's attributed
after-image. Current v2/v3/v4 jobs retain changed or dependent rows while reversing
untouched rows. The report names each SKU, its disposition/reason, observed and
expected revisions/content, and protecting order/publication references. Every
observation and dependency set is fenced in the undo transaction. A repeated undo
observes the same final dispositions. Source checkpoints include rejected rows;
undo reports count only product effects. The seed returns all reports within its
200-row source bound.

Legacy v1 jobs keep strict undo: a native edit, publication or order reference
stops the whole reversal. No upgrade silently relabels those jobs or changes
their retained mapping/fingerprint. The journal and original bytes remain
available after either form of undo.

Publication and undo are separate human decisions. An agent can prepare and
review a move-in, but cannot grant itself either decision.


## Move in from Squarespace Commerce

In Squarespace, open **Products → Physical → Export all**, or select a group of
products and click **Export**. Upload the original Products CSV in Stall under
**Shop desk → Move in**, then select **Run dry run**. Stall recognizes the
Squarespace headers and uses `squarespace-products` as the default namespace.
Confirm the source store used your shop's currency. The CSV has no currency column. Keep each
file within 200 data rows and 256 KiB by exporting selected products in
groups when needed. [Squarespace
export instructions](https://support.squarespace.com/hc/en-us/articles/360000694948-Export-products-to-a-csv)

Stall stages single-SKU physical products with their title, plain-text description
and USD price. An active sale becomes the draft price, with the regular price
retained in the CSV. The preview names populated columns kept only in the
original, including source IDs, URLs, image links, visibility, categories,
measurements and stock when present. It identifies unsupported variants,
services, duplicate identities, invalid values and protected Stall listings by
CSV line. Review the drafts and acknowledge the excluded rows before applying.
When the matching SKUs exist in Pier, open the staged products in **Products**,
prepare a revision with **Available for publication** checked, and approve it.
Stall requires a positive price. [Example export](../fixtures/squarespace-products.csv)

Uploading the same file with the same namespace reopens its job in **History**.
History shows the coverage report and excluded rows. Use **Resume apply from
retained source** for pending batches or **Review undo** to reverse untouched
changes. Undo keeps later edits and published products, plus products needed
by orders, collections or shipping assignments. The API uses the same preview
and apply endpoints above. On replay, preview also returns `existingJob`.
If a later edit blocks resume, review undo for the job and start a dry run
with a new source namespace. The new preview reflects the current catalog.

The source export omits additional product information, reviews, featured
images, image alt text and variant images. To bring variants, photos, customers,
orders and stock too, use the next section instead.

## Move a whole Squarespace shop

An agent can do the preparation and the checks from exported files. Each upload
and approval is made by a signed-in owner or administrator.
[examples/squarespace-move-in](../examples/squarespace-move-in/README.md) names
the three exports and the files made from them.

1. **Decide what moves.** Goods that are sent in a parcel fit. A class, course
   or appointment does not: it has a date and a limit on places, and Stall keeps
   neither. Leave those in Squarespace, or in a booking service. While Squarespace
   still sells them, keep paying for its plan. A download can be sold here, but
   Squarespace leaves downloads out of its export, so add it by hand.
2. **Mend the source.** Give every product and option its own SKU in Squarespace.
   Two products must not share one.
3. **Export and prepare.** Run `prepare.mjs` and check its totals: orders and
   paid money in the export equal history, open orders, orders that finish in
   Squarespace and orders without an email address.
4. **Stock.** Import the `pier-*.csv` files through Pier's reviewed import.
   Squarespace takes a unit off Stock when an order is paid. Opening stock is that
   figure plus the units in the orders that move, so what can be sold stays the
   same. Count anything marked Unlimited by hand. The export has no cost, so
   stock opens at no cost.
5. **Products.** Upload `products-for-stall.csv` to **Shop desk → Move in**,
   preview, copy the photos, preview again and apply. The file uses Shopify's
   column layout, so the review calls it a Shopify file. Visible products with
   stock items in Pier are published; hidden ones arrive as drafts.
6. **Shipping and codes.** Neither is in an export. Set each up by hand.
7. **People.** On the **Customers** page choose `customers-N.json` in **Import
   customers**, `consent-N.json` in **Import marketing choices** and
   `history-N.json` in **Import historical orders**. Every no comes along.
   `yes-to-confirm-N.json` lists each yes with the date and place Squarespace
   noted: the owner decides whether that is proof, and only then imports it the
   same way. A yes without a date is in `report.json` and stays out.
8. **Cut over.** Close the goods pages in Squarespace, export once more and
   prepare again. Read the notes in `open-orders.json`: when one says the order is
   a present, add `"giftReceipt": true` inside its `movedFrom`, so that its
   packing slip shows no prices. Move the file in **Open orders**. From then on
   send those orders only from Stall. Point the domain last.

A product keeps its slug, so `/<store page>/p/<slug>` leads to the same product
here once the domain points to Stall. If classes stay in Squarespace, give that
site its own address, such as `classes.` in front of your domain, first.

These finish in Squarespace: classes and downloads, orders that mix them with
goods, pickups, partly refunded orders, orders to a country the shop does not
deliver to, and orders with an item without its own SKU. Import each as history
when it has settled. Refund a moved order in Squarespace, where it was paid, and
record that refund in Stall.

These stay behind: gift cards and what is still owed on them, weights (the
export does not name their unit), phone numbers, saved addresses, pages, posts,
forms, reviews and mail campaigns. Keep the Squarespace site until the last
order there has settled and no gift card is owed.

## Complete native catalog files

From **Move in**, choose **Export native catalog CSV**. This downloads current
product and collection records with the headers `Kind,ID,Value`. Each `Value`
cell is a complete JSON object; standard CSV quoting doubles embedded quotes.
The importer accepts at most 200 records and 256 KiB per file. Use an
installation archive to move a larger catalog intact. Original files and
rejected physical row numbers remain in the same import journal as Shopify jobs.

A `product` row's ID equals its `sku`. Its value includes `sku`, `name`,
`description` (plain text), `unitCents` (USD integer cents), `stockMode` (`pier`),
`publication` (`draft`, `published`, `scheduled` or `archived`), optional
`publishAt` for a scheduled product, and complete optional `details`.
Details use the native product editor's fields, including option definitions,
variant SKUs and prices, tax category, weight in grams, dimensions in
millimeters, HS code, country of origin and typed custom fields. Empty details
clear them. Only the existing Pier-tracked mode is available; the file never
changes stock quantities. Other stock modes and quantity changes remain the
stock clauses' work. Tax categories and customs values are merchant facts,
not provider tax calculation or customs verification.

The CSV contains current listing records and media IDs. Use an installation
archive to carry pending revisions, original approvals and media files. A
native CSV import of a listing whose media is absent reports that missing
reference during review.

A `collection` row's ID equals its `handle`. Its value is the native collection
record: `handle`, `title`, `description`, `kind` (`manual` or `rule`), `published`,
optional `sort`, and either `skus` or `match` and `rules`. Manual membership lists
product IDs, including products in the same file. Rule-based collections use
the existing category, tag, title, attribute and price rules. Product and
collection identities must be unique. Existing shipping-profile assignments
stay in the independent reviewed shipping-assignment grid and catalog CSV;
these edits preserve them.

Run a dry run and inspect the complete before-images and effects. Native
catalog publication is an explicit human approval in **Apply reviewed import**:
every live variant must currently exist and be active in Pier, and native
handle, SKU, price and media checks still apply. Draft, scheduled and archived
states remain private under their ordinary listing rules. The native format
can update an already published or ordered product; orders keep their purchased
snapshots. Unlike Shopify's six-column mapping, native descriptions stay literal
plain text and native records replace any pending revision too.

For the API, send the returned `reviewedAt` with the exact `fingerprint`, CSV,
namespace and rejected-row exclusions on the first apply. The reviewed time,
current actor, complete catalog before-images and source bind the review.
A stale review cannot write. Apply processes at most ten source records per
request. Resume with the original file and fingerprint, or use **Resume apply
from retained source** after leaving the form. Every resume checks current
local authority and current listing and stock validity; restored sessions and
credentials grant nothing. Completed replay returns the original job.

Native undo restores complete before-images for untouched records and names
records kept because of later edits, purchases or retained collection
references. A purchased variant protects its whole product. Undo never changes
an order, reservation or provider ledger. Complete files, business exports,
installation archives, original source custody and the journal preserve the
supported facts; original source bytes are distinct from the current catalog
download.


Native catalog jobs keep an independent, portable journal. A fresh reviewed
native file may update an earlier import after a native edit; its before-image
includes that edit, so undo restores it. Each publication batch records its
native changes and checkpoint in one transaction. The existing Shopify import
ownership and protected-undo rules remain unchanged.
