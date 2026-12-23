# Leaving Shopify for Stall and Pier: one company, one month

An invented soap and candle maker, Tallow & Wick (48 products in 100 sizes, 1,900 customer rows, 2,445 past orders, 25 open orders on 22 December, two codes, gift cards, 164 reviews), left Shopify Basic with a paid theme and four apps. Stall (this repository, from v0.1.15) took over the shop and Pier v0.1.7 the stock. The trial calendar ran from 22 December 2026 to 24 January 2027. Everybody in it is invented.

One company shows ways it can go, not a rate.

## How it was run

- Both apps ran as built Workers with a moved clock. Only the edge of the network was a stand-in: card payments, mail, web host, photo host, old shop, bank.
- The old records were written first, in the shapes of Shopify's CSV exports. Shopify's, Judge.me's and Stripe's help pages could not be opened from the test machine; search excerpts of them were used. **Assumed, not verified:** exact column order, that `Accepts Email Marketing` carries no date, that gift cards show only the last four characters, that notes are cut at one field.
- A helper that had never seen either product did the owner's side work. It got the owner's facts, the old files, the two public repositories and the owner's sentences. It got no hints.
- **How the helper was let in.** The public guide's hosted way in needs a connecting service the company does not have. The shortest honest local step was taken: a small command that signs each call with the installation's own agent key, as `agent-surface.json` describes. The helper could use only the published agent tools. Nothing was added to the product for this.
- The owner's and customers' parts were done in a real browser at 1440 and 390 pixels.
- The table of what should be true was written before the helper began (`EXPECTED.md`). A second person who saw only the databases and the stand-ins' records did the last count (`COUNT.md`).

## Outcome

12 card payments, $587.85. Fees $20.63 at 2.9% + 30 cents. Refunds $205.40. **$361.82 kept**, equal to the table to the cent. One order of $20.95 was paid with store credit. 14 open orders worth $714.89 moved, each sent once. 24 parcels and one pickup. Nothing was paid, sent, charged or mailed twice.

One product was sold twice during the change: three small Pine Tar candles, in the old shop at 8:06 and in the new shop at 8:46 on 4 January, between the stock export and the late order's arrival. The new customer was refunded in full the same day.

## Stops, worst first

