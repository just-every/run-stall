# Returns, exchanges and cancellations

Customers ask for a cancellation, a return or a size or variant exchange from their order page. The owner publishes the policy, the shop explains each decision, and the customer reads the explanation and progress. Nothing here refunds, cancels, restocks or ships by itself.

## The policy

Settings → Return policy holds one policy: the return window in days after dispatch, the required condition, a return fee shown to shoppers, who pays return shipping and the address to send returns to, final-sale SKUs and whether exchanges are offered. The email that accepts a return repeats the line on return shipping, so put the address in it. Only a native owner or administrator changes it, against its current revision. `GET /api/stall/return-policy` shows it to anyone. Until it is published, shoppers cannot request returns or exchanges. Cancellation before fulfillment starts needs no policy. The fee is information: it is applied only when staff record the refund through the order.

## What a customer can request

A signed-in account (the verified native email) or a private order link opens one paid order. A shopper without an account opens **Order help** (`/order`) and enters the email they ordered with: `POST /api/stall/guest-order/mail` takes `{email}` and mails that mailbox a private link to each of its five newest paid orders. Every address gets the same answer. A link works for seven days and replaces the order's earlier link; a second request within ten minutes sends nothing new, and an order has at most three of these mails in 24 hours. The last link stays in use. `GET /api/stall/returns/eligibility?orderId=` returns the policy, whether cancellation is still possible and, for each purchased line, how many units can still be requested, the rule that refuses it (final sale, the window that ended on a date, not yet shipped, already requested or refunded) and, when exchanges are offered, the in-stock variants of the same product. A private link passes its token in the `X-Stall-Order-Token` header.

`POST /api/stall/returns/requests` takes `{orderId,kind,lines,note}`. Kinds are `cancellation` (whole order, only before fulfillment starts), `return` and `exchange` (each line has a SKU, quantity, reason and, for an exchange, the replacement SKU). The server checks every line again. A repeated request for the same order, kind and lines returns the same case until the shop answers it. After a refusal the customer can ask again for the same goods, which opens a new case. Another customer's order or link answers not found. A return or exchange may carry up to three photos (PNG, JPEG or WebP, 700 KB each). `POST /api/stall/returns/attachments?orderId=` takes the image bytes, checks them against the declared type and holds them privately; the request then names their IDs. `GET /api/stall/returns/attachments/{id}` answers only the order's own customer, a private link for that order or a native owner or administrator, and nobody else (not found). Unattached uploads expire after a day. The first return or cancellation of an order also writes the existing intake record, so a configured workflow rule still creates its task.

## The decision

`/app#requests` lists every case, newest decision needed first, whether or not a workflow rule exists. Owners and administrators can decide each case. A paired shop may explicitly delegate acceptance of routine fit and change-of-mind returns through [signed MCP](agents.md#fulfillment-and-returns). Leave cases promised a personal review, notes, photos, exceptions, cancellations, exchanges and all refusals to a person. The agent cannot change the policy or attest to receipt or condition. Each decision needs an explanation the customer reads. Accepting a cancellation, a return or a refusal records the decision and moves no goods or money. An accepted return or exchange [mails the customer once](ORDERS.md#mail-about-refunds-cancellations-and-returns); a cancellation does so when its refund went through. An accepted cancellation also stops every new shipment, batch, replacement and pickup in Stall. Stall checks Pier for a parcel first and refuses the acceptance if one has left. Accepting an exchange sets the replacement aside under one deterministic Pier reservation, checked against current stock; if stock is gone the acceptance is refused and the case can be refused with an explanation. A replacement is not shipped, priced or charged by this step, and a price difference is settled by staff separately. On an order with calculated sales tax, the replacement must have the same Stripe tax code. Otherwise refuse the exchange, refund the return and let the customer order again. A price difference you give back is [goodwill with its tax share](SALES-TAX.md#refunds-and-changes).

## A request sent by message

With `returns:request`, a signed Business agent can record a cancellation or return that a customer asked for in a support message, under the same rules as the order page. The case says that the shop's agent recorded it. It decides nothing. See [Answer a customer's order question](agents.md#answer-a-customers-order-question).

## Cancel from the shop

An owner or administrator can cancel a paid, unsent order from its panel under **More actions → Cancel this order**. It records an accepted cancellation with the shop's reason and drafts the whole refund in one step. The case says the shop opened it. If the customer already asked to cancel, their request is accepted instead. If Stripe refuses or fails that refund, cancel again to draft a replacement. See [Cancel an order you cannot send](ORDERS.md#cancel-an-order-you-cannot-send).

## Refund a cancellation

On an accepted cancellation in `/app#requests`, prepare the refund, then review and approve it on the order. It returns the whole payment, including shipping and tax, and Stripe Tax takes back the tax it recorded. While an order's tax is [still open](SALES-TAX.md#after-payment), Stall refuses this refund. Stall checks Pier again at both steps and refuses the refund if goods have left; use a return or refund the items instead. Pier v0.1.11 or later gets the order's stock back when the cancellation is accepted. [The order says](ORDERS.md#cancel-an-order-you-cannot-send) if a person has to release it there. A payment that is already partly refunded cannot use this refund and needs its remainder settled by a person. If you already refunded the customer in Stripe itself, [record that refund](ORDERS.md#settle-a-refund-made-in-stripe) instead.

## Inspection and refund

On an accepted return in `/app#requests`, enter the quantity received, condition and disposition for each group of units and choose for each group whether to refund it. The form saves only when every group has all three answers. The owner or administrator records one final inspection per case. For a case with an existing receipt, match its recorded quantities. Dispositions are recorded for staff to carry out in their stock system.

Prepare the return refund on the same case, then open the order and review and approve the draft. Stall calculates the original paid item value and allocated tax using only the approved units. Once the refund succeeded, Stripe Tax takes back that tax. Published return fees and shipping adjustments require separate handling. For a pending refund, return to the order and reconcile the original operation. If Stripe reports that the refund failed or was canceled, prepare a replacement from the case and approve it separately. Stall retains the earlier attempt and shows the confirmed amount on the shopper’s case after Stripe confirms it or after authorized staff record a refund of a staff-paid order.

With `returns:prepare`, an agent can draft the first refund from the recorded inspection or an accepted cancellation. It cannot supply amounts, replace any draft, retry a prior refund or approve payment.

Preparing a return refund in the desk replaces any unapproved standalone refund draft on the order. A pending refund or an open draft linked to a return case must be handled first.

## Progress and custody

The customer's account and private order page show each case with its timeline, the explained decision, receipt and inspection dates, any replacement reservation and the confirmed linked refund. Staff identities and inspection details stay in the staff view. Cases, decisions, inspection and refund records and photo details are exported with the business (photo bytes travel only in the archive). Erasure removes cases, decisions and photos.
