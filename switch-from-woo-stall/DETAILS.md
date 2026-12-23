# Leaving WooCommerce for Stall and Pier: one company, one month

Pannier & Pine is invented: bicycle bags, Madison, Wisconsin, about 300 orders a year, an old WordPress with WooCommerce, a postage plugin, coupons and its own tax table. People, orders and money are invented. The old service, the card service, the mail service and the web host were stand-ins at the network edge. The two programs were the published ones: Stall v0.1.15 and Pier v0.1.7. A helper that had never seen either program did the move from the public pages; the owner pressed only what the helper's words explained; customers bought in a real browser at phone and desktop width.

One company shows ways it can go, not a rate.

## The answer

Yes, the company got from its old records to money in the bank: 15 new orders, $1,362.50 paid, $182.20 given back, $44.01 card fees, $1,136.29 kept. Nothing was charged, refunded or sent twice and no paid order was left unsent. Three things were missed: a returned strap was refunded but not booked back into stock until the last day, nine parcels left without a mail from the shop, and no sales tax was charged, so the owner owes $25.07 out of pocket.

## Coming from WooCommerce on an old WordPress

Steps of the move:
1. Ask what stops: sales tax on live sales, Canada, gift cards, sets sold as one item, codes for a mail domain. Decide before anything else.
2. Take out the old shop: the product file, and orders, customers and coupons through its read-only API key. Save the sitemaps.
3. Give every size and color its own product number.
4. Put the counted stock into Pier. Add back what the open paid orders already took off.
5. Bring products, photos, categories, postage, codes, return rules and old addresses into Stall, at a trial address.
6. Close the old checkout, read the orders once more, bring in the paid ones that are still to be sent.
7. The owner connects the card service and buys something small.
8. Move the address, connect Pier again under the new address, point the card service's messages there. Keep the old shop reachable.

What does not come along: sales tax on live sales; Canada; gift cards; a set as one item; discounts for everyone at a mail domain; ordering ahead of stock; the text pages; phone numbers; old passwords; newsletter sign-ups without dated proof; failed orders and orders without a mail address.

What only the owner can do: sign in by mail; count what shares one number; close the old checkout; paste the card keys; approve refunds, shipments and opening stock; decide about tax; say yes to the final address.

Minutes, as measured by the clock of the computer:
- First helper, published version: about 8 minutes to install and try, 8 to prepare for Monday, then the switch, of which 10 minutes were one start that hung. It had to change the program twice.
- Second helper, mended version: about 16 minutes from reading to a filled shop online, no change to the program.
- Second helper, the switch to the final address: about 17 minutes, 8 of them the start that hung.
- Owner: not measured with a person. The pressing took: two sign-ins, two setup pages, one upload, one form for the card service, one test purchase and its refund. Counting shelves, the bookkeeper and packing come on top.

The way back:
1. Download products, orders, customers, old addresses and the complete file from Stall, and the complete file from Pier.
2. Save the photos and write down the discount codes; no export holds them.
3. Turn them into the files the other service reads.
4. Load products and stock there; orders and customers need an add-on in WooCommerce (not tried).
5. Finish open orders in Stall, close its checkout, move the address.
6. Keep Stall readable until the other shop is checked. Refunds of its payments are made in the shop's own card account.

The files were made once and checked against both stores (30 stock lines, 238 pieces, 427 customers, 22 orders, 864 old orders, 10 photos). Loading them into another shop was not tried.

## Where the old service is better, and who should stay

- It charges sales tax. A shop with much tax to collect should stay until Stall can charge it on live sales.
- It sells gift cards, sets, orders ahead of stock, and to Canada.
- It has text pages, a sitemap, themes and thousands of add-ons.
- It takes an exchange with a price difference through add-ons; here it is handwork in two programs.
- Orders, stock and refunds sit in one program; here a canceled order must be canceled in two.

Stay if you collect sales tax in many states, live from content pages and search, sell gift cards or sets, or ship abroad.

## The stops, worst first

