# Stops found on the way, worst first

"Still" says what a real owner would stumble over after the cure.

## Mended

| What stopped the company | Where | Commit | Still |
|---|---|---|---|
| A shop whose Pier was connected on the Settings page could not import any catalog that needs Pier: `PIER_UNAVAILABLE`. | `src/stall/tools.ts` read only the host's bindings | 5469ec8 | nothing |
| The Squarespace products file: 40 rows gave 24 single drafts and 16 refusals. No options, photos, sale prices, customers, consents, history, open orders or stock. | `src/stall/imports/squarespace.ts` | 88fae25, `examples/squarespace-move-in` | somebody has to run one command; the upload on the page still takes single products as drafts |
| Every old product address `/<store page>/p/<slug>` was a 404 and could not be entered as a redirect. | `src/stall/redirect-paths.ts` | e14f6d4 | works once the old web address points to the new shop, or the old service forwards each address |
| The sales report and `stall.sales.reconcile` counted 679.63 paid at Squarespace as collected here: 1,164.63 shown, 469.43 at the bank. | `src/stall/analytics/report.ts`, `src/stall/agent-sales.ts` | 6af2ad2, f79e920 | the large figure stays the first one; the owner has to read the line under it |
| The shop could not give the money back for a paid order it cannot send. "Prepare a refund" offered an empty list; only a customer's own request opened the way. | `src/stall/ui/refund-form.tsx`, no command for the shop | 60aa624 | the held piece is released in Pier, by hand, as a separate step |
| A shop that buys its own postage could type "Carrier and tracking number", and the customer got no mail. | `src/stall/shipment-sync.ts`, `src/stall/fulfilment.ts` | 6c2f1cf | the number is typed twice, once as the reference |
| The way out left most people behind: the Customers file held the 24 people who bought here, not the 181 in the directory. Marketing answers and 330 past orders were only inside one JSON file. | `src/stall/exports.ts` | 80b84b9, bb9ae55 | the files use the shop's own columns, see below |
| The packing slip of a present that moved in printed what the giver paid. | `src/stall/manual-orders.ts` | ef7f145 | nothing |
| The desk had no page for marketing choices, and past orders had to be pasted as text, which froze the page for 47 seconds. | `src/stall/ui/customer-history-import.tsx`, `customer-directory.tsx` | 68c7dd8 | 200 rows a file |
| Releasing the stock of a canceled order puts a broken piece on sale again, without a warning. | `src/stall/ui/cancel-order.tsx` | 6c7796b | the order of steps is still the owner's: hide, release, write off |
| At checkout "Review order" stayed grey without a word until a delivery option was chosen. | `src/stall/ui/storefront-checkout.tsx` | 5f6e424 | nothing |
| A pickup order had no name in the desk, and searching the name found nothing. | `src/stall/ui/orders.tsx`, `order-search.ts` | d2084b1, 8548c4e | nothing |
| A canceled and refunded order still offered the form for shipping it. | `src/stall/ui/order-panel.tsx` | b1705df | nothing |
| A photo address that could not be reached was reported as "changed", with no word of the photo. | `src/stall/media-copy.ts` | 59869b6 | nothing |
| The box for the internal reference suggested a tracking number belongs there. | `src/stall/ui/order-forms.tsx` | c7efdb1 | nothing |
| The Move in page did not say that more than single products can come from Squarespace. | `src/stall/ui/move-in.tsx` | ae42ab9 | nothing |
| The customer guide said balances cannot be redeemed, but store credit pays a whole basket. | `docs/CUSTOMERS.md` | c827f5b | nothing |

## Written down, with the smallest cure

