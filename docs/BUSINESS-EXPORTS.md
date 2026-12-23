# Business exports

The human owner downloads `/api/stall/exports/{kind}` through Settings → Business exports or HTTP GET with their native session. `businessExport(db, kind)` produces local business records without
contacting Stripe, Pier or another service. The HTTP handler requires the human owner and rechecks current authority before releasing the download. These exports do not require a
provider account connection. Downloads contain personal and commercial data;
keep them private. Responses use `Cache-Control: no-store` and attachment names.
Each successful download records the owner, kind and time in Activity. This
retained audit history makes the installation nonempty for archive restoration;
restore into an untouched destination rather than replacing that history.

Supported kinds:

| Kind | Contents |
| --- | --- |
| `products` | Every product, including inactive products, with separate `current` and pending `draft` rows and their shared revision. Categories, attributes and custom fields are in the JSON `details` cell. |
| `customers` | Contact email and order history derived from locally retained, unerased orders; order IDs, first/last order time and recorded paid/refunded totals. |
| `contacts` | Everyone in the customer directory, with a marketing choice or with a balance, whether or not they bought here: name, tags, goodwill credit, gift balance, saved addresses and, for email and SMS, `yes`, `no` or `unknown` with the date and place of the answer. A refusal always wins. For a yes brought in with proof, that is the proof's own date and source. |
| `past-orders` | Orders that were closed in another shop and imported as history, with their original shop, number, time, address, lines, total, tax and refunds. They are not in `orders`. |
| `reviews` | Every review with its product, rating, text, reviewer, date, reply, whether shoppers see it (`shown`), and picture links. |
| `orders` | Every order, including incomplete checkouts, with retained delivery details and nested local payment, reservation, shipment and refund records. `status` is `canceled` for an order that was canceled and refunded before anything was sent. `stripeRefunds` lists refunds made in Stripe itself that nobody has recorded on the order. |
| `lines` | Every purchased line, its order ID, one-based line number, original SKU/name/description (when retained)/item ID, quantity and prices. |
| `payments` | Locally confirmed Stripe payments or explicitly staff-recorded payments, with source, method, received date, optional reference, recorded author and label. Stripe payments retain their session/intent references. Staff records have no processor reference. Store credit uses source `store_credit` and records `remainingCreditCents` on the original receipt. |
| `refunds` | Every refund including drafts, pending, failed and canceled attempts, with line quantities, refund kind, explicit tax treatment/accounting category and approval evidence. `returnCaseId` links inspection-based attempts to the case in `records`. Shipping and goodwill refunds have empty line arrays. Completed store credit refunds identify the original ledger source. A refund made in Stripe itself that nobody has recorded has its `stripeId` and a `label` that says so, and no `id`. `refusal` is Stripe's code for a failed refund. `failedAt` is the time Stall learned that a refund it had recorded as paid failed. |
| `shipments` | Every locally recorded draft or shipment, including observed partial dispatches and retained tracking. |
| `parcel-claims` | Each open or closed lost or damaged parcel claim, its order and dispatch, claim revision, staff assignment, evidence, carrier and insurance references, opening actor and time, and linked resolution with its decision, actor, time and reviewed revision. Dispatch and resolution are JSON cells. |
| `reconciliation` | Per-order local payment/refund totals and checkout, intent, reservation and shipment references/status. |
| `stripe-work` | Retained Stripe operation/order references, kind, claimed-write count, prepared/uncertain/response-observed status, timestamps, safe error code and observed provider ID. No intent hash or payload. |
| `pier-work` | Original command/order IDs and kind, Pier installation/customer, provider correlation, attempt count, status, timestamps, provider result and safe error code. No intent fingerprint, payload or credential. |
| `redirects` | Imported product redirects with the legacy `fromPath` and the Stall `productId`. Those mappings also appear under `redirects` in the JSON records and travel in the installation archive. |
| `records` | JSON containing all supported product and order commercial fields, current/pending product drafts, derived customers, reconciliation and commercial-only `stripeWork` attempt/observation history; order lines/payments/refunds/shipments are nested under each order. |

Complete JSON includes the same claim records under `parcelClaims`. Installation
archives restore claim fields and order audit history. Staff IDs remain historical
references. Reassign an open case to authorized staff at the receiving installation.
Customer erasure removes the affected claims, including evidence and references.
Order history retains the action, actor and time.

