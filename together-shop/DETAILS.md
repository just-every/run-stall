# One month with four tools

Not for merge. An invented maker of outdoor clothes ran February 2027 with Stall (shop),
Pier (stock and trade orders), Rattan (partners) and Pantry (books). An agent that had
never seen the repositories did the work from the READMEs, the published guides and the
agent doors.

The money reached the bank and every tool agreed on it. No payment, parcel or commission
was lost. It took cures on the way: ten shop sales were booked twice, and the month could
not be locked until Pantry was mended.

Files: `TRUTH.md` (written by hand before the run), `COUNT.md` (a second agent's count from
the stores alone), `friday-*.md` and `february-2027.md` (the reports as the owner got them),
`tracking-2027-02-05.md` (the numbers the agent gave the owner because no tool sent them),
`work-for-pier.patch`, `work-for-rattan.patch`, `work-for-pantry.patch`.

## How it was run

- The four built Workers ran on local stores with one moved clock, 1 February to 1 March.
- Mail, card processor and bank were stand-ins at the network edge.
- The agent's keys were signed by a local issuer. Policy: anything of the class money asks
  the owner, everything else is autonomous. That was the shortest honest way in.
- Played by hand: the owner, the buyers, ten traders, six partners, the carrier, the bank
  and the card processor.
- Cures went in during the month, as an update would. So early weeks show the faults and
  later weeks show the cures. One earlier start of the month was thrown away and is not
  counted here.
- Three faults of the test set-up touched the run. The owner once opened the wrong sign-in
  mail. A restart lost session keys on 5 February. A seven-day Stall credential was issued
  on 19 February where sixty days were meant; its end on 26 February became the trial of
  Pier's new warning.

## The Friday reports against the truth

| Report | Figures | Where it was wrong or weak |
| --- | --- | --- |
| 5 Feb | All right: 1,135.50 shop, 1,218.00 trade, bank 11,455.56, owed 2,270.50 | No partner sale credited, because no tool showed the code. Five paid shop orders stood open in the books. 613.30 still at Stripe is before fees (593.72 after) |
| 12 Feb | All right: 2,002.60 shop, bank 13,760.89, owed 2,225.70 | 716.70 at Stripe is before fees (693.82 after) |
| 19 Feb | All right: 1,884.45 shop, 198.25 refunds, bank 15,619.89, owed 3,080.10 | The books stood 49.00 above the bank until the owner named the cost. The report said so. 630.60 at Stripe is before fees and refunds (412.25 after) |
| 26 Feb | All right: 1,481.85 shop, bank 17,144.05, owed 3,054.90, partners 234.36 | 514.00 at Stripe is before fees (497.60 after) |
| February | All right: sales 9,664.75, costs 6,919.48, earned 2,745.27, Stripe 614.79, partners owed 268.47, stock 4,276.50 | One order paid on 27 February leaves in March, so its 43.50 of cost falls there. The report says so |

## Carries, counted by kind

| Fact | From, to | How | Times |
| --- | --- | --- | --: |
| Paid order holds stock | Stall, Pier | itself | 60 |
| Parcel sent and its number | Pier, Stall | itself, after the Pier patch | 58 |
| Stock cost of a parcel | Pier, Pantry | itself, minutes later | 62 |
| Trade invoice | Pier, Pantry | itself; one reissued by hand before the patch | 4 |
| Shop sales and refunds | Stall, Pantry | agent's call | 63 |
| Payout with its payments and fees | Stall, Pantry | agent's call from 12 Feb; by file on 5 Feb | 4 |
| Partner sale and its refund | Stall, Rattan | agent's call and own script | 24 |
| Commission paid and owed | Rattan, Pantry | agent's call | 8 |
| Accepted cancellation | Stall, Pier | agent's call, with the new Pier tool | 1 |
| Returned item | Stall, Pier | owner's hand; the new tool came later | 1 |
| Tracking numbers | carrier's sheet, Pier | file through own script | 58 |
| Bank and processor statements | bank, processor, Pantry | file | 6 |
| Trade orders and their parcels | mail, Pier | typed by the agent | 4 |
| Letters (stop, return, cancel, goodwill) | mail, Pantry and Stall | typed by the agent | 4 |
| Traders' payments | bank line, Pantry | typed by the agent | 2 |
| Partners, codes, terms | owner's facts, Rattan | typed by the agent | 13 |
| Ten billing addresses | Pier, Pantry | owner's hand; by itself after the patch | 10 |

## Questions to the owner, by tool

