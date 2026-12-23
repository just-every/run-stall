# Agent commands, approvals and recovery

Use `POST /api/stall/commands` with JSON `{ "type": "…", "payload": { … } }`. Human requests use their native session cookie and this installation's `Origin`. Personal agent requests use `Authorization: Bearer …` with the owner's preparation credential stored privately. Every handler checks current role/session or grant; changing an operator's role or revoking its grant removes authority.

| Command | Payload | Effect |
| --- | --- | --- |
| `product.prepare` | `sku,name,description,unitCents,active,revision?,details?,publishAt?,archived?` | Prepare listing metadata/price in integer cents of the shop's currency. Omit `revision` only for a new SKU. For one that exists, send its current `revision` from `products` in `GET /api/stall/state`; without it the call answers 409 `CHANGED`. Omitted details stay as they are. |
| `product.approve` | `sku,revision` | Person publishes the exact prepared revision after Pier validation. |
| `collection.save` / `collection.delete` | `handle,title,description,kind:"manual"\|"rule",skus` or `match,rules`, `published?,sort?,revision?` | Person saves or removes a hand-picked or rule-based collection (revision-checked). |
| `menu.save` | `name:"main"\|"footer",items,revision?` | Person saves a menu of up to twelve items, one sub-level. |
| `search.synonyms` | `groups:[[term,…],…],revision?` | Person replaces the synonym groups. |
| `search.pin` | `pins:[{query,pinned,boosted}],revision?` | Person replaces the pinned and boosted products for searches. |
| `shipment.prepare` | `orderId,revision,reference,lines?:[{sku,quantity}],tracking?:{trackingCode,trackingUrl?}` | Check Pier's existing dispatches, then prepare a parcel from the paid order's reserved quantities. `tracking` goes to the customer in one email once the approved parcel is dispatched, unless Pier supplies its own. Omit lines to prepare the whole order before any parcel has shipped. |
| `shipment.approve` | `orderId,revision` | Person approves the exact parcel quantities and reference against the original Pier reservation. Replaying the approved revision observes the same dispatch. |
| `substitution.propose` | `orderId,revision` | Propose published, same-price replacements from live Pier stock for a paid order with zero original units reserved. |
| `substitution.approve` | `orderId,revision,offerId` | Authorized staff approves the exact proposal for the shopper's private order page. |
| `return.inspect` | `caseId,revision,groups:[{sku,quantity,condition,disposition,approved}]` | Owner or administrator records one receipt and inspection for an accepted return. Condition is `resellable` or `damaged`, disposition is `restock`, `quarantine` or `dispose`, and `approved` is a boolean indicating whether the units qualify for refund. Repeat the same inspection to retrieve it. |
| `refund.prepare` | `orderId,revision,lines:[{sku,quantity}],reason` | Prepare an exact partial refund, bounded by unrefunded paid quantities. |
| `refund.prepare` | `orderId,revision,caseId,reason,retryRefundId?` | Staff prepare a refund using the approved quantities from a return inspection. To replace a confirmed failed or canceled refund, pass that refund’s ID and the current order revision. Repeat either request to retrieve the existing result. |
| `refund.approve` | `orderId,revision,refundId?` | Person approves the amount and lines, then requests the Stripe refund once or records the refund of a staff-paid sale without a processor call. |
| `refund.prepare` | `orderId,revision,kind:"goodwill",cause?:"lost_parcel",amountCents,reason` | Prepare a refund of an amount on a sent order. `cause` marks it as a lost parcel in the order and the sales export. |
| `refund.record` | `orderId,revision,reason` | Owner or administrator records the refunds that were made in Stripe itself. Stall reads them from Stripe and moves no money. A whole refund of an order that was never sent closes it as canceled. |
| `order.cancel` | `orderId,revision,reason` | Owner or administrator cancels a paid order that has not been sent and has no refund. The customer reads the reason, nothing ships, and the whole refund is drafted for `refund.approve`. Repeat it after Stripe refused or failed that refund to draft a replacement. |
| `shop.configure` | `timeZone` | Person saves a canonical IANA time zone for business displays; timestamp fields remain UTC. |
| `order.mail.send` | `orderId,revision,notice:"confirmation"\|"pickup"\|"tracking"\|"refund"\|"cancellation"\|"return",dispatchId?,noticeId?` | Person sends one order mail that is known not to have gone out: the tracking mail of a parcel an agent sent, the mail about a return an agent accepted (`noticeId` is the entry's `id` in `customerNotices`), the shipping reference of a parcel a person sent and Pier has no tracking for, or a mail the managed relay refused for a reason the owner has since cleared. A mail that went out, or may have, is refused. |
| `order.mail.rule` | `on` | Owner or administrator says once whether Stall sends the mails about parcels agents send and returns agents accept by itself. `false` takes it back. Mails that already wait stay with a person. |
| `order.assign` | `orderId,revision,assigneeId` | Person assigns active staff, or passes null to unassign. Responsibility is revision-checked and grants no access; history is retained. |
| `order.address.correct` | `orderId,revision,name,line1,line2?,city` | Person corrects the recipient, street and city of a paid order before any parcel leaves. State, postal code and country stay; an order with calculated sales tax is refused. A note keeps the earlier address. |
| `order.note.add` | `orderId,revision,text` | Signed-in owner/admin appends an attributable internal note (up to 2,000 characters). |
| `order.note.redact` | `orderId,revision,noteId,reason` | Owner replaces note text and records redaction attribution/reason. |
| `order.tag.add` / `order.tag.remove` | `orderId,revision,tag` | Signed-in owner/admin adds/removes an internal plain-text tag (up to 50 tags, 40 characters each). |
| `order.manual` | `idempotencyKey,customerEmail,name,address,lines,expectedTotalCents,amountCents,method,receivedOn,reference?` | Owner/admin records an already-paid sale, delivered in a country the shop ships to, at current published prices and configured shipping, then reserves in Pier. Amounts are equal integer cents; method is cash/check/bank_transfer/other; received date is a shop-zone date no later than today. Retain the UUIDv4 on retry. No provider-verified payment, message or tax calculation. |
| `payment.bank-transfer.configure` | `revision,enabled,instructions` | The owner can offer bank transfer in the native storefront. Read the current revision from state and give plain-text instructions when enabling it. |
| `order.bank-transfer.receive` | `orderId,revision,amountCents,receivedOn,reference?` | An authorized finance staff member, owner or admin records receipt of the exact total, in the order's currency, on an existing order. Replay the same receipt or send only `orderId,revision` from the current paid order to recover the original Pier reservation. |
| `order.bank-transfer.close` | `orderId,revision` | The same people stop waiting for a transfer that did not come. The order closes without a payment and gives back its promotion use. A receipt can still be recorded later. |
| `order.reconcile` | `orderId` | Person resumes or refreshes the same payment, reservation, shipping or refund effect. |
| `customer.erase` | `email,confirm:"ERASE"` | Owner erases shipped customers' contact details and fences earlier backups. |

A product with sizes is one `product.prepare` whose `details` name the options and one variant per size. Each variant SKU must be an item in Pier. Leave `unitCents` out of a variant to use the product's price, and `costCents` or `weightGrams` out to use the product's own:

```json
{"type":"product.prepare","payload":{"sku":"TEE","name":"Workshop tee","description":"Organic cotton.","unitCents":4200,"active":true,
 "details":{"handle":"workshop-tee","categories":["Wear"],"options":[{"name":"Size","values":["S","M"]}],
  "variants":[{"sku":"TEE-S","options":{"Size":"S"},"costCents":1400,"weightGrams":180},
   {"sku":"TEE-M","options":{"Size":"M"},"costCents":1450,"weightGrams":190,"unitCents":4400}]}}}
```

`GET /api/stall/state` lists each product by `id`, which is its SKU. A new draft without `publishAt` keeps the date an earlier draft set. Send `"publishAt": null` to publish on approval.

To invite an administrator or member, a signed-in owner posts `/auth/invite` with `{email,displayName,role:"admin"}` or `role:"member"`, the native session and same-origin header. The recipient confirms the one-time email link. `GET /auth/operators` lists current operators; `/auth/operator/status` and `/auth/operator/role` change access and invalidate old sessions.

Read current revisions with `GET /api/stall/state`. A stale revision is refused. Agent state and draft responses exclude internal notes/tags; staff payments are omitted from the provider-payment projection. Search/history require a human owner/admin. Agent keys can prepare drafts only; they cannot approve or call reconciliation, erasure, exports, restores, grants or import application. `POST /api/stall/agent-token` grants a preparation key to the signed-in owner. The optional `expiresInDays` is a positive whole number and defaults to seven. Existing expiries stay fixed. `"reports": true` also lets the key read the [sales report and today's work list](agents.md) on `/mcp`; it adds no write. The [signed Business tools](agents.md) use separate grants on `/mcp`. Only a person can issue or revoke personal credentials. Use `POST /api/stall/agent-token/revoke` to revoke the owner's grants. Tokens are returned once and should never enter source, logs or tickets.

State reads refresh actual Pier dispatches for paid, linked orders. `shipment.dispatches` preserves the references, quantities, times, tracking and delivery states Pier supplies, along with any matching Stall approval. A partial dispatch leaves the order open for another parcel. An active parcel records its own `draft` or `pending` shipment status while earlier dispatches stay visible. All purchased quantities must have dispatched before the order becomes `shipped`. `shipmentSync.checkedAt` records a successful check. `shipmentSync.error` names a failed check while leaving recorded orders available. Reconcile performs the same readback before resuming pending work.

Public shop doors: `GET /api/stall/discover` (browse and search with `q`, `collection`, `category`, `tag`, `attr.<name>`, `option.<name>`, `min`, `max`, `available=1`, `sort`, `page`; `report=1` counts one search), `GET /api/stall/discover/suggest?q=`, `GET /api/stall/menus`, `GET /api/stall/media/<id>` and `POST /api/stall/personalization/upload`. Staff doors: `POST /api/stall/media` (raw file body), `GET /api/stall/uploads/<id>`, `GET /api/stall/packing-slip?orderId=` and `GET /api/stall/search-report`.

Checkout is a separate public door: `GET /api/stall/catalogue` returns active listings with Pier-observed availability. `POST /api/stall/checkout` takes `{customerEmail,lines:[{sku,quantity}],idempotencyKey}`. Generate one random UUIDv4 per customer checkout attempt and retain it for retries of that same cart. The server calculates prices; client-supplied totals do not decide payment. It returns Stripe's hosted URL.

The shopper uses their verified native session and same-origin header to post `{offerId}` to `/api/stall/account/orders/<orderId>/substitution`. Stall checks current stock and price before recording acceptance and its linked replacement shipment draft. Repeating the same acceptance returns the accepted order. The draft awaits staff fulfillment and stock reservation.

If a provider times out, keep the same order, shipment or refund. Reconcile or repeat its same approval instead of creating another financial action. Pending effects retain their idempotency identity. Never retry a Checkout/refund POST beyond Stripe's idempotency retention horizon without resolving it in Stripe; the application refuses an unsafe late retry. A failed webhook returns a failure for provider redelivery. Check the order history and provider dashboard before making a new action. Shipping/refund approvals remain recorded even while the external request needs recovery.

A shortfall is an explicit paid order needing stock attention. Receive or reallocate stock in Pier, then reconcile. A refund adjusts money only. Packing is represented by the prepared shipping reference; approval records the dispatch. Carrier bookings, rates, tax calculation and automatic physical return processing are outside this release.
