# Source and boundaries

Stall was generated and assembled from the committed `runeditrun/base` foundation at `ada9f574d8a7247edc3a1180b593ad182b1fbb37`, then converted with Base's package-mode exporter. The exact published CLI pin is `@runeditrun/rer` 0.2.34. The copied runtime, auth, mail, import-kit and D1 transport remain MIT source. `composition.lock.json` records foundation origins.

Copied and adapted sources, never edited in place:

- [Barrow](https://github.com/just-every/run-barrow/tree/695819a29c7ff7add8572982007b75e6702963ed): `src/barrow/orders.ts`, `pier.ts` and `access.ts` for Pier-owned reservations, durable order revisions and live authorization; its import adapters for native targets, before-images, journal and undo.
- [Pier](https://github.com/just-every/run-pier/tree/28000f30f84309ef7536ed5b0eaf206b35f60f43): catalogue and decimal quantity interpretation, native reservation shape and order/dispatch commands. Stock and reservation policy continue to execute in Pier.
- [Pane](https://github.com/just-every/run-pane/tree/39eee85064598e72caadfaeded0cff6302d0ce83): public-page shell and the separation of public forms from the owner desk adapted to a React shop page. React escapes listing text. Stall owns its checkout page; Pane remains separately deployable.
- Current Satchel, Barrow and Lanyard mains supplied the worked package-mode launch, deploy, auth and portability conventions.

Stripe Checkout, signed webhooks, approval drafts and the retail product mapping are Stall's new integration. External calls are isolated; tests fake only those network edges. No demo provider or pretend stock runs in the application.

`base-copies.json` tracks source that Stall still uses byte for byte.
Stall's `.github/workflows/run-demo.yml` was adapted from Base's
`export/run-demo.yml` at `4280971d7c0295b8a88c3e1179048efcbbe14f30`
to trigger on published releases. The nightly workflow and its operator guide
derive from Base's `export/verify-nightly.yml` and `export/VERIFY-WORKFLOW.md`
at that same revision. Stall adapts them to its test budget and scheduled
verification. The edition lock tracks these local files. Run `node scripts/edition-authoring/cli.mjs verify-base --offline`
to check the remaining exact copies against their recorded hashes.