The `storefrontTheme` object in `records` contains the current `draftId` and
`publishedId`, with every retained revision's ID, theme fields and
`publishedAt` (UTC or null). The built-in Classic baseline has ID
`original`. Use the installation archive to restore the draft, published
selection and rollback history. Restore validates the theme fields and
revision links before applying the archive. Logo and hero image references
are stored as URLs. Seed assets ship with the application and external
images must remain available at their public HTTPS URLs.

In the all-records JSON, product details are at `products[].value.details`
and pending changes at `products[].value.draft.details`. The shop's IANA
zone is `timeZone` and saved workflow rules are `workflows.rules`.
Use an [installation archive](BACKUP-RESTORE.md) for restore.

## Leave for another service

Stall exports facts, not another service's import file. To take a shop elsewhere:

1. Download `products`, `contacts`, `past-orders`, `reviews`, `orders`, `lines`, `refunds`, `redirects` and the complete JSON (`records`). Take stock counts and stock history from Pier's own export.
2. Save every product photo from the open shop. The exports name photos and their order but do not contain the picture files.
3. Write down each readable promotion code. The complete JSON has the rules, dates and limits, but only a digest of the code.
4. Turn these into the file the other service reads. Money is in cents, and nested cells such as a product's options and variants in `details` are JSON.
5. Check the number of people, the yes and no answers and the order totals against the desk before you close anything. `goodwillCreditCents` and `giftBalanceCents` in `contacts` are money or favors you still owe: honor them in the other shop or pay them out.
6. Send news only to people marked `yes`, and take `contacts` again on the day you leave, because people can change their answer until then.
7. Payments and refunds stay in the shop's own Stripe account, so refund an order where it was paid. Customer sign-ins, open baskets and private order links end with Stall. Keep Stall reachable until the other shop has been checked.

There is no row limit or pagination truncation. Export reads all current product
and order rows using the store readers. It is a current local read, not a
transactionally frozen historical snapshot: concurrent edits can occur between
these reads. Large exports must fit the Worker's available memory/response
limits; failures are errors, never a deliberately shortened download. JSON uses
the `stall-business-export-v1` schema label and an export timestamp.

CSV is UTF-8, RFC 4180 quoting (all cells quoted, embedded quotes doubled), with
CRLF row endings and a header even when empty. Arrays and nested records occupy
JSON-encoded cells. Null/missing values become empty cells. Booleans are `true`
or `false`. All money columns ending in `Cents` contain integer cents; currency
is `usd` for current products; order records retain their original currency.
Customer totals group by email and original currency, never combine currencies.
No floating-point dollar conversion occurs. Stored times are emitted
as UTC ISO 8601; an invalid stored timestamp fails the export.

For spreadsheet safety, text beginning with `=`, `+`, `-` or `@` after leading
whitespace/control characters, or beginning with tab/CR/LF, gets a leading
apostrophe before CSV quoting. Text already beginning with an apostrophe gets
an additional apostrophe so a literal prefix is distinguishable. Numbers retain
their numeric representation. A raw CSV consumer sees the protective apostrophe;
remove exactly one only from cells covered by these rules when recovering raw
text. Spreadsheet import settings may display or preserve the apostrophe. JSON
preserves original text without spreadsheet escaping.

`customers` rows are derived contacts, not registered accounts or an independent
customer book; take `contacts` for the whole directory. No marketing consent or
lawful basis is inferred: a person without an answer is `unknown`. Erased contact
details are not reconstructed; their opaque order/financial history remains.
Customer paid totals include orders with local payment confirmation or a labelled staff record, and
refunded totals only succeeded refunds. Both include refunds made in Stripe itself,
recorded on the order or not. Reconciliation's `netRecordedCents` is
confirmed order money minus succeeded refunds; pending refunds are separate.
It is not provider settlement, fee, payout, bank or tax reconciliation.

The JSON whitelist includes retained shipping addresses, business/provider IDs,
product/refund/shipment approvals, reservation quantities and dispatch tracking.
Stripe work includes operation/order IDs, kind, status, claimed-write count, times, safe error code and observed provider ID. It excludes its internal commercial-intent hash. It excludes request digests, checkout idempotency keys and hosted checkout URLs,
authentication/session material, integration credentials, API keys, webhook
secrets, raw provider payloads, event digests, import journals and security audit
records. Reservation line fields are limited to ID, item ID, quantity, price,
reserved, canceled (`cancelled`) and dispatched quantities. New or unknown stored
fields are not automatically exported.

