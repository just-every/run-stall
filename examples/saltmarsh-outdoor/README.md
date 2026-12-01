# Saltmarsh Outdoor Co.

Saltmarsh is a fictional online outdoor retailer with a four-person warehouse
in Biddeford, Maine. It ships paddle and trail gear and uses an afternoon
carrier pickup. Rowan handles picking and packing and has a **Fulfillment**
shop role.

## Try the adaptation

Start at the repository root. Apply [branding.patch](branding.patch) to a shop
worktree so the seed checkout keeps its generic storefront.

```sh
git worktree add -b saltmarsh-shop ../saltmarsh-shop HEAD
cd ../saltmarsh-shop
git apply --index examples/saltmarsh-outdoor/branding.patch
node scripts/edition-authoring/cli.mjs lock
git add sources.lock.json
node scripts/edition-authoring/cli.mjs check
git commit -m "Brand the Saltmarsh storefront [skip ci]"
rer dev
```

Open the private local owner link and finish setup. The patch sets the name
and base accent via `src/branding.json` and changes the Lobby copy in
`src/identity.ts`. It edits storefront component, title and CSS source because
this seed version hard-codes those parts. Open `/shop` and `/order` to see the
name and pine-green accent. The shop introduction says where orders are packed.

[shop.json](shop.json) contains synthetic inputs using Stall's current product
and workflow schemas. It is a recipe, with no setup-time side effects.

1. Connect a test Pier shop with a sellable `SM-DRY-12` SKU, three units in a
   bin and an existing shop customer. In **Products**, prepare the dry bag
   at $34. Under **Shop listing: handle, categories, attributes and prices**,
   set **Categories** to **Coastal paddling**. Review and publish the exact
   revision. The category appears in the storefront filter and
   `/shop?q=Coastal+paddling` finds the dry bag. Prepare a new draft with
   **Cold-water paddling** and leave it pending. The storefront still uses the
   approved category. CSV holds the two values in the `details` cells. Business
   JSON holds them at `products[].value.details.categories` and
   `products[].value.draft.details.categories`.
2. Set **Business time zone** to **America/New_York** and
   [invite and grant Rowan Fulfillment](../../docs/STAFF-PERMISSIONS.md).
   In **Settings → Workflows and follow-up**, save **Replenish dry bags before
   the afternoon pick** with trigger **Low stock**, SKU `SM-DRY-12`,
   threshold **4**, action **Internal task**, due in **90** minutes, and Rowan
   as assignee. This makes the replenishment threshold and turnaround explicit
   for the afternoon warehouse run. Dry-run it, activate it, then run active
   workflows. In Rowan's separate session, open **Follow-up tasks**, check
   the named task and mark it complete. Check that **Products** and **Business
   exports** are unavailable, including HTTP 403 on the export endpoint.
3. [Collect both data downloads](../../docs/BACKUP-RESTORE.md) and record the
   shop commit. Restore the archive into a fresh worktree of that commit.
   Compare the products, draft, time zone and completed task with the source.
   The destination owns its own account and active staff grants. The restored
   rule requires local activation and keeps its historical assignee ID. After
   a new invitation and grant, use `workflow.save` with the restored rule's
   ID, revision and value, replacing `assigneeId` with the new member's ID.
   Review the updated rule before activating it. Earlier tasks keep their
   original assignee and disposition.
4. [Rehearse a release upgrade](../../docs/UPGRADING.md) on the restored copy.
   To simulate a release locally, make a commit from the unbranded seed
   revision with a new migration and a change to the shop introduction in
   `src/stall/ui/shop.tsx`. The new migration should merge cleanly and the
   introduction should conflict with the patch. Resolve the copy, regenerate
   the lock and run setup on the restored installation at the merged commit.
   Compare the category, pending draft and workflow history again.

Run `node --test tests/api/lifecycle.test.mjs` from the installed checkout for
an automated proof of the catalog, search, exports, staff and archive steps.
It uses synthetic Pier stock and Stall's real API and D1 paths.