| Tool | Asked | What |
| --- | --: | --- |
| Rattan | 80 approvals | One to publish the terms, 75 to credit 22 sales and 2 refunds, 4 for two payments. 29 on the first day for 9 sales. With the patch four for a whole round, however many sales |
| Stall | 11, and 47 presses | Time zone, shop address, two rounds of partner codes, one return, one cancellation, three refunds, two letters to buyers. The owner pressed Send for each of 47 tracking mails |
| Pier | 8 | Clear the Stripe setting (not possible), check access, renew the credential three times, Sync now, enter one return, cancel one order |
| Pantry | 8 | January send dates, billing addresses, the landlord's bill, the carrier's bill, one software cost, is SB-118 printed, other costs, the lock |
| Bank | 2 | The transfers to partners |

Asked more than once: which partner's code (twice, no tool knew), the credential between
Pier and Stall (three times), the same partner sale (three or four approvals each).

What an agent must read before it can begin: 147 tools with about 225 kB of descriptions,
and 109 guide files of 1.15 MB. The helper read about fifteen of them in part.
It wrote 58 small scripts. It made about 2,430 calls, 20 refused. 1,284 of them polled Pantry,
mostly to see whether Pier had posted an invoice or stock cost.

## The misfits, by what they cost

| | Misfit | Cost in the month | State |
| --: | --- | --- | --- |
| 1 | Pier and Stall's sales list both booked each shop sale | 1,019.50 of sales twice, undone with 10 credits and 10 false refunds | Pier patch |
| 2 | A whole-month bank statement beside weekly ones could be neither completed nor removed. It also blocked every later one | February could not be locked, by agent or person | Pantry patch |
| 3 | No tool showed which partner's code an order used | 5 orders and 127.30 of commission waited a week | Stall commit 1 |
| 4 | Pier's reading of Stall failed from the first order with postage, and blamed the credential | No order shown as sent for a week, 11 buyers never got a tracking mail | Pier patch |
| 5 | Pier billed every trader at 30 days, without address or customer order number | 1 invoice voided and issued again; 14-day terms would have been wrong | Pier patch |
| 6 | Rattan asked for each step of each sale | 80 approvals | Rattan patch, Stall commit 6 |
| 7 | The credential between Pier and Stall ended without a word to the agent | 6 parcels unseen on 15 February, found by guessing | Pier patch says it; a warning before the end is missing |
| 8 | Stall's work list offered to send orders that had already left from Pier | Told the agent to send 6 parcels again; it did not follow | Stall commit 7 |
| 9 | Returned goods and a cancelled order never reached Pier | 2 entries by the owner's hand | Pier patch (two tools) |
| 10 | The payout went by file, fees by hand | 1 file, then none | Stall commit 2 |
| 11 | The confirmation left out discount and tax | 14 mails that do not add up | Stall commit 5 |
| 12 | A late reminder said "due today", five days late | 1 mail | Pantry patch |
| 13 | A reminder went to a trader who had paid two days earlier | 1 mail | Waits. The bank file is weekly and the reminder daily |
| 14 | No shop mail tells a buyer that a refund was paid or a return accepted | 3 buyers heard nothing from a tool, the owner wrote to them | Waits, see below |
| 15 | Stall's days ran on another time zone than the books, and no tool gave the shop's address | 2 questions | Stall commit 3 |
| 16 | Pier's orders did not name the shop order | Own matching by goods and amount | Pier patch |
| 17 | "Reactivate this contact" where the supplier did not exist yet | 1 wrong turn | Pantry patch |

Two names for the same thing: one order is `c7cbd644` in Stall, `SO-0001` in Pier and
`PIER-INV-...` in Pantry. A trade order is `HP-2201`, `SO-0008` and `INV-0001`. The bank is
"Checking" and "Operating checking". The processor's money is "Stripe balance", "Card
payments (Stripe)" and "Stripe payouts". Pier still points at the voided invoice of
`SO-0008` and leaves it in review.

The stop: Quarry Road Outdoor asked for no more mail on 10 February. Pantry's reminders
stopped and nothing else was sent to them. But only the reminders can be stopped. No tool
can block a receipt, a statement or an invoice mail to that address, and Pier and Stall
do not learn of the stop.

## What is mended in Stall

Each commit stands alone.

1. `f23887b` lists sales by checkout code (`stall.sales.by_code`), without buyer details.
2. `9170bd8` reads what is inside a Stripe payout (`stall.payout.list`, `stall.payout.read`).
3. `868541a` gives the shop's address and the time zone of a sale's day in `stall.storefront.inspect`.
4. `9f4e3b6` holds the tracking mail of a parcel an agent recorded in Pier until a person
   releases it. Release it before or together with the Pier patch.
5. `71b0a1d` shows discount and tax in the order confirmation.
6. `3409560` explains how to name a returning buyer to a partner programme.
7. `3f3a416` reads the warehouse before it lists orders to send, and says when it could not.

Checks: build 0, typecheck 0, `tests/agent-sales.test.mjs` 30 pass, `tests/shop-week.test.mjs`
1 pass, `tests/api/agent-door.test.mjs` 2 pass, `tests/api/commerce.test.mjs` 39 pass,
contract documents fresh, agent guide fresh, source lock fresh, `git diff --check` clean.
`agent-door` and `commerce` ran before commit 7, which touches neither.