Complete business JSON also carries minimal return requests, received-goods
receipts, workflow shipment-draft receipts and free-shipping promotion rules
and allocations. These are current partial capabilities, not full return,
exchange or discount engines. Promotion codes/hashes, customer usage keys and
local activation authority are excluded from this download. Archives retain
business history with inert customer bindings and exclude local activation.
Gift-card sale and redemption and saved-report records remain absent. Complete JSON includes native consent records, the customer directory, historical order facts and mailbox-bound gift and goodwill ledger records.


`storefrontMessages` in the owner-only JSON contains the contact inbox records
within the 30-day retention window. Each record includes the message ID,
shopper email, optional order reference, message text, UTC receipt time, review
reason and recorded mail status. Installation archives preserve those records
and their original timestamps, omit the installation-specific network rate-limit
key, and restore them without sending mail. Erasure removes the local inbox
records for the shopper's email.

Provider
data not retained locally (including card details, fees, payouts, full provider
customer/stock/delivery history and settlement status) is excluded. Nothing is
fetched to fill gaps. This is a business-data download, not an installation
backup or an import/restore package; use installation portability for restoration.

Orders retain their original `shippingCents` (zero for historical orders without a charge). Current paid shipping is an owner-configured flat US charge passed to Stripe as a shipping option; it is separate from inventory lines. The Pier stock order contains merchandise only, so its channel payment evidence records the merchandise allocation of the verified Stripe charge, with the same intent reference. Stall retains the gross charge and shipping separately. This allocation is not processor settlement or a second payment.

`pier-work` exports the original command/order IDs, command kind, Pier installation/customer, commercial provider correlation, status, attempt count, UTC attempt/observation times, provider result ID and safe error code. Complete business JSON includes the same `pierWork` records. It excludes intent fingerprints, payloads and credentials. These are historical observations, not proof of delivery; older orders may predate the journal.

ORDER-001: orders include attributable staff assignment history (operator IDs,
actor and UTC time). Assignment carries no access authority, including after
transfer. The complete JSON also names the saved IANA business time zone;
timestamp fields remain UTC. Full archives preserve the preference and
assignments while the receiving installation keeps its own staff and permissions.

Product rows include a JSON `details` cell containing supported cost, gram weight,
millimeter dimensions, tax category, HS code, country of origin and typed custom
fields. JSON records carry the same object under each current/prepared value.
These are merchant facts with the editor's validation, not provider verification.
Purchased descriptions are retained for new checkouts; older orders may omit them.

ORDER-001: orders include internal notes with their authors/UTC times and redaction evidence, tags, channel, manual-payment facts and explicit `no_tax_recorded`. CSV nested cells and complete JSON retain them. Staff payments and refunds carry their unverified/recorded labels; a succeeded recorded refund is a staff record, not processor settlement. Customer erasure retains note ID/author/time with “Erased with customer contact”, drops redaction text/reasons and tags, and removes manual payment references. Archives preserve the same result.

ORDER-005: business JSON includes `orderDrafts` with the customer and delivery details, catalog and shipping snapshots, instructions, current invoice state and expiry, and the linked order ID when paid. Orders CSV and business JSON carry the order's draft ID. Installation archives retain draft and order records and clear invoice expiry and open state so staff must issue fresh links after restore. Signed invoice links are excluded from both downloads. Customer erasure removes the customer's drafts.

The complete JSON also carries risk rules/observations/reviewer decisions and alerts; headless customer/cart and minimal event/delivery history; and workflow rules, requests, tasks and alerts. It excludes native identity bindings, app credentials, endpoint consent/signing keys, checkout fingerprints and local scheduling grants. The archive retains those business records with inert restored customer/checkout links and no app or workflow activation authority. Customer erasure removes attributable carts/requests and stops open follow-up, including after restore. See [staff permissions](STAFF-PERMISSIONS.md), [risk review](RISK-REVIEW.md), [headless API](HEADLESS-API.md) and [workflows](WORKFLOWS.md).

Complete JSON includes `customerOrderHistory` and `customerBalances`, with source deduplication identity, exact USD financial facts, mailbox custody and customer-visible balance reasons. Customer erasure removes attributable history contact and tracking, mailbox balance custody and balance annotations; opaque financial facts and command tombstones remain. Public registration requests, rate limits and guest order link capabilities are excluded from archives and business exports. They carry no transferable business authority.
