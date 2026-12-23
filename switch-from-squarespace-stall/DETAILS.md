# A ceramics studio moves from Squarespace Commerce to Stall and Pier

A trial with an invented company: 30 pots in 34 kinds, evening courses, 163 people, 348 orders since February 2024. It moved on 28 December 2026 and ran on the new shop until 24 January 2027 (the clock was moved, the weeks were not waited for). One company shows ways it can go, not a rate.

Files here: `table.md` (what should be true, by hand), `last-count.md` (a count from the stores and records alone), `stops.md` (every stop, its place, its cure), `messages/` (what the helper wrote to the owner), `sent.md` (every mail the shop sent).

## How it was done

- The shop and Pier v0.1.7 ran as built, on one machine. Card company, mail, bank and the old service were stand-ins at the network edge. They show what the shop does, not that the real services accept it.
- The helper was an agent that had never seen the tools. It got the old files, the owner's sentences and the public repository.
- The owner and the customers were played, in a real browser at desktop and phone width, partly by script. So there is no measured time of a person.
- The helper was connected with the shop's own agent credential, which the owner makes under Settings, and one small local command that passes a tool call on.
- The helper was stopped before the end. It answered weeks 1 to 3 and the first request of week 4. It was not asked how the month closed, nor what going back would lose. Those two were answered from the stores without it.
- The move was done again with the cured version on an empty shop, and the way out was tried once. Both were done by the one who made the cures, not by a second fresh helper.

## What is known of the old export

No page of support.squarespace.com or developers.squarespace.com could be read from here; only search summaries of them. Taken from those: products export for physical and service products (not digital ones), up to 10,000 rows; orders and contacts as CSV; gift cards exported apart; no file for photos, only their addresses.

Assumed: exact column names and order, follow-on rows for variants and order lines, status words, date format, subtotal before discount, card fee 2.9% + 30¢. A real export has to be checked against its own totals first. `prepare.mjs` stops and names a missing column rather than guess.

## Coming from Squarespace Commerce

Steps:

1. Export products, every order and all contacts from Squarespace. Keep it open.
2. Run `examples/squarespace-move-in/prepare.mjs`. Compare its totals with Squarespace.
3. Count the shelf. Import the stock into Pier and commit it.
4. Connect Pier and the shop on their settings pages. Set time zone, postage, pickup, discount codes.
5. Import the products, copy the photos, publish.
6. Bring in customers, past orders and marketing choices, then the paid orders still to be sent.
7. Connect Stripe and its webhook. Buy one thing yourself and see it in stock, orders and bank.
8. Lead the old addresses to the new shop. Send each open order from one place only.

Keep the old export for good. Phone numbers, billing addresses, sent and canceled dates, discount code names and payment references of past orders are only there.

What does not come along: courses and their bookings; unsent orders for pickup, for abroad, mixed with a course or partly refunded; gift cards; customer sign-ins; phone numbers; page design, blog and pages; a simple tax rate per state; the newsletter tool.

What only the owner can do: accounts and keys, approving imports and publishing, refunds, marketing choices, web address, the shelf count, the tax decision.

Minutes: the helper worked about 40 minutes for the move (8.6 for advice, 24 for files and steps, 7.3 for checking) and 0.5 to 7 minutes for each later question. The owner's list had 24 steps. Reading and pressing them is likely one to two hours; that is an estimate, not a measurement.

Way back:

1. Take `products`, `contacts`, `past-orders`, `orders`, `lines`, `refunds` and `records` from Settings, Business exports.
2. Take stock on hand from Pier's reports. It leaves out kinds with none left.
3. Save the photos while the shop is open, or keep the originals.
4. Rearrange the files into the other service's columns. Prices are in cents.
5. Finish or refund every open order here first. Disconnect Stripe.
6. Load, compare people, answers and totals, then turn the address round.

## If the company had to go back

Tried once, on 24 January, with the owner's own downloads:

| What | In the store | In the files |
|---|---|---|
| Listings, kinds, pieces | 30, 34, 279 | same; two kinds with no stock had to be added by hand |
| People, yes, no, not known | 181, 74, 89, 18 | same |
| Past orders | 330, 37,550.50, refunded 2,232.60 | same |
| Orders here | 24 paid = 2,395.23, 1 unfinished checkout | same |
| Refunds here | 333.00: 299.00 by card, 34.00 recorded from the old service | same |

