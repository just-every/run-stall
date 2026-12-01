# Adapt Stall to a shop

Start by choosing which changes belong in source and which belong to the shop's
data. Keep source changes in the shop's own Git history. Configure products,
catalog categories, business time and workflows through the desk so they
travel with the installation archive. [Harbour & Vine](../examples/harbour-and-vine/README.md)
shows both using a local wine-shop rehearsal.

## Set the customer-facing identity

Set name and accent in `src/branding.json` before setup. The Lobby and auth
surfaces use that identity. For storefront changes in this revision, review
the shared shop header, route titles, shop intro, theme styles and order
confirmation together. The Harbour & Vine example keeps those source changes in
one [patch](../examples/harbour-and-vine/storefront.patch) and lists where to
verify them. If you edit the Lobby purpose in `src/identity.ts`, keep the
`{deployment}` placeholder. The run-site build requires it. Save the actual source revision with every installation backup.

## Carry a catalog value through the shop

| Use | Editor | Shop listing | Shop search | Business export |
| --- | --- | --- | --- | --- |
| Group shoppers can browse, such as wine style | Shop listing → Categories | Category above the product title | Category words match search and appear in the category filter | `details.categories` |
| Named characteristic shoppers can filter, such as material | Shop listing → Attributes | Attribute on the product page | Attribute name and value match search and appear in filters | `details.attributes` |
| Additional public fact, such as capacity | Optional product details → Custom fields | Field label and value on the listing | Use a category or attribute when shoppers must search or filter by the value | `details.customFields` |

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

Under **Settings → Shipping profiles**, configure the **General** profile for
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
