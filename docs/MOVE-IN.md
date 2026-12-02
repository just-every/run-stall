# Move data into Stall

Stall accepts BigCommerce, Squarespace Commerce and WooCommerce product exports,
Shopify Products, Customers and Orders admin exports, and complete native catalog files.
Use **Edit complete catalog fields** in the bulk editor to change
existing products and collections together, or use the native file format.

## Move in from WooCommerce

In WordPress, open **Products → All Products → Export** and choose **Generate
CSV** with all columns and the default custom-meta setting. Upload the downloaded
`wc-product-export-….csv` directly to **Shop desk → Move in** as an owner or
administrator. Stall recognizes the English-language headers in the built-in
export. Use up to 200 rows and 256 KiB per file. [WooCommerce's export guide](https://woocommerce.com/document/product-csv-importer-exporter/#export)

Run a dry run, review the changes, explicitly exclude any rejected rows, and
select **Apply reviewed import**. Use **Resume apply** until complete. Stall
stages physical **simple** products with a positive USD **Regular price**, an
existing or planned Pier **SKU**, a **Name**, and a plain-text **Description**
(falling back to **Short description**). Product **ID** identifies the source row
in the preview and journal. Rows with missing SKUs, duplicate IDs or SKUs, and
unsupported types such as variable products and variations are reported by CSV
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

## Move in from Shopify

Export **Products**, **Customers** and **Orders** from Shopify admin as UTF-8
CSV. Keep the downloaded files private. An owner or administrator can hand the
original files to the script below. Each file has its own preview and receipt.
Create a [restore point](BACKUP-RESTORE.md) before applying to a populated shop.

- **Products** carries the Shopify handle, title, plain-text description,
  tags, category/type, SEO, archive status, variant options, SKUs and prices,
  and supported cost and weight fields. Variant and image continuation rows
  are grouped under their original handle. Existing Stall listings, duplicated
  SKUs and rows with incompatible product values are reported. The original
  product CSV stays in the reversible move-in journal. Active listings still
  need product approval against matching stock in Pier. Image URL references,
  rich formatting, inventory balances, and unsupported columns are reported.
- **Customers** carries profiles by Shopify ID when supplied, otherwise by
  mailbox, with name, tags, notes, US/CA default addresses, and email and SMS
  withdrawals. An imported withdrawal suppresses that channel. Email
  withdrawals also cancel pending cart reminders. The receipt identifies
  every affirmative choice that needs dated source evidence. An owner can
  use Stall’s existing consent import with that evidence. A current Stall choice or
  suppression takes precedence. Unidentified, duplicate, conflicting and
  erased customers are reported. WhatsApp, phone, tax exemptions and source
  totals are reported. Stall derives totals from orders. Import creates no
  sign-in, invitation, password, or message. Existing independently verified
  Stall sessions can immediately see their own imported history and preferences.
  Shopify credentials and account and staff access states are outside these CSVs.
- **Orders** groups additional line rows and carries original USD totals,
  discounts, dates and timezone offsets as UTC instants, financial and
  fulfillment status, and a compatible shipping address. Missing SKUs on
  retired lines stay blank. A matching verified account sees its orders.
  Unattached historical sales remain viewable in the owner's **Customers →
  Historical orders**. A source order refund is an aggregate amount and a
  complete fulfillment is a dated historical observation. Individual refunds,
  captured payments, shipment tracking and partial-fulfillment breakdowns
  need supplemental exports. Orders and refunds remain history and have no
  payment, stock, dispatch, or notification authority.

The Products CSV can also be uploaded in **Move in**. Run the script for all three files in the owner or administrator’s
own session. The private customer import and reviewed apply require this
role. Stall’s scoped agent credential cannot perform these writes. Supply a private mode-0600 JSON file containing the session's
`origin` and HTTP `cookie` for that same origin. Keep the `--source` value stable
for the Shopify shop. Use a single review file, then explicitly apply it. A
repeat preview of the same files shows already-carried records. A reviewed
product job can resume or undo through **Move in → History**. Customer and order
uploads keep only mapped business facts and use the installation restore point
for rollback. A failed later file leaves previously completed files in place.
The script writes a private receipt after each completed file. Before applying
Products, check the base currency in Shopify settings. The export has no base
currency column. Supply `--product-currency USD` only for a USD store.

```sh
node scripts/move-shopify.mjs --origin http://127.0.0.1:8787 \
  --session-file /private/stall-session.json --source my-shop.myshopify.com \
  --products products_export_1.csv --customers customers_export_1.csv \
  --orders orders_export_1.csv --output /private/shopify-review.json

node scripts/move-shopify.mjs --origin http://127.0.0.1:8787 \
  --session-file /private/stall-session.json --source my-shop.myshopify.com \
  --products products_export_1.csv --customers customers_export_1.csv \
  --product-currency USD --orders orders_export_1.csv --apply-reviewed /private/shopify-review.json \
  --output /private/shopify-receipt.json
```

Products accepts up to 2,000 CSV rows and 256 KiB. Customers accepts up to
10,000 rows and Orders up to 20,000 rows, each in a request of up to 12 MiB.
Customer and order routes are `POST /api/stall/customers/shopify/{customers,orders}/{preview,apply}`.
Pass `{csv,source}` to preview. Apply adds the returned `fingerprint` and
`confirmed:true` to acknowledge its dispositions. The response lists counts
and CSV line numbers with display-safe source IDs and reasons. See Shopify's
[product CSV](https://help.shopify.com/en/manual/products/import-export/using-csv),
[customer export](https://help.shopify.com/en/manual/customers/import-export-customers)
and [order export](https://help.shopify.com/en/manual/fulfillment/managing-orders/exporting-orders).

### Legacy six-column product files

The original reversible six-column listing import and its retained jobs are
available for sources prepared in the legacy format. Use these steps for that
format.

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

Use local URL paths without query strings or fragments. The import supports
published product destinations. External URLs, redirect chains, and redirects
to collections and content pages are reported in preview. Stall stores the
normalized old path and the destination product ID. A later change to the
product handle updates where the old path leads. The owner can download the
mappings from Business exports or include them in an installation archive.

## Prepare the supported CSV

Shopify documents product CSVs, their columns, decimal prices and legacy-column
compatibility in [Using CSV files to import and export products](https://help.shopify.com/en/manual/products/import-export/using-csv).
The legacy headers used here are also listed in Shopify's
[CSV import troubleshooting guide](https://help.shopify.com/en/manual/products/import-export/common-import-issues).
For a legacy file, use the six headers below, optionally followed by `Stall Details`. Full Shopify exports use the admin import above.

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
Confirm the source store used USD. The CSV has no currency column. Keep each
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
images, image alt text and variant images. Customer and order history, refunds,
content, redirects and a full cutover need separate migration work.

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