## The patches

Each applies to exactly the commit named, with `git apply`.

**work-for-pier.patch**, base `e1da4a1b0dfac599f84ad3f1b750cda28743287a`

- A setting in Books says that shop sales come from Stall's list. Pier then posts only the
  stock cost of a shop order. Existing companies keep today's behaviour until they set it.
- Trade invoices carry the trader's own days, billing address and order number.
- Stall's orders are read whole, with postage. A refused credential is named as such, and
  `pier.orders.read` returns `shopTrouble` only while a shop cannot be read.
- Orders name the shop's order (`channelReference`). Parcels carry the number and who
  recorded them.
- New tools `pier.orders.cancel` and `pier.returns.manage`. Neither moves money.
- Checks: build 0, typecheck 0, `books-carry` pass, `books-shop` and `returns` 3 pass,
  `books` and `books-landed` 4 pass, `channels` 9 pass, `security-import` 14 pass, customer
  sales, inflow and shipment invoices 3 pass, contract documents current, diff check clean.
  The books tests ran against Pantry `5c712d42d1c2107a7550aba3b0dd6add0f1927ff`, the one Pier pins.
  Not run: the shared conformance journey of the agent surface.

**work-for-rattan.patch**, base `f555a2f947e7cef1e2f18a82a4ef09080a52828e`

- `data.saleIds` (1 to 100) lets each of the four steps take a list. The owner sees one
  question with every sale in it. A call with one sale works as before.
- Checks: build 0, typecheck 0, the new test and the tracking, decision, first-referral,
  carried-billing and programme-week tests pass, agent, disputes, partner-outcome, move-in,
  move-in-money and delegation 30 pass and 1 existing skip, agent surface 3 pass, contract
  documents current, diff check clean.

**work-for-pantry.patch**, base `382b7e439fbaedb3ae00ff092b1e2d7f1a6fb300`

- A statement may repeat days that are already reconciled. Its opening is proven from the
  last reconciled closing less the repeated lines. A wrong opening is still refused, and
  every other check is unchanged. A match stays with the statement that proved it first.
- A reminder says how many days late the invoice really is.
- `pantry.payout.record` says to add the supplier when there is none.
- Checks: build 0, typecheck 0, `bank` 6 pass, `feeds` 5 pass, `invoices-out` 8 pass, the 96
  bookkeeping journeys pass in three parts, contract documents current, diff check clean.
  The new part of the bank test fails on the base. One journey (tax corrections) fails when
  its run crosses midnight in New York, also without this patch.

After these patches the helper completed the month: the bank and Stripe are reconciled to
28 February and the month is locked.

## What is missing most

1. **Pier's books in its agent door.** Nothing shows whether an invoice or stock cost is
   waiting, held or done, so the agent polled Pantry 1,284 times. One read of Pier's
   posting jobs, with the Pantry invoice they made, would do.
2. **Allow tracking mails once.** The owner pressed Send 47 times for mails that every
   buyer expects. A standing yes per shop, taken back at any time, with the same Stop.
3. **A mail to the buyer about a return or refund** (Stall). A fourth kind of notice beside
   confirmation, pickup and tracking (`src/stall/order-notices.ts`), sent when a refund has
   succeeded, with the same relay refusals and the same rule for restored shops. It changes
   what customers receive, so it was not slipped into this month's cures.
4. **The end of a credential.** Pier learns on refusal only. Stall knows the day. One field
   with that day in the connection's answer would let Pier warn a week ahead.
5. **One stop for one address in all tools.** Today it is a letter and four settings.
6. **Statement for days without movement** in Pantry. A file with only its header is refused.
   A longer file now works; a weekly one ending on Friday still leaves the last days open.
7. **Removing a statement** loaded by mistake. No agent or person can.
8. **The text of an invoice.** An agent cannot read what is printed on it before it mails it.
9. A trader's agreed days and address are not readable at Pier's door.

## Undo

- Used and worked: ten credits, a voided invoice, a reversed trial receipt, four bank
  reconciliations undone and completed again, one cancelled order.
- Did not work at first: a receipt posted by Pier could not be reversed, since no tool
  shows its own id. A statement loaded by mistake cannot be removed.
- Every Stall commit reverts alone. None has a migration. Pier's new setting can be turned
  off again; sales posted meanwhile stay as they are.

## Not tried

- Real mail, card, bank or a real owner's key. A first-time install by the agent itself.
- Sales tax, other currencies, several warehouses, bank feeds, bank transfers in the shop.
- A disputed card payment, a lost parcel, a partly sent order, a trader who pays short.
- The whole test suites. The four patched tools together from a clean start on day one:
  the cures arrived during the month.
- March: the parcel of the last order, and the first payout after the lock.
- The base code shared by the tools was not changed, and no fault was found that needs it.