| What | Where | Smallest cure |
|---|---|---|
| Live sales tax cannot be collected at checkout. The company pays it out of its own pocket. | `src/stall/stripe.ts` `validateSession`: taxed sessions only in Stripe test mode. `docs/TAX-PREVIEWS.md` and the claim TAX-001 say different things | accept the live session's own tax lines and keep them on the order; needs a decision |
| An unsent order for pickup, or for an address outside the shop's country, cannot move. | `src/stall/manual-orders.ts` `moveOrder` → `recipient` | let a moved order carry a pickup place instead of an address; keep the refusal for foreign addresses with its reason |
| Two people can pay for the same last piece. The shop says so afterwards ("Needs you") and nothing is lost, but the owner has to refund. | stock is reserved when the payment arrives | hold the piece while the payment page is open, with an end time |
| The confirmation mail and the thank-you page carry no order number and no link; for pickup they name no place. | `src/stall/order-mail.ts`, `src/stall/ui/order-return.tsx` | add number and place (the text is being changed elsewhere) |
| A confirmation that failed is honestly shown as not sent, but nothing sends it again. | `src/stall/ui/order-panel.tsx` | a "Send again" button that uses the same mail once |
| Nobody mails the customer about a cancellation or a refund; the last mail they hold says "confirmed". The cancel page tells the owner to write; a plain refund does not. | `src/stall/order-cancel.ts`, `src/stall/order-mail.ts` | one mail once the refund succeeded, sent once like the others |
| Orders that were canceled and refunded keep the status "reserved" or "shortfall", also in the exported file. | order status is set by stock, not by the refund | show "canceled" in lists and files when the whole payment went back |
| A contact message whose forwarding mail had no answer stays "Email forwarding unconfirmed" and cannot be marked as answered. | `src/stall/contact.ts` | an "Answered" mark by a person |
| The same tracking number can be typed for a second order without a word, and the customer then gets a wrong mail. | `src/stall/fulfilment.ts` | a warning when the number is already on another order |
| The move leaves out phone numbers, billing addresses, sent and canceled dates, code names and payment references of past orders; 22 pickups read "shipped". | `examples/squarespace-move-in/orders.mjs`; the history has no place for them | keep the old export; add the sent date to the history first |
| "Order help" needs an account that the owner approves first. A customer who moved in cannot look up an order alone. | `/order`, account request | a one-time link to the mailbox of the order |
| Customer messages have no reply button, and the agent cannot read them. | `src/stall/contact.ts` | a mail link with the address; a read-only tool |
| A sale in the studio asks for name, address and mail, waits in the pickup queue, needs two more steps and sends a "ready" mail. | `order.manual` | a "handed over" choice when it is recorded |
| An agent that dispatches a parcel sends the customer no mail and has no field for tracking. | `stall.shipment.dispatch` | the same optional tracking number as on the page |
| After Pier has released the stock of a canceled order, the shop still says "Release the stock Pier still holds", and `outstandingReservedUnits` still counts it (2 at the end, truth 0). | `src/stall/ui/cancel-order.tsx`, `src/stall/agent-sales.ts` `stockTotals` | read the order in Pier once and keep the canceled quantities |
| Pier has no "one more found" or "one broke" step for the agent: two counts of all 34 kinds for one dish. | run-pier v0.1.7 `pier.counts.manage` | a signed difference for one item, with a reason |
| The way-out products file keeps options, variants and tags in one JSON cell and prices in cents; photos only by id. Another service cannot read it as it is. | `src/stall/exports.ts` | one more kind in the common product layout, one row a variant, with the photo's address |
| New customers have no name in the directory, only on their orders. | `migrations/core/0033_customers.sql` trigger writes an empty name | take the name given at checkout; needs a migration |
| On a phone the checkout lies below 24 products on a 7,700 px page. | `src/stall/ui/storefront.tsx` | a basket link that stays in view |
| Checkout asks for a full postal address for a pickup order, and lists Canada although the shop does not deliver there. | `src/stall/ui/purchase-review.tsx` | ask for name and mail only; list the zones' countries |
| The shop's name in the header, tab and mails is set by the host in a file; the desk cannot change it. | `src/branding.json` | a name field beside the theme |
| The key that lets Pier read the shop runs out after 7 days unless a longer time, at most 90 days, is chosen. | Settings, Agent access | say on the page what stops on that day; ask for renewal a week before |
| Photos are copied one after the other. | `src/stall/ui/move-in.tsx` `copyPhotos` | a few at a time |