Lost: the tie between a payment and a later refund, sign-ins, baskets, discount codes (only a fingerprint of a code is in the file), Pier's history except as reports, new-shop addresses that people saved, fees and payouts (they are at the card company). Eighteen new customers have no name in the people file; it is on their orders.

The files were rewritten by hand in a common layout of three files. No other service has loaded them. The last count looked only at those three and rightly calls them too little to leave with: addresses, tax, postage, discounts, tracking and regular prices are in the shop's own files or in `records`, and were not carried into the three.

## What the last count found, and what it means

`last-count.md` was written by a reader who saw only the stores and the records, and did not know what was planned.

- Money: shop, card company and bank agree to the cent in all four weeks. No order, person, payment or piece is missing or doubled.
- Sales tax: 253.60 of goods sold to North Carolina or picked up there, about 17.75 that the shop could not collect. The owner was told before the move that it comes out of their own pocket.
- Five tracking numbers stand on ten orders. The numbers were typed twice by the one who played the owner. The shop took them without a word, and five customers got a wrong number.
- No mail about refunds and cancellations. The shop has none, see `stops.md`. The helper told the owner to write by hand; those mails are not in the records.
- "Lou's question stuck": Lou was answered from the owner's own mailbox and booked at the old service (01350). The shop cannot show that.
- "Gift cards nowhere": they stayed at the old service on purpose, told to the owner in message 1.
- The change of ada.abbot to "no" was Ada's own wish; 74A2 was the owner's test; the 10 name tiles are a limit on work taken at once, set before the move because Pier has no "unlimited".
- Card list and gift cards sold do not fit each other in the invented old export. That is a slip in the invented records.

## Where the old service is better

- Courses. A place has a date and a limit, and two people must not both pay for the last one. Stall takes the payment first and says "short" afterwards.
- Tax. It charges 7% in one state by a simple setting. Stall cannot collect live sales tax at checkout today.
- Gift cards a customer can spend, a newsletter, site pages, and one address for everything.
- A sale in the studio takes seconds there and nine fields here.
- One bill and one support desk instead of a host, a card company, a mail service and two tools to keep running.

Advice to stay: a company that lives mostly on courses or bookings, sells gift cards, has to collect tax in several states, or has nobody to keep a server running. For this studio the move saves nothing while the courses keep the old service open.

## Things told to the owner that were not true

- Message 1: the 50.00 gift card is Iris Birch's. It is Iris Abbot's. Corrected in message 5.
- Message 3: "email the customer yourself" and "send me the numbers". True when written, turned round in message 4 after the cure.
- The report first said 1,164.63 collected where 469.43 came in. The helper saw it and asked back. Mended.
- "Correct the stock in Pier" was right, but doing it at once would have put a cracked dish on sale. The helper gave the right order of steps; the page did not. Mended with a warning.

Not proved: that Squarespace forwards old product addresses of hidden products; the names of its buttons in message 13, which come from search summaries.

## What an agent can do now that it could not

Turn a whole export into reviewed files with one command. Tell money collected here from money paid elsewhere. Tell the owner how to cancel and refund an order that cannot be sent, and how to mail a tracking number. Still not: refund, record a marketing answer, read a customer's message, see fees or payouts.

## Undo

Every cure is one commit and can be reverted alone, with these ties: 8548c4e needs d2084b1, 665164c describes 60aa624, 6af2ad2 and f79e920 belong together, 68c7dd8 and ae42ab9 build on 88fae25, bb9ae55 describes 80b84b9. No migration, no new dependency. Reverting changes no data. Two reports gained fields; nothing was taken out of them.

## Not tried

A real export, a real Squarespace, Stripe, Resend or bank. Live sales tax. A published return policy with a customer's own request and inspection (the one return was refunded by hand). Carrier labels bought in the shop. Disputes. The shop's own web address and the 29 forwarding lines. Restoring the installation archive. More than one person at the desk.

Slips of the trial, not of the product: the same tracking numbers were typed again for later parcels; Pier's page said "Channel read failed" at times because of the rig's own certificate. In one message the beginnings of key names were left out for this folder.
