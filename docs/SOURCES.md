# Source and boundaries

Stall was generated and assembled from the committed `runeditrun/base` foundation at `ada9f574d8a7247edc3a1180b593ad182b1fbb37`, then converted with Base's package-mode exporter. The initial CLI pin was `@runeditrun/rer` 0.2.34. The current pin is in `package.json`. The copied runtime, auth, mail, import-kit and D1 transport remain MIT source. `composition.lock.json` records foundation origins.

Copied and adapted sources, never edited in place:

- [Barrow](https://github.com/just-every/run-barrow/tree/695819a29c7ff7add8572982007b75e6702963ed): `src/barrow/orders.ts`, `pier.ts` and `access.ts` for Pier-owned reservations, durable order revisions and live authorization; its import adapters for native targets, before-images, journal and undo.
- [Pier](https://github.com/just-every/run-pier/tree/28000f30f84309ef7536ed5b0eaf206b35f60f43): catalogue and decimal quantity interpretation, native reservation shape and order/dispatch commands. Stock and reservation policy continue to execute in Pier.
- [Pane](https://github.com/just-every/run-pane/tree/39eee85064598e72caadfaeded0cff6302d0ce83): public-page shell and the separation of public forms from the owner desk adapted to a React shop page. React escapes listing text. Stall owns its checkout page; Pane remains separately deployable.
- Current Satchel, Barrow and Lanyard mains supplied the worked package-mode launch, deploy, auth and portability conventions.

Stripe Checkout, signed webhooks, approval drafts and the retail product mapping are Stall's new integration. External calls are isolated; tests fake only those network edges. No demo provider or pretend stock runs in the application.

Stall owns `agent-surface.json` and `src/stall/agent-{authority,publication,storefront,operations,refunds,work}.ts`. The pinned door supplies signed Business identity, consent, policy, approvals and replay. Native writes check that decision against the paired Business and current authority at commit. Product preparation and publication audits use the resulting record revision. Person preparation, description refresh and delegated terms have distinct provenance. A delegated terms audit binds the exact saved listing to the preparer, sponsor and consent. Older unlinked drafts still support person approval.

The shared door limits a signed access credential to 900 seconds in `src/modules/agent-door/credentials.ts` and retains call replay for 30 days in `src/modules/agent-door/erasure.ts`. Obtain fresh access under current consent. Reconcile native records before repeating old work. In `src/modules/agent-door/policy/decide.ts`, policy matches classes, seed, specialist, agent, counterparty and direction. There is no individual tool selector. Use distinct grants for each kind of work. Finer review rules within one class and counterparty would require a shared policy change.

Stall uses the native theme revisions, collection records, shipment journal, return events and refund drafts. The original buyer notice distinguishes requests promising personal review. No migration or new provider is required. For rollback pause the door, reconcile pending attempts with the original reference, retain the database and return to the prior Worker. Old tools cannot publish a delegated terms draft. Keep existing receipts and review pending work before resuming. `tests/agent-sales.test.mjs` exercises the emitted Worker with synthetic orders and an isolated stock endpoint.

`base-copies.json` tracks source that Stall still uses byte for byte.
Stall's `.github/workflows/run-demo.yml` was adapted from Base's
`export/run-demo.yml` at `4280971d7c0295b8a88c3e1179048efcbbe14f30`
to trigger on published releases. The nightly workflow derives from Base’s `export/verify-nightly.yml`
at that same revision. Stall adapts them to its test budget and scheduled
verification. The edition lock tracks these local files. Run `node node_modules/@runeditrun/rer/edition-authoring/cli.mjs verify-base --offline`
to check the remaining exact copies against their recorded hashes.
