# Harbour & Vine

Harbour & Vine is an invented Melbourne wine bar and bottle shop with 18 staff
across Carlton and Northcote. Carlton handles the online order queue for both
sites. Customers browse by wine style. The duty lead reviews paid bottle orders
still awaiting fulfillment after 24 hours.

This is a local adaptation rehearsal that keeps Stall's default US market. To
sell in Australian dollars, [set the shop's market](../../docs/EXTEND-YOUR-SHOP.md#set-the-currency-and-delivery-countries)
before publishing. Use synthetic stock and orders for the example. GST,
alcohol-sale requirements and live provider operation are outside it.

## Apply the storefront

From a clean Stall checkout, before the first setup:

```sh
cp examples/harbour-and-vine/branding.json src/branding.json
rer dev
```

Open the private owner entry and finish setup. Open `/shop` to see **Harbour &
Vine**, the plum accent and **Find your next bottle.** Check the name in the
Lobby, on the bottle page, in order help and in the shop desk. The name also
appears in order confirmations when mail is configured. Commit your branding
file in your shop's own branch so it can be restored and upgraded with the data.

## Prepare a bottle and find it by style

With test stock for `HV-GR-750` in Pier, prepare the draft in **Products** with
the values in [product.json](product.json). Open **Shop listing: handle,
categories, attributes and prices** and enter **Skin-contact white** in
**Categories (comma separated)**. Under **Optional product details**, add the
text custom field `closure` with label **Bottle closure** and value **Screw
cap**. The price is 28.00 USD in the rehearsal. Review the fields in the
prepared revision, then approve publication.

1. In `/shop`, search for **skin-contact white** and use the category filter.
2. Search for **screw cap**, then open **Good Rise 2025**. Verify the category
   above the title and the custom field on the product page.
3. As owner, download **Products** in **Settings → Business exports**. Read
   `details.categories` from the JSON in the `details` cell. In **All business
   records (JSON)** inspect `products[].value.details.categories` and
   `products[].value.details.customFields`.

The [adaptation guide](../../docs/EXTEND-YOUR-SHOP.md#carry-a-catalog-value-through-the-shop)
documents the built-in category extension and each stage.

## Route the next shift's follow-up

In **Settings**, save **Australia/Melbourne** as the **Shop time zone**.
Invite an active account for the Carlton duty lead and give it the
**Fulfillment** role. For a local rehearsal, the owner can be the assignee.

Under **Workflows and follow-up**, choose **Overdue fulfillment** and use the
values in [workflow.json](workflow.json). Set **Overdue after elapsed hours**
to **24**, **Due after matching (minutes)** to **120**, **Action** to
**Internal task**, and **Hold staff alerts during quiet hours** to
**22:00–10:00**. Select **Dry-run rule**, review the match explanation, then
save the draft and activate it. Run the workflows to check the result. A
paid, unfulfilled order more than 24 hours old will create one task for the
duty lead. Outside quiet hours the task is dispatched when the scan sees it.
The scanner leaves approval and commerce to staff.

## Rehearse recovery

Follow [Backup and restore](../../docs/BACKUP-RESTORE.md#rehearse-a-restore-and-upgrade).
Compare the bottle category, **Australia/Melbourne** and the saved 24-hour
rule in the restored shop. The rule should show **Local activation required**.
Recreate the duty lead's grant, change the responsible staff on the restored
rule and review the matches before activating it. Leave live providers
disconnected throughout the rehearsal.

From the seed root, `node --test tests/api/harbour-adaptation.test.mjs`
exercises these records using a local Worker and synthetic stock requests.