| What happened | Place | Mended | What an owner still meets |
|---|---|---|---|
| No sales tax on live sales | `src/stall/tax/commerce-provider.ts:9`, `tax/index.ts:20,51`, `tax/commerce-quote.ts:65`, `tax/transactions.ts:29`, `stripe.ts:58` | No, a deliberate gate. `da83818` says it first in the guide | Pays the tax from own pocket |
| A paying guest could not open the order, so could not return, cancel or see it. The sign-in page said a link was on its way; none came | `src/stall/customers/guest-orders.ts`; the sentence itself is in the shared sign-in page | `92e7888` | The sign-in page still says so for an address it does not know |
| Variable products were refused, and with them the whole shop | `src/stall/imports/woocommerce.ts`, `native-catalog.ts` | `99aa818` | Sizes and colors without a number must get one first |
| An item bought with a code could not be refunded: the button stayed grey; the desk hid the discount | `src/stall/ui/refund-form.tsx` | `d8f07b6` | Nothing |
| No mail when a parcel left with a label bought elsewhere | `src/stall/order-notices.ts` | `e6934aa`: a person tells the customer with one press | One press for each such parcel; no mail on a refund |
| After the address moved, the agent's door refused everything (`policy_stale`, 409) | `src/modules/agent-door/policy-head.ts:22,40`, `pairing.ts`, shared code | No. `da83818` says to pair only at the final address. Smallest cure: let the owner renew the pairing under the new address | Has to pair the agent again |
| Recording a returned item without ticking a small box declined the refund for good, without a warning | `src/stall/ui/return-cases.tsx:52` before the cure | `f1bcf2c`: the refund decision must be chosen before saving | Nothing |
| A mistyped house number could not be corrected on a paid order | `src/stall/order-address.ts` | `a0bae63`, until the parcel leaves | Nothing |
| The bare address showed the owner's sign-in to customers | `src/server.ts`, `src/stall/shop-pages.ts` | `4eebbf1` | Nothing |
| The product check did not know the Pier connected in Settings | `src/stall/tools.ts` | `d883a71` | Nothing |
| Old product and category addresses led nowhere | `src/stall/redirect-paths.ts` | `bef4920` | Text pages lead to the shop page |
| Line breaks and typographic marks came out raw | `src/stall/imports/description.ts`, `woocommerce.ts` | `ff85b2e` | Nothing |
| The export guide did not say what is missing when you leave | `docs/BUSINESS-EXPORTS.md` | `28ec502` | Photos and codes by hand |

Written down, not mended:
- Pier 0.1.7 stops reading the shop after the first card payment with postage, a discount or tax: "Channel read failed. Check credentials, store address and API access, then sync again." The credentials are fine. Its reader takes the whole payment (`run-pier src/pier/channels/adapters/stall.ts:19`, `o.totalCents`) and compares it with the goods only (`src/pier/channel-payment.ts:12`), so $11.00 against $4.50 refuses the whole reading. It failed 163 times in the month. Sales, stock and parcels stayed right, because they go another way. Smallest cure, in Pier: use the amount for the goods, as Stall's own message to Pier already does. Found by the second helper.
- Pier's connection cannot take a new shop address (`run-pier src/pier/channels/commands.ts:58`). A second connection and key are needed at the switch.
- `rer dev` hung for about ten minutes at "Checking the owner entry" when Pier was started again, for both helpers. Cause: the start check takes any visible progress bar for a page still loading (`@runeditrun/rer cli/owner-entry-probe.mjs`, `[role="progressbar"]`), and Pier shows "Dispatch progress" as soon as one order exists (`run-pier src/ui/orders/detail.tsx:74`). Smallest cure: leave out progress bars that carry a value.
- The customer gets no mail when the shop accepts or refuses a return, or refunds. The answer stands on the order page behind the private link.
- The guest's order page lists the goods and the total, but not the postage and the discount between them.
- Canceling or refunding in Stall does not release the goods in Pier. The desk says so. Smallest cure: offer the release next to the refund.
- An exchange does not settle a price difference (`src/stall/returns/decide.ts:14`), and Stall does not show that the second item was sent.
- Stall has no state for a lost parcel after the refund; the order stays "shipped". A canceled and refunded order still reads "reserved".
- Newly arrived stock is reserved for a waiting order only after "Reserve newly available stock" in Pier; until then Pier says all of it is for sale.
- A fixed discount is taken once per basket, not once per item. A free-postage threshold looks at the price before the discount. A code needs an end date and a limit.
- One postage rate cannot depend on weight and price together.
- The basket offers Canada in the address and refuses it at the end (`src/stall/market.ts:29`).
- The customer directory and old orders are in the complete file but not in the two spreadsheets named for them.
- No sitemap, no robots file, no text pages. The public shop shows a "Shop desk" link. The customer request page has no reply button.
- Products with variants stay at "Match required" on Pier's channel page.
- `src/stall/ui/open-orders.tsx:53` links to the Shopify part of the guide.

