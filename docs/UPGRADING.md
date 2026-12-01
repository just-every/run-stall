# Upgrade an adapted Stall shop

Use a reviewed seed release commit and test it with your shop's source and data
before changing the running installation. Record the exact upstream commit
your shop began from, the last upstream commit merged, and the exact shop
commit that produced each backup. Record these IDs with the backup or in the
shop's maintenance log.

## Merge the release in a rehearsal branch

These commands assume the shop was created by cloning Stall, so both histories
share commits. Use `origin` for your shop and add the Stall repository as
`upstream` once. Replace `NEXT_TAG` with the published release tag you reviewed.

```sh
git remote add upstream https://github.com/just-every/run-stall.git
git fetch --no-tags upstream "refs/tags/NEXT_TAG:refs/tags/NEXT_TAG"
shop_commit=$(git rev-parse HEAD)
release_commit=$(git rev-parse 'NEXT_TAG^{commit}')
git merge-base "$shop_commit" "$release_commit"
git worktree add -b shop-upgrade ../stall-upgrade "$shop_commit"
cd ../stall-upgrade
git merge --no-ff --no-commit "$release_commit"
```

Confirm the merge base belongs to the expected Stall history. An installation
made from a source snapshot may have no shared Git history. Use the upstream
revision in `rer-upstream.json`, if present, as the old baseline. Compare the
old and new upstream commits in a separate Stall clone and port the reviewed
changes into a shop branch. Keep the shop's installation identity and commit
the new upstream SHA alongside that port.

- Shop settings and catalog content live in data. They produce no Git conflict,
  but still need a migration and behavior check.
- Independent shop files normally merge cleanly. Edits to shared storefront
  copy and styling can overlap seed changes. Use `git diff --name-only
  --diff-filter=U` to list unresolved files. Review both sides and preserve the
  shop wording and branding alongside any upstream fixes.
- Review changes to `package.json`, `pnpm-lock.yaml`, `rer-project.json` and
  `migrations/core/` together. Keep applied SQL files byte-for-byte. If a
  migration filename collides with one already applied in the shop, stop and
  reconcile the two histories in a forward migration plan before running
  setup. Keep deployment IDs and bindings tied to your installation. Compare
  `migrations/core/` against the saved shop commit to identify every changed
  migration before running setup.
- Resolve and stage source, take either side for any conflict in the generated
  `sources.lock.json`, then regenerate the edition source lock with
  `node scripts/edition-authoring/cli.mjs lock` and run the same command with
  `check`. If the contract changed, regenerate its views using the commands
  in [AGENTS.md](../AGENTS.md) before locking. Review the staged diff, then
  stage the regenerated lock and commit the merge.

## Exercise the merged code on restored shop data

1. Pause writes and scheduled work and take a private [installation
   archive](BACKUP-RESTORE.md) with the source revision recorded. Keep the
   source and configuration available for recovery. If using the local CLI,
   stop both dev and preview first.
2. Make a fresh worktree at the **shop commit that exported the archive**,
   separate from the merge worktree. Run
   `git worktree add --detach ../stall-restore SHOP_COMMIT` with the recorded
   SHA. Follow the [CLI restore steps](BACKUP-RESTORE.md#local-command-line-backup-and-restore)
   there. Choose a local rehearsal owner and an unused port, and confirm the
   records are present. Keep live providers disconnected.
3. Stop dev in the restored worktree. Run `git switch --detach MERGE_COMMIT`
   there using the merge SHA. The database stays in the same worktree. Run
   `rer install` and `rer setup` to apply forward migrations using the saved
   rehearsal owner and origin. Run setup explicitly because `rer dev` skips
   setup on an established installation. Then start `rer dev` and check the
   upgraded data. Compare the migration log with the new files you reviewed
   and run `git status --short` to catch any tracked configuration changes
   made by setup.
4. Compare the restored and upgraded shop's records and check customer pages,
   current and pending product revisions, search, and your team's workflows.
   Establish local staff access and review workflow activation before testing
   with a narrower session. Run touched tests and `rer verify` (see
   [verification](../README.md#development-and-verification)) after stopping
   dev. Keep the pre-upgrade archive until you have verified recovery.
5. Repeat the tested upgrade procedure against the intended installation
   during a write pause. For recovery after a failed migration, use the exact
   pre-upgrade source and pre-upgrade archive in empty resources. Restoring
   that snapshot loses subsequent writes, so keep the write pause through
   validation and routing. Reconnect only one active shop to payment and
   inventory providers.
