# Stall: agent instructions

Stall is a Run Edit Run seed at just-every/run-stall with the run site run-stall.com.
Run commands from the seed root. Use the exact `@runeditrun/rer` version in
`package.json` for package-mode seeds. For example, run
`npx -y --cache .rer-home/npm @runeditrun/rer@PIN dev` with the recorded pin.

## Launch for review

Run `rer dev` for a local look. It sets up a fresh checkout on its own.
Share the ready address and keep `RER_OPEN`, a sign-in credential, private to
the owner. Stop with `rer dev --stop` before building or verifying.

## Set up for a company

Run `rer install`, then `rer setup --answers PATH --non-interactive` with
a private mode-0600 JSON file keyed by `rer-setup.json`. Use the company's
approved details and owner mailbox. Keep answers, credentials and sign-in
links out of Git and logs. Use `rer dev` to check setup and sign-in locally.
Follow [bring-it-up](https://github.com/runeditrun/agent-harness/blob/main/skills/bring-it-up/SKILL.md)
for handover and owner approvals.

## Change, deploy and prove

Read `CONTRACT.md` and the seed notes below. Change the UI, rules, schema or
infrastructure to meet the company’s requirements. Run typecheck, the affected
journeys and `rer build`. Use the owner-approved account and settings for
`rer deploy`. After an authorized deployment, run `rer smoke` against that
environment and check the declared job and its cleanup. Use synthetic records
and local mail sinks during development. The owner handles provider sign-in
and payments.

## Take an update

Follow [take-update](https://github.com/runeditrun/agent-harness/blob/main/skills/take-update/SKILL.md)
to merge the release tag and rehearse schema changes on restored data.
For a rer pin move, run `node /path/to/base/foundation/pin-move.mjs --to VERSION`
from the seed root. Review the reported migrations and run the door tests.
Regenerate the edition source lock after the last source or documentation change.

## Agent door and data

Keep the shared [agent door](https://github.com/runeditrun/base/blob/main/modules/agent-door/ADOPTING.md)
and its declared conformance journey current with the rer pin. Enforce live
authority, scoped grants and consent at the server. Require native human
approval when the door declares it. Preserve audit and erasure guarantees.

Keep applied migrations byte-for-byte and put schema changes in new numbered
files. Back up before destructive work and rehearse restore in an empty
destination. Use the product’s signed-in move-in flow to review and reconcile
incoming records. Keep exports private and follow
[backup-and-restore](https://github.com/runeditrun/agent-harness/blob/main/skills/backup-and-restore/SKILL.md).

<!-- The sections above are Base's, regenerated from Base's foundation/template/AGENTS.md. Everything below is this seed's own and is kept as it is. -->

## Stall setup and data

- In the private answers file, supply `company.name` and `OWNER_EMAIL`. Optional
  `company.products` entries take the exact Pier `sku`, `name`, `unitCents` in
  USD and optional `description`. Read `src/first-run.json` and `ONBOARDING.md`.
- Finish setup as the owner at `/setup`, then open `/app#products` for the first
  drafts or `/shop` for the storefront. Keep the exact SKU through approval.
- Keep the catalogue id `stall`, the deployment project `commerce/stall` and
  the `DB` binding stable across updates. Preserve company branding and first
  content when applying a release to a customized shop.
- Use native actor checks on every private handler. An agent prepares through
  the permitted draft flows. A human approves exact revisions before Stall
  publishes, moves stock or issues refunds. Pier owns stock and reservations.
  Stripe owns processor payments. Use network-edge fixtures for both.
- Use `agent-surface.json` and `docs/agents.md` for the MCP catalog scope.
  Regenerate the tool docs with `node scripts/agent-docs.mjs`.
- After an intentional contract edit, regenerate its views and commit
  `CONTRACT.md`, `ACCEPTANCE.md` and `docs/CLAIMS.md` together. Stage the final
  source changes and run `node scripts/edition-authoring/cli.mjs lock`.

Lander-Regenerate: node scripts/contract-docs.mjs write