## The repeat on the mended version

A second helper that knew nothing of the first did the move again from the same files, with what the owner had decided the first time written down for it. It got the shop online without touching the program: 11 products with their sizes, colors and photos, 28 old addresses, the bare address, five codes, postage and return rules. The switch to www worked. Then in the browser: one discounted order and one order with a wrong house number were bought; the owner corrected the address, sent both and told both customers about their parcels; both customers, without an account, had the link to their order mailed and asked for a return; $132.00 and $16.20 were refunded, each once and each the price paid. The refund decision was tripped over here, mended, and shown right in the same shop with the second return.

Not repeated: the open orders, the customer list and the old orders, the lost parcel, the exchange, and the weeks.

## What was told to the owner that was not true

- By the shop: "a link is on its way" to a customer who got none (the customer told the owner).
- By Pier: "Check credentials, store address and API access", when nothing was wrong with any of them. Its last figures "sent to the shop" were old from the first day.
- By the first helper: that Pier's warning came from the shop's earlier address. Pier's last good reading was seconds before the first card payment, and before the address moved. In money, orders and stock nothing wrong was found: all weekly figures equal the table to the cent. It corrected itself once, about what puts a new bag aside, and said openly that it had not rehearsed the switch.
- By the second helper: that new hosting costs about $60 a year. It said this was its own estimate; the first owner's host asked $240.
- By the owner: that a strap was back in stock when it was not. The helper found it in the last week by comparing the two programs.
- In the first table of this trial: tax of $26.18. The helper's $25.07 was right, because a returned strap takes $1.11 off.

## What an agent can now do that it could not

Move a WooCommerce shop with variants and photos without changing the program; lead old addresses to their pages; check products against the connected Pier; follow one order of work for the whole move. A person can now tell a customer about any parcel, correct an address, refund a discounted item, and a guest can fetch the link to an order.

## Undo

Each cure is one commit; none needs a database change. Tried on a copy, text only, without running the checks each time: ten of the twelve go back cleanly on their own with `git revert`, and ten go onto the published version on their own. Two pairs belong together: `92e7888` needs `e6934aa` before it (both change `src/stall/order-mail.ts`), and `d883a71` needs `99aa818` before it (both change `src/stall/tools.ts` and one test). Take the later one back first. After taking one alone, refresh the source lock. An imported product file can be undone from its journal under Move in.

One existing test changed: `tests/api/imports.test.mjs` and its WooCommerce file, because variable products now go in instead of being refused. It checks as much as before.

## What was not tried

A real WooCommerce, a real card service, real mail, a real web host. Loading the way-out files into another shop. Stripe's own payouts and fees. Text messages, labels bought through Pier, subscriptions, reviews, dealers' prices. Sales in several states. More than one month.

Read: WooCommerce's source for the product file, its importer and its order and customer reports, and its REST API pages for orders, coupons, customers, taxes and refunds, all on GitHub. Assumed: the shapes of the postage plugin, the card plugin, the newsletter mark, the sitemap plugin, the tax-rate file and the customer report. woocommerce.com was not read.
