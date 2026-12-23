# Returns, exchanges and cancellations

Customers ask for a cancellation, a return or a size or variant exchange from their order page. The owner publishes the policy, the shop explains each decision, and the customer reads the explanation and progress. Nothing here refunds, cancels, restocks or ships by itself.

## The policy

Settings → Return policy holds one policy: the return window in days after dispatch, the required condition, a return fee shown to shoppers, who pays return shipping, final-sale SKUs and whether exchanges are offered. Only a native owner or administrator changes it, against its current revision. `GET /api/stall/return-policy` shows it to anyone. Until it is published, shoppers cannot request returns or exchanges. Cancellation before fulfillment starts needs no policy. The fee is information: it is applied only when staff record the refund through the order.

## What a customer can request

A signed-in account (the verified native email) or a private order link opens one paid order. `GET /api/stall/returns/eligibility?orderId=` returns the policy, whether cancellation is still possible and, for each purchased line, how many units can still be requested, the rule that refuses it (final sale, the window that ended on a date, not yet shipped, already requested or refunded) and, when exchanges are offered, the in-stock variants of the same product. A private link passes its token in the `X-Stall-Order-Token` header.

`POST /api/stall/returns/requests` takes `{orderId,kind,lines,note}`. Kinds are `cancellation` (whole order, only before fulfillment starts), `return` and `exchange` (each line has a SKU, quantity, reason and, for an exchange, the replacement SKU). The server checks every line again. A repeated request for the same order, kind and lines returns the same case. Another customer's order or link answers not found. A return or exchange may carry up to three photos (PNG, JPEG or WebP, 700 KB each). `POST /api/stall/returns/attachments?orderId=` takes the image bytes, checks them against the declared type and holds them privately; the request then names their IDs. `GET /api/stall/returns/attachments/{id}` answers only the order's own customer, a private link for that order or a native owner or administrator, and nobody else (not found). Unattached uploads expire after a day. The first return or cancellation of an order also writes the existing intake record, so a configured workflow rule still creates its task.

## The decision

`/app#requests` lists every case, newest decision needed first, whether or not a workflow rule exists. Owners and administrators can decide each case. A paired shop may explicitly delegate acceptance of routine fit and change-of-mind returns through [signed MCP](agents.md#fulfillment-and-returns). Leave cases promised a personal review, notes, photos, exceptions, cancellations, exchanges and all refusals to a person. The agent cannot change the policy or attest to receipt or condition. Each decision needs an explanation the customer reads. Accepting a cancellation, a return or a refusal records the decision and moves no goods, money or order state. An accepted cancellation also stops every new shipment, batch, replacement and pickup in Stall. Stall checks Pier for a parcel first and refuses the acceptance if one has left. Accepting an exchange sets the replacement aside under one deterministic Pier reservation, checked against current stock; if stock is gone the acceptance is refused and the case can be refused with an explanation. A replacement is not shipped, priced or charged by this step, and a price difference is settled by staff separately.

## A request sent by message

With `returns:request`, a signed Business agent can record a cancellation or return that a customer asked for in a support message, under the same rules as the order page. The case says that the shop's agent recorded it. It decides nothing. See [Answer a customer's order question](agents.md#answer-a-customers-order-question).

## Refund a cancellation

When the shop cannot send a paid order, for example because the last piece broke, an owner or administrator opens the order and chooses **More actions → Cancel this order and refund it**. The explanation appears on the customer's order page; Stall sends no email about it. This records the cancellation as the shop's own, accepts it and prepares the whole refund in one step. A person still reviews and approves the money.

On an accepted cancellation in `/app#requests`, prepare the refund, then review and approve it on the order. It returns the whole payment, including shipping and tax. Stall checks Pier again at both steps and refuses the refund if goods have left; use a return or refund the items instead. Stall cannot release the stock Pier still holds for the order, so release it in Pier before you approve. Released stock is for sale again: if an item is broken, take its product off sale first, release the stock, then write the item off in Pier. A payment that is already partly refunded cannot use this refund and needs its remainder settled by a person.

## Inspection and refund

On an accepted return in `/app#requests`, enter the quantity received, condition and disposition for each group of units and mark which groups qualify for a refund. The owner or administrator records one final inspection per case. For a case with an existing receipt, match its recorded quantities. Dispositions are recorded for staff to carry out in their stock system.

Prepare the return refund on the same case, then open the order and review and approve the draft. Stall calculates the original paid item value and allocated tax using only the approved units. Published return fees and shipping adjustments require separate handling. For a pending refund, return to the order and reconcile the original operation. If Stripe reports that the refund failed or was canceled, prepare a replacement from the case and approve it separately. Stall retains the earlier attempt and shows the confirmed amount on the shopper’s case after Stripe confirms it or after authorized staff record a refund of a staff-paid order.

With `returns:prepare`, an agent can draft the first refund from the recorded inspection or an accepted cancellation. It cannot supply amounts, replace any draft, retry a prior refund or approve payment.

Preparing a return refund in the desk replaces any unapproved standalone refund draft on the order. A pending refund or an open draft linked to a return case must be handled first.

## Progress and custody

The customer's account and private order page show each case with its timeline, the explained decision, receipt and inspection dates, any replacement reservation and the confirmed linked refund. Staff identities and inspection details stay in the staff view. Cases, decisions, inspection and refund records and photo details are exported with the business (photo bytes travel only in the archive). Erasure removes cases, decisions and photos.