| # | What happened | Where | Mended |
| --- | --- | --- | --- |
| 1 | A shop that connected Pier in Settings, as the guide says, could import no product: every SKU was "not in Pier" | `src/stall/tools.ts` | "Let a shop that connected Pier in Settings import its products" |
| 2 | Customers, choices and orders came as 38 files, each previewed, pasted and approved by hand (76 presses and more) | `src/stall/ui/moved-records.tsx`, `move-in.tsx` | "Bring every prepared customer ... in with one approval" |
| 3 | Gift cards with $1,226.75 on them were not mentioned by the move at all | `examples/shopify-move-in/prepare.mjs` | "Name the gift cards ..." |
| 4 | The obvious way to honour one, "Gift balance", makes a balance nobody can spend | `src/stall/ui/customer-balances.tsx` | "Warn an owner before a gift balance is issued ..." |
| 5 | A customer who collects had to type a full delivery address, and the server refused without one; the store credit page did the same | `storefront-checkout.tsx`, `customers/cart.ts`, `checkout.ts`, `reorder-cart.tsx` | "Let a shopper who collects an order buy ...", "Let a shopper who collects pay with store credit ..." |
| 6 | No mail could be sent about a parcel whose number was typed by hand: 14 moved customers would have heard nothing | `src/stall/order-notices.ts`, `order-mail*.ts` | "Let a person tell a customer that a parcel ... has left" |
| 7 | The stock was exported, then the old shop sold on; the guide did not say what to do | `docs/MOVE-IN.md` | "Say what to do with an order paid while the shop moves, and with www" |
| 8 | People who ordered in the new shop, or whose open order moved, before the customer list came lost what the list knew (14 names, 3 people's tags) | `src/stall/customers/directory.ts` | "Give returning customers the name and tags ..." |
| 9 | 24 customer notes were left behind, 20 of them "Allergic to almond" | `prepare.mjs`, `customers/directory.ts` | "Bring customer notes along from Shopify" |
| 10 | Going away again: the Customers download held 24 of 1,900 people; choices, past orders and reviews only in one JSON file | `src/stall/exports.ts` | "Let a shop that leaves take its whole customer book ..." |
| 11 | With 1,900 customers on the desk, none could be searched for | `src/stall/ui/app.tsx` | "Give the Customers desk its search box" |
| 12 | The backup needed 44 presses of "Continue preparing export" | `src/stall/ui/portability.tsx` | "Prepare the whole backup with one press" |
| 13 | "Review order" stayed grey with no reason until a delivery option was chosen | `storefront-checkout.tsx` | "Tell a shopper to choose a delivery option ..." |
| 14 | Pier's key lasts seven days unless changed, then stock stops | `docs` | "Tell an owner to give Pier's credential a long life" |
| 15 | `&eacute;` and `&frac12;` stood in product texts | description reader | "Read accents, fractions and quotes ..." |
| 16 | A pickup order and an unusual SKU stayed behind without a reason | `prepare.mjs` | "Say why a pickup stays in Shopify ..." |
| 17 | What the checkout does not do (codes, tax, Canada, wallets) was found out only by trying | `docs/MOVE-IN.md` | "Say what a Shopify shop loses at the checkout ..." |

## Written down, not mended

- **Pier, wrong alarm that never clears.** After the first order with a delivery charge, Pier shows "needs attention" and "Channel read failed. Check credentials". The key is fine. `src/pier/channels/adapters/stall.ts:20` sends the total with delivery, `src/pier/channel-payment.ts:14` compares it with the goods alone, and `src/pier/channels/sync.ts:78` drops the real reason. Pier's list of published stock then stands still. Reserving and sending are not harmed. Smallest cure: take off `shippingCents` (and tax) in the adapter and keep the reason.
- **Gift cards** cannot be sold, and a code cannot be typed at the checkout. The tool can pay a card out after the parcel has left (goodwill refund), or give store credit, which must cover a whole order. A rest like $4.05 cannot be spent here.
- **Sales tax**: a shop with live payments collects none (`src/stall/tax/commerce-provider.ts:9`). The owner owes it from their own prices.
- **Part payment** with store credit is not possible.
- **No Canada** in a US shop.
- **A paid order cannot be cancelled by the shop itself.** It needs a cancellation request on the customer's behalf, an accept, a refund draft, a cancel in Pier and an approval. After it, the order still reads "reserved" with goods "remaining to ship", and the case still ends with "no money has moved yet".
- **A yes to letters** needs dated proof. 810 yeses stayed unknown in the shop; the newsletter app kept them.
- **Search engines**: no sitemap, no robots file, no canonical link (contract clause STORE-003). Old `/pages/` and `/blogs/` addresses end at a 404.
- **The address is typed twice**, in the shop and at Stripe. A different ZIP at Stripe leaves a paid order without stock (`src/stall/payments.ts:67-71`).
- **A typed parcel number cannot be corrected** in Pier. Correcting one bar of soap in Pier asks for a full count and blocks parcels until it is done.
- 14 parcels are 14 presses of Email.
- **More than 100 reviews** have to be cut into files of 100 by hand; nothing in `docs/REVIEW-IMPORTS.md` helps with it.
- Pier's stock import from a file is folded away under **Imports > Import Pier native CSV instead** and asks for a namespace, a version and a revision that the guide does not explain.
- Moving Pier to another address after the open orders came in blocks their shipping until the first address is back.
- The customer card counts past orders but does not list them.
- The leaving files are plain CSV with amounts in cents and order lines in one cell. Another service needs them converted. The helper did that with a small program of its own.
- The agent's tools cannot read the return policy, promotions or shipping zones.
- Shoppers see "Shop desk" in the menu, and "Gift cards · unavailable $0.00" at the checkout. The first heading stays "Choose something good." until somebody changes it.
- Promotion dates are typed in UTC.
- 6 past orders and 6 customers without an email stay in the old file. So do phone numbers, default addresses and tax-exempt marks.

## Told to the owner and not true

- "The new shop does not email a typed parcel number": true of the release, wrong after the mend; the helper corrected it the same day.
- "A new key for Pier" as the likely cure of the red message: a guess from the message's own words, and wrong (see Pier above). It stayed on the owner's list for three weeks.
- "Nothing needs you" on the order desk next to an order that did.
- The shop's Reports page gave $391.45 for a week in which $318.55 came in by card, because it counts a moved order and store credit as sales; the helper said so without being asked.
- The case of the double sale says it came "from the customer's message". The shop had asked for it.
- "19 orders and $877.09 in four weeks": the owner's own $9.00 test was counted as a sale. The helper corrected it to 18 and $868.09.
- "43 photos copied": true as a count, but nobody had looked at them. Here they were one plain square, because the photo host was a stand-in. A real owner should look at the pictures before opening.
- For 38 minutes the shop said a refund was "paid back in Shopify" before it was: a person wrote it down too early. It is labelled "Stall moved no money".

## The mended steps, done again

A second helper that had seen nothing moved the same files on the mended build: products 48 of 48, 1,890 people, 1,080 of 1,080 noes, 2,421 past orders and 14 open orders in two approvals, 164 reviews; 21 presses in all. It then took everything out again and nobody was missing. It ran before the last three mends (names and tags, notes, one-press backup) and found the store credit address, mended after it. Each of those has its own test instead.

## The way out, tried once

The first helper built files another shop can read: 48 products in 100 sizes, 3,397 pieces, 1,908 customers with 810 dated yeses from the letter app, 2,445 old and 13 new orders, 164 reviews, $1,105.80 owed. 19 comparisons with the shop found no difference. An empty Stall read them. Not in them: photos, full gift card codes, pages and look, shipping prices, codes and return rules (written out to be typed in), Stripe's own records, customers' sign-ins.

## What an agent can now do that it could not

Prepare a Shopify shop's customers, notes, choices and past orders for a single approval; say to the cent which gift cards are still owed; bring products in on the ordinary Pier connection; record a typed parcel number and know that the customer can be told; hand over a complete set of leaving files.

## Undo

- Products, collections and reviews: **Move in → History → Undo**, for what has not been sold or changed.
- Customers, choices, past orders: no bulk undo. Bringing the same files again adds nothing twice.
- Moved orders: none; they are money records. Keep Shopify's orders archived, never fulfil them there.
- Web address: point `www` back. The old shop was kept and nothing in it was deleted.
- None of the changes here needs a migration.

## Not tried

A real Shopify, Judge.me, newsletter app, Stripe, carrier or bank. A screen reader. More than one helper working at once. Shops outside the US. A return with goods coming back. Bundles that use up parts in Pier. More than one person at the desk. The way back was made as files and read by an empty shop; it was not loaded into Shopify.
