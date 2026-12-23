# Backup, restore and customer details

Stall archives contain business records and customer information. Store them privately. Products, orders, recorded approvals, provider references, import custody and product reviews with their moderation state travel with an archive. Authentication records, sessions, sign-in links, agent credentials and private configuration do not. A destination keeps its own owner and authentication records. For a customized shop, keep the source revision and private configuration alongside its data backup. See [Rehearse a restore and upgrade](#rehearse-a-restore-and-upgrade).

## Download a backup from the desk

1. Sign in as the owner and open **Shop desk → Settings → Your installation, your data**.
2. Select **Prepare export download**. The page counts the parts until the archive is ready. If it stops with an error, select **Continue preparing export**.
3. Select **Download archive** and keep the downloaded `stall.rer` in private storage. Use dated filenames when keeping multiple backups.

Take another backup after changes you need to preserve. An archive does not back up the separate data held by Stripe or Pier.

## Restore through the desk

Use an untouched installation. Restore checks the full business-data inventory, including settings and audit history. Even a business export writes an audit entry, so wait until after the restore to download one from the destination.

An archive created before parcel claims were added can restore when its
migration history matches the receiving build. Its orders and shipments are
restored, and the new claims table starts empty.

1. Sign in as the destination's owner and open **Settings → Your installation, your data → Restore an archive into this empty installation**.
2. Select **Choose archive** and open your complete archive.
3. Expand **Review archive manifest**. Check its source and contents, then tick **I have reviewed this archive and confirm restoring it into this empty installation.**
4. Select **Restore reviewed archive**. Wait for the restored notice and review the records.
5. Configure provider secrets separately and sign in as needed. Check **Connections** before taking orders.

For existing orders, retain the original Pier origin and Stripe account. Use one active shop against those providers; a second live copy can act on the same payments or stock. A restore does not transfer provider accounts or their credentials.

## Back up a hosted shop before an update

Do this before each update of a deployed shop. Pause agents and pick a quiet
moment first.

1. **The archive.** [Download it from the desk](#download-a-backup-from-the-desk).
   It works on a hosted shop as well, and is the one to restore into another
   installation.
2. **The quick way back.** Note the restore point that this prints:

   ```sh
   npx wrangler d1 time-travel info stall-production-db
   ```

   `npx wrangler d1 time-travel restore stall-production-db --bookmark=BOOKMARK`
   puts the same database back to that moment, and every order since then is
   gone from it. A restore point lasts some days. It is not a copy to keep.
3. **A copy of the whole database.** Run it from the checkout with the Cloudflare
   credentials that deployed the shop, and use the day for `DATE`:

   ```sh
   umask 077
   mkdir -p exports
   npx wrangler d1 export stall-production-db --remote --output exports/DATE.sql
   ```

   The shop answers nothing while the export runs, so checkouts fail until it is
   done.

`rer deploy` names the database `stall-ENVIRONMENT-db`, and the environment is
`production` unless you chose another. `npx wrangler d1 list` shows the name. The
company's agent may run these commands itself, on the company's own Cloudflare
account and on managed hosting.

Keep the download link and the file private. The file holds customers' addresses,
sign-in sessions and the sealed Pier and Stripe credentials. Stall uses no object
storage: photos and download files are in the database. The secrets are not in it.
Keep `SESSION_SECRET` and `INSTALLATION_KEY` with the other settings you deployed
with, usually in `.rer/deploy/production.secrets.env`. Without them the saved
connections cannot be opened.

Put the file back into an **empty** database only, never over one that holds data:

```sh
npx wrangler d1 create stall-restored-db
npx wrangler d1 execute stall-restored-db --remote --file exports/DATE.sql
```

Compare the number of orders and customers before a shop uses it. The export and
the way back into an empty database were tried with a local copy, which came back
complete. They have not been tried on a hosted shop.

## Local command-line backup and restore

From your checkout, stop the app before a local CLI transfer:

```sh
rer dev --stop
umask 077
mkdir -p exports
rer export --output exports/stall.rer
```

If preview is running, stop it with `rer preview --stop` too. Move the archive to private backup storage outside the checkout. The local `exports/` directory is ignored by Git. See [Run locally](../RUN-LOCALLY.md) for supported export paths.

To restore into a fresh checkout of the same revision, before entering shop data:

```sh
rer install
rer import --input /private/path/stall.rer --yes
rer setup
rer dev
```

Use setup's prompt to establish the destination owner and configuration. Re-enter provider credentials separately; they are excluded from the archive. Open the private `RER_OPEN` link and complete owner setup when required. These CLI transfers operate on local installation data only. For a deployed shop see [Back up a hosted shop before an update](#back-up-a-hosted-shop-before-an-update).

`rer reset --yes` destroys the local installation and settings. Restore needs an empty destination, but using a fresh checkout avoids resetting your working shop. Read the exact reset inventory and save any needed archive before choosing a reset.

## Rehearse a restore and upgrade

Keep these together as a recovery set:

- **Source:** the exact Git commit and any separately applied brand, theme or
  copy changes. Commit those changes in your shop's private repository or save
  the patch privately. An archive cannot recreate source changes.
- **Data:** the installation archive, plus the latest trusted erasure journal
  if you may need to restore an older archive. Use [business exports](BUSINESS-EXPORTS.md)
  to inspect and compare records in CSV or JSON. Only an installation archive
  can be passed to `rer import`.
- **Access:** the owner mailbox and private installation and provider
  configuration from your secret store. Record which staff roles and workflow
  assignees to recreate. Staff grants and workflow activation are local.
  Workflow rule definitions, task history and the shop time zone travel.

1. Pause writes and scheduled work while taking the archive and reference
   business export. For a local archive, stop development and preview first.
   Preserve the source commit and existing migration filenames and bytes.
2. In a separate checkout of the saved source, restore before changing shop
   settings or downloading business exports. Leave provider credentials unset
   during the rehearsal. Apply the same branding before starting the destination.
   Check Products, Shop time zone and Workflows, and compare relevant records
   with the source export. Use test providers to check public catalog behavior.
3. In that rehearsal checkout, integrate the new seed revision with your
   customization. Keep the restored local state and apply the new revision's
   dependencies and forward migrations with `rer install` and `rer setup`
   using the same rehearsal owner and origin. Start it with `rer dev` and
   repeat your checks. Resolve any source conflicts and failed migrations here
   before updating the working shop.
4. Keep the pre-upgrade archive and its source revision until you have checked
   a new archive from the upgraded shop. If you need to recover, restore the
   prior archive into the saved prior revision. A newer revision can refuse
   an older archive when schema or data migrations differ. When this happens,
   restore with the matching revision and then apply the upgrade to that data.

Restore deliberately leaves workflows without local activation authority.
Recreate any required accounts and grants, [review responsibility and activate
the rules again](WORKFLOWS.md#restore-and-reassign-a-rule) when ready. Keep the
rehearsal disconnected from live stock and payment accounts.

## Erase a customer's details

As owner, open **Settings → Erase customer details**, enter **Customer email** and select **Review customer erasure**. Review the mailbox, type `ERASE` and select **Permanently erase customer details**.

This removes the customer's name, email, delivery address, order note and checkout request identifiers from matching Stall orders, and their basket, saved addresses, reviews, uploaded files, return requests and contact messages. An agent's request about them that still waits for a yes is closed, and what it carried is removed. The text of staff notes on their orders goes too. Each sale stays with its items, dates, amounts and tax, but without a name. Paid orders must be shipped or canceled, and pending provider work resolved first. A card checkout the customer left unpaid blocks erasure until Stripe reports it expired, about 35 minutes after the customer went to pay. An unpaid bank transfer order blocks it until [the shop closes the order](ORDERS.md#bank-transfer-checkout). Erasure cannot be undone.

Stripe, Pier, sign-in identity and previously downloaded archives are separate custody. When Pier reads this shop as a sales channel, its order record keeps the email that was on the order, and Pier cannot erase that record yet. Tell a customer who asks. Handle these records separately, and protect or retire old backups. Take a new archive after erasure so you retain the current erasure journal.

When restoring an older backup with the CLI, provide a trusted later archive that includes the erasure journal:

```sh
rer import --input /private/path/older.rer --journal /private/path/after-erasure.rer --yes
```

A destination or later journal that knows about the erasure refuses an older conflicting archive. An offline old copy cannot discover later erasures by itself. The desk restore form has no separate journal selector; use the CLI when you need to supply a later journal.
