# Adapt Stall for your shop

Start from your own checkout and follow [From clone to app](../README.md#from-clone-to-app). The [Saltmarsh Outdoor Co. example](../examples/saltmarsh-outdoor/README.md) shows a complete adaptation that leaves the shipped Stall defaults in place.

## Brand the storefront

Set `name` and `primaryColor` in `src/branding.json` before running `rer dev` on a fresh checkout. Setup uses these values as defaults. Set the optional `storefront.heading` and `storefront.description` for the main `/shop` page. A collection keeps its own heading and description. See the [example JSON](../examples/saltmarsh-outdoor/branding.json) for the file shape.

The name appears in the shop and order-help header and browser titles. The six-digit hex colour sets the accent on buttons, focus and other elements in the storefront and shop desk. Choose a colour with at least 4.5:1 contrast against white for the button text. Setup preserves storefront copy when it saves the name and colour. Commit your branding file when maintaining your installation separately.

## Add a product fact or category

On the shop desk, open **Products → Prepare a product → Optional product details → Add custom field**. Agree on a stable field key and readable label for the catalog. Add the field to each applicable product, then prepare and approve the revision. Use **Shop listing → Categories** for a value shoppers should filter by or use in a collection rule.

- Staff can find custom fields by label or value in the **Products** search and read them in the selected product's current or prepared details.
- Approved custom fields appear on the `/shop` product cards and product pages. Storefront search and suggestions match their labels and values. Prepared fields are visible to staff until approved.
- The owner can open **Settings → Business exports → Products** or **All business records (JSON)**. The CSV `details` cell is JSON. In the records JSON, read `products[].value.details.customFields` for the current facts and `products[].value.draft.details.customFields` for a prepared edit.
- To move current catalog records to another shop, use **Move in → Export native catalog CSV** and review the destination’s [import dry run](MOVE-IN.md#complete-native-catalog-files). Use an [installation archive](BACKUP-RESTORE.md) to restore pending revisions, shipping profiles and media files along with catalog records.

An unpublished product can be prepared and exported locally without provider accounts. Publication and a storefront search result require a sellable listing with a matching active SKU in Pier. See [product preparation](PRODUCTS.md) and [stock and payments setup](CONNECTIONS.md).

## Set the default shipping rule

Every unassigned product uses **Shipping → Profiles → General**. Edit that profile to set the services, rates and pickup or delivery options for your warehouse. Prices entered in the desk are in dollars. Prices in command payloads are in integer cents. Profiles are saved by a signed-in owner or administrator. A change invalidates an outstanding quote, and orders already placed keep the recorded charge. See the [shipping profiles guide](SHIPPING.md).

## Verify your changes

From the checkout with the pinned tools available, stop dev and run these quick checks:

```sh
rer dev --stop
rer check --profile first-party
pnpm typecheck
pnpm exec node --test tests/api/adaptation.test.mjs
```

The adaptation tests check field preparation, publication, catalog search and suggestions, CSV and JSON downloads, catalog import, archive restore and shipping quotes. They run Stall and D1 with a test stock provider at the network boundary. Run `SEED_VERIFY_SHARD=runtime rer verify` to build and verify the emitted Worker, including the storefront's browser hydration. Use `rer verify` for the broader suite. Its real Pier integration checks out the pinned `just-every/run-pier` source when `PIER_SOURCE` is unset.
