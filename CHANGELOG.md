# Changes

## 0.1.28 — 2026-12-29

**A lost reply can hide a recorded sale.** Pier can save an outside order, a parcel, an amount or a refund even if Stall never gets the answer. In 0.1.27 an agent could see `pier_refused` after Pier had recorded the sale. Now `stall.sale.elsewhere` and `stall.sale.income` return `uncertain: true` when they cannot confirm the result of a Pier command. A failed stock check before the command and a definite rejection keep their existing errors.

**Do not repeat an uncertain call.** Keep the original request and result. Ask the owner to find the sale in Pier by place and order number. Compare the goods, holds, parcels, amounts and refunds with the original receipt. With `sales:export`, read every page of `stall.sales.export` for the sale and refund days, including `leftOut`. An omission does not prove the sale failed. Check existing invoices and credits before acting. Leave discrepancies with the owner. Never enter the sale twice or send another parcel or refund to find out.

Check earlier lost replies the same way. Updating leaves past answers and records intact. The checks used fictional sales with a simulated Pier. No migration, setting or permission change is required.

**Going back.** Have the owner resolve waiting requests, pause agents, stop callers and the app, and back up again. Run signed v0.1.27 on the same store with current data. Keep sales, holds, credits and original outcomes intact. Leave affected work paused until reconciled. The older version can again report a refusal after a successful write. Never follow its suggestion to resubmit an unconfirmed sale.

## 0.1.27 — 2026-12-27

**Check both credits on a split refund.** The guide now covers Pantry 0.3.42. Stall 0.1.26 already exports both parts when you refund part of an order and return the balance after an address change. For a USD 23.82 sale with USD 6.00 and USD 17.82 returned, look for two credits on the original invoice, even though the sale nets to zero.

- Read the export again for each refund day. Check all pages, omissions and refusals. Match the shop, Stripe account, full order ID, payment (`pi_`) and each refund (`re_`). Check the currency and total refunded across payouts. An equal amount alone proves nothing.
- If someone entered a credit by hand or you are unsure, stop before recording the page. Have the bookkeeper reconcile it or the refund can count twice. If a credit is missing, hold the whole payout. If you use the export, record and verify both credits against the original invoice before booking a new payout. Never record the export over sales entered by Pier.
- Pantry 0.3.42 leaves an unmatched refund with a Stripe ID or from a shop import for the bookkeeper. Never substitute another credit or settle it with an account alone. Pantry 0.3.41 could close the wrong credit of the same amount on that sale. Updating does not correct it.
- **Reconcile every payout**, including earlier ones, even with zero waiting lines and a zero clearing balance. Check the bank deposit and trace each transaction to its invoice and each refund to the exact credit used. If a match is wrong or unclear, give the bookkeeper the references, credit IDs and balances. Leave existing entries alone. Never replay a booked payout, post an offset or pay the refund again. A paid card sale can still look open. Never collect again, enter a manual receipt or mark it paid by hand.

**Order email still needs a person.** For **Did this email go out?**, check the mail service's sent messages. Choose **It was sent** only if confirmed. Choose **It was not sent: send it now** only if sure it did not go out. Otherwise leave the question open and do not resend. A sent message does not prove delivery to the buyer.

**At the shop.** The shop keeps “Loading your basket…” in place as the page becomes interactive and hides it when the basket arrives or an error appears. No shopper loss has been established. The automated checks on each push now include the existing tests for resuming checkout. The same checkout rules apply. If the payment result is unclear, check the original payment in Stripe and ask the buyer not to pay again.

The Pantry changes are guidance only. Local checks used invented data and stand-ins for payment and stock services. They did not test Stall and Pantry together or a live shop. The limits in 0.1.26 still apply.

**Going back.** No migration, setting or permission changes. Have the owner answer waiting requests, pause agents, stop callers and the app, and back up again. Run signed v0.1.26 on the same store. Keep the current data. Both refund lines, the email controls and your answers remain. This does not undo payments, refunds, sent mail or book entries. Keep these Pantry checks handy. The older guide covers 0.3.41. The loading message can be removed while the page becomes interactive, and the push checks omit the checkout resume tests.

## 0.1.26 — 2026-12-27

The sales export now lists every part of a split refund, and an order whose email has an unclear result tells a person what to do next.

**Check your books once.** When part of a payment had already gone back and the rest was refunded after an address change, the export left out the rest and only named it under what was left out. For an order of USD 23.82 with USD 6.00 and USD 17.82 returned, the books could miss the 17.82. Both parts are now separate refunds of the same sale, each with its own Stripe reference. When the tax inside the rest is not known, the export says so. Read the export again for the days with such refunds. If somebody already entered the missing credit by hand, have your bookkeeper settle that before you record the page, or it counts twice.

**When it is not clear whether an email went out.** **Needs action** now lists the order and asks **Did this email go out?** Look among the sent messages in your mail service. Then choose **It was sent**, which mails nothing, or **It was not sent: send it now**. If you cannot tell, leave the question open. An email that the mail service refused or did not take is a different case: it says **not sent**, gives the reason when there is one, and shows a button only when the email may be sent. Your agent gets the first as `check_mail` and the second as `tell_customer`. It can neither answer nor send.

Also mended:

- A buyer who comes back from Stripe reads that no payment was taken only once Stripe has confirmed that the payment page closed. Before, a buyer who had paid could read it. When the result is not known, the shop says so and asks the buyer not to pay again.
- When a bank payment for a download fails, the basket opens again. Before, it stayed locked.
- While agents are paused, **Orders** says so and how many paid orders wait to be sent.
- For an order with a shortfall the desk now says to reserve the new goods in Pier first and then reconcile. Until then the shop offers them to everybody.
- An agent can save a collection that came in with a reviewed file.
- The guides cover a move from WooCommerce, and how to follow a card sale and each refund to its payout with Pantry 0.3.41.

What you still do by hand:

- A paid card sale can look open in Pantry until its payout is recorded. Never collect again and never mark it paid by hand.
- A payout line without the payment's own reference cannot be matched to a sale. An equal amount is no proof. Leave both open and give them to your bookkeeper. When two paid sales cannot be paired with a payout line, keep both open and never collect again.
- Record every refund of a sale before its payout. Pantry 0.3.41 can close the wrong credit when one is missing, and recording it later does not correct that. A refund without a matching credit that has a processor ID or came from the shop waits for your bookkeeper.

Limits. All tests used invented orders, with stand-ins for Stripe, Pier and the mail service. No real payout, bank or mailbox was used. A buyer with two baskets or two devices can still buy twice. The known faults listed under 0.1.24 remain.

There is no migration, setting or new permission. To go back, run 0.1.25 on the same store. Orders, payments, refunds and your answers about emails stay. Going back does not take back an email that was sent, a refund that was paid or an entry in Pantry. The older version again leaves the rest of such a split refund out of the export, keeps the basket of a failed bank payment for a download locked, and can tell a buyer who paid that no payment was taken. It has no buttons for an unclear email, so answer those questions first.

## 0.1.25 — 2026-12-25

An order confirmation whose result is unclear is never sent a second time. Before, when the mail service took the mail but its answer was lost, each repeat of the payment message sent the customer another copy.

This touches every shop that mails order confirmations. It was found in tests with invented data, and no live case is known. Also mended:

- When a parcel may already have left, agents and the owner read that. Before, they could read "No parcel was sent" or "Refused". No parcel was sent twice in our tests.
- An order whose mail or bank transfer instructions may have been sent says so, and no longer that they were not sent.
- The mail that Pier wants an update reaches the owner once, also when saving its result fails.

What to do. Agents should read `uncertain` in a refusal: with `uncertain: true` a parcel may have left, so do not repeat the call. When an order says that a mail may have been sent, look at the sent messages in your mail service before you write to the customer. Older confirmations marked as failed are not sent again either.

**Sales made elsewhere need Pier's connection to Pantry.** While Pier 0.1.12 or later is not connected to Pantry, the sales export leaves out sales from another shop and names them under what was left out. Orders of your own shop stay in it. Connect Pier to Pantry, or enter those sales by hand once. This is not new in this version, but the notes of 0.1.24 did not say it.

Limits. If the program stops after saving a confirmation and before sending it, the customer gets none. The order says that it may have been sent, and there is no button to send it again: write to the customer yourself. No real mail service was used in the tests. The known faults listed under 0.1.24 remain.

There is no migration, setting or new permission. To go back, run 0.1.24 on the same store. It shows an unclear confirmation as not sent, and sends it again if the payment message still repeats.

## 0.1.24 — 2026-12-25

A sale you make on Etsy, on Shopify or at a market now reaches your books once on either route, and Stall says plainly when it waits and why. Until now Pier entered such a sale at its own price or without the postage.

Read this first. For Pier to enter these sales at what the buyer paid you need Pier v0.1.12 or later, books kept in US dollars, and your yes: in Pier open Channels, choose the Stall connection and select Let Stall say what was paid. With an older Pier everything works as before, and Stall says what to check by hand. Either one can be updated first. Your choice of who enters the sales, in Pier under Books, Paid Stall sales, stays as it is. Never use both ways for the same day.

What an agent can now do: when Pier enters your sales, it tells Pier what the buyer paid with the postage, also when the amount becomes known later, and what went back. Pier writes one invoice for each parcel, and together they are the amount paid to the cent. The export then leaves those sales out by itself, so none counts twice. Each answer says in income.books who enters the sale, how far it is and in which currency your books are. If a sale waits because of the currency, the answer says so and what you do: look in Pantry first, enter the whole sale once at your own rate, then choose Skip in Pier. When Pier does not say which currency the books are in, the answer says that it is unknown. Pier checks the currency itself right before it sends anything.

Also mended:

- When a refund fails days after it was paid, the export said to reverse its credit. If you then paid the buyer again, sales stayed too high. It now says to keep the credit when the buyer will be paid again, and to take it back once when not.
- Ticks in the risk rules under Settings stay until you save them. Before, a click right after the page opened could be lost, and so could unsaved changes when the page read its data again. When somebody else changed the rules meanwhile, you see their change and keep yours.
- When two people send the same tracking notice by hand, the second one is told that the order changed. Before, the customer could get it twice.

There is no new grant, and no existing grant or credential gains anything. Agent clients should list the tools again.

What you still do by hand. docs/agents.md has the steps:

- Settle a sale that waits, once: look in Pantry, enter it if it is not there and no export will bring it, then choose Skip in Pier.
- An order paid in cash, by check or by bank transfer stands in the books as owed. Record its payment in Pantry, in the account the money arrived in.
- When Pier enters your sales, record a payout from Stripe in two steps: first each refund, from the Stripe account, then one entry that moves the payout to your bank. Do not use Pantry's payout import for it, or the payout is there twice.
- Tell your agent of each sale and what it paid, and of each refund. Record a parcel that comes back in Pier. Money back and goods back are two steps.
- Lower the other shop's number after each sale here. Stall's Reports, the morning list, sales by code and the payout comparison leave outside sales out: read your books for the whole business.
- Never void an invoice that a credit names. Apply the credit to it and credit only the rest.

If you go back to v0.1.23, first answer every waiting request and settle what waits in Pier. While you are back, record no sales export if Pier enters your sales: the older version lists those sales too, and they would count twice. It also gives Pier no postage for a sale you first tell it about there: add that postage once in Pantry.

Known faults that can cost money or lose a record:

- Pier and the export recognize their own entries, not yours. A sale you typed in by hand and then priced in Pier counts twice. So does the export of a day on which Pier entered sales, also when you wanted only one sale from it. And a credit typed in by hand is credited again when the export brings that refund.
- Pier enters US dollars only, and only in books kept in US dollars. Every other sale waits for you. If the export enters your sales and one is in another currency than your books, Pantry refuses it and no line in Pier names it.
- What goods cost, and your suppliers' bills, go into the books at their US dollar figure, also when the books are in another currency. USD 10.00 stands there as 10.00.
- With Pier, orders with sales tax wait. Choose the export if you collect it.
- Neither way records that Etsy or another place paid you. The sale stays owed until somebody records that payment.
- A wrong amount cannot be replaced in Stall. Correct the difference once in Pantry.
- Pier v0.1.11 can post its own US dollar list price for a sale in another currency, without a warning, and leaves out postage and refunds without goods. What it entered stays as it is after its update. Compare each such sale with its receipt and correct the difference once. The same goes for the postage of sales that Stall v0.1.23 told to a newer Pier.
- An amount stated for a sale that somebody entered in the books by hand is there twice when the export lists it under another number. Stall cannot see your books. Ask first.
- A piece you have only one of can be sold here and on Etsy in the same minutes. One of the two buyers then gets the money back. Offer such a piece in one place only.
- If a person entered a sale in Pier under another name than the place and its order number, Stall cannot see that and the call takes the goods off a second time. Pier's stock then shows too little: cancel the second order there.
- Pier keeps goods for 45 minutes. A bank debit takes days, and after those minutes a sale entered in Pier can take its goods. The payment is kept and you get a drafted refund. Before you sell your last piece somewhere else, look at the shop.
- With a Pier before v0.1.11, its screens still show a piece as free while a buyer pays for it here.
- An order to be paid by bank transfer holds no stock until you record the money. Check the stock before you ask for it.
- When goods sell out during a payment, the page the buyer comes back to says so, but the confirmation mail does not. Write to that buyer the same day. Stripe's own payment page was never tried with such an order.
- If Stripe does not answer when a payment page should close, this shop can keep its goods for up to a day longer. They come back by themselves.
- Pier's address must stay the same while orders are open. If it changes, moved orders cannot be sent from Stall, and you release the stock of canceled ones in the old Pier.
- Stall asks Stripe just before it sends a refund. A refund made in Stripe within that instant is still paid as well. Refund in one place only.
- Stall looks for refunds that failed later for 90 days. After that, check failed refunds in Stripe.
- A failed refund that you pay in another way, such as cash, stays open on the order. Note it there and do not approve a second one.
- Stall sees a bank dispute within a few minutes, not at once. A parcel that leaves in that time is gone. Stripe's fee for a dispute is not in Stall's figures: stall.payout.read lists it.
- If a dispatch reached Pier and its answer was lost, the agent's daily limit does not count that parcel. Check the parcels in Pier before you raise a limit.
- If you give money back as goodwill after making an archive, and later restore that archive, the restored shop records that refund with a share of the tax, also when it was a gift. Compare it with Stripe's record before you file.
- If your own address said stop at the relay, messages from the contact form are not forwarded to you. They stay in the desk inbox: read them there.

Back up both stores and keys. No migration. No setting or binding change.

Undo is signed v0.1.23 on the same store. Follow docs/agents.md.

## 0.1.23 — 2026-12-24

A sale you made on Etsy, on Shopify or at a market can now reach your books once, at what the buyer paid you. Until now an agent could only take such goods off the shelf.

Read this first. Choose who enters these sales, in Pier under Books, Paid Stall sales. With Entered from Stall's sales export, that export lists them with goods, postage and refunds. With Pier enters each sale when its parcel leaves, Pier enters the goods and you enter the postage. Never use both, or every sale is in the books twice. If you or the other place sell in another currency than US dollars, choose the export.

What an agent can now do: with the new grant income:elsewhere it can say what the buyer paid for each item and for postage, in which currency, and how much went back. It says so in stall.sale.elsewhere, or later with the new tool stall.sale.income, which moves no stock. Told twice, it counts once. A recorded amount never changes. stall.sales.export lists each such sale under a number that starts with E-, and names each one whose amount is missing. The answer tells the agent what Pier keeps as the price. If that differs from what the buyer paid, it says how to find the invoices and correct them once.

No existing grant or credential gains the new right. An agent that may only take goods off the shelf goes on as before, and is refused when it names an amount: nothing is recorded and you are not asked. If you approve such calls yourself, the request shows the amounts and says that they go to your books. Agent clients should list the tools again.

Also mended: when only part of an outside order could leave, the rest now leaves with the next call. Before, the answer never said that the second parcel stayed on the shelf.

What you still do by hand: tell your agent of each sale and what it paid. Record a parcel that comes back in Pier. Money back and goods back are two steps. When only part of an order leaves, send that part in Pier. If Pier enters your sales, enter the postage, and the money you gave back without a parcel. Stall's Reports, the morning list, sales by code and the payout comparison leave outside sales out: read your books for the whole business. Lower the other shop's number after each sale here.

After the update the export names the sales told before without an amount. State it only for those whose income is not in your books yet, entered by hand or by Pier.

If you go back to v0.1.22, first answer every waiting request, carry the export to the books up to today, and send in Pier what is left of an order that went out in part. The older version leaves outside sales out of the export without a word. The amounts are kept and return when you come forward.

Known faults that can cost money or lose a record:

- If Pier enters your sales, Pier v0.1.11 can post its own US dollar list price for a sale in another currency, without a warning. A cup sold for AUD 22.00 stands in the books as 24.50. Without a list price it posts nothing and waits. This also holds for this shop's own orders when it does not sell in US dollars. Choose the export, and correct what is posted once as docs/MOVE-IN.md shows.
- Pier writes one invoice for each parcel and names no currency. Add all of them up before you correct anything.
- If goods come back after you corrected an invoice, Pier credits its own price and not the corrected one. Add up once more and correct the difference.
- An amount stated for a sale that somebody entered in the books by hand is there twice. Stall cannot see your books. Ask first.
- Books take only their own currency from the export. A sale in another one is refused and named each time: enter it by hand once, with a rate that you choose.
- A piece you have only one of can be sold here and on Etsy in the same minutes. One of the two buyers then gets the money back. Offer such a piece in one place only.
- If a person entered a sale in Pier under another name than the place and its order number, Stall cannot see that and the call takes the goods off a second time. Pier's stock then shows too little: cancel the second order there.
- Pier keeps goods for 45 minutes. A bank debit takes days, and after those minutes a sale entered in Pier can take its goods. The payment is kept and you get a drafted refund. Before you sell your last piece somewhere else, look at the shop.
- With a Pier before v0.1.11, its screens still show a piece as free while a buyer pays for it here.
- An order to be paid by bank transfer holds no stock until you record the money. Check the stock before you ask for it.
- When goods sell out during a payment, the page the buyer comes back to says so, but the confirmation mail does not. Write to that buyer the same day. Stripe's own payment page was never tried with such an order.
- If Stripe does not answer when a payment page should close, this shop can keep its goods for up to a day longer. They come back by themselves.
- Pier's address must stay the same while orders are open. If it changes, moved orders cannot be sent from Stall, and you release the stock of canceled ones in the old Pier.
- Stall asks Stripe just before it sends a refund. A refund made in Stripe within that instant is still paid as well. Refund in one place only.
- Stall looks for refunds that failed later for 90 days. After that, check failed refunds in Stripe.
- A failed refund that you pay in another way, such as cash, stays open on the order. Note it there and do not approve a second one.
- Stall sees a bank dispute within a few minutes, not at once. A parcel that leaves in that time is gone. Stripe's fee for a dispute is not in Stall's figures: stall.payout.read lists it.
- If a dispatch reached Pier and its answer was lost, the agent's daily limit does not count that parcel. Check the parcels in Pier before you raise a limit.
- If you give money back as goodwill after making an archive, and later restore that archive, the restored shop records that refund with a share of the tax, also when it was a gift. Compare it with Stripe's record before you file.
- If your own address said stop at the relay, messages from the contact form are not forwarded to you. They stay in the desk inbox: read them there.

Back up both stores and keys. No migration. No setting or binding change.

Undo is signed v0.1.22 on the same store. Follow docs/agents.md.

## 0.1.22 — 2026-12-24

A shop that keeps its stock in Pier no longer sells a piece it does not have, and gives the stock back by itself when a buyer leaves or you cancel. When a customer's bank takes a payment back, the order now stops.

Read this first. If you gave Stall a restricted Stripe key, add the right to read disputes in Stripe. Without it Stall works as before, but does not notice when a bank takes a payment back. And update Pier to v0.1.11 or later. With an older Pier the shop goes on as today and tells you once, by mail and under Settings, that Pier wants an update.

While a buyer pays, Pier itself now keeps the whole basket for 45 minutes. Nobody can sell or move those pieces in Pier in that time. If Pier has too few, the buyer reads which goods are short before paying and is not charged. If Pier does not answer, nobody can pay until it does. When the buyer leaves or the time runs out, Pier has the pieces back.

When you cancel an order that was not sent, Pier has its stock back at once. You no longer release it by hand. If Pier does not answer, Stall asks again every minute. If goods have already left, Pier cancels nothing, and the order says so.

A payment that a customer disputes with their bank now shows on its order as Bank dispute open. Nothing of it can be sent, collected, refunded or replaced, by you or by an agent, until the bank decides. If you win, the order goes on by itself. If you lose, you record it, and Reports count it like a refund. Once a customer has the whole payment back, no second parcel can leave either.

Also mended: an exchange or a replacement goes only to a customer whose payment is still with the shop. A customer can ask for a return again after you answered the first request. A tax exemption that ended while a buyer was checking out is no longer used. Your rule about mail is asked again just before an agent's return mail leaves. A restored shop does not pay a refund a second time that the shop it came from had already paid.

What an agent can now do: stall.order.read says in stockInPier what became of a canceled order's stock, and marks a bank dispute in refundedInStripe. stall.work.list names bank disputes that wait for you, and says in stock.notice when Pier wants an update. stall.sale.elsewhere answers ELSEWHERE_AT_PAYMENT when a buyer here is paying for the same piece: nothing is recorded, and the agent tells the sale again later. A lost dispute counts as a refund in the sales figures. There is no new grant, and no existing grant or credential gains anything. Agent clients should list the tools again.

What you still do by hand: answer each dispute in Stripe before its date, and record a lost one on the order. If part of an order had already left when it was canceled, refund here what the customer does not get. Then, and also when a payment went back after a first parcel, cancel the rest in Pier and record there what comes back. Lower the other shop's number after each sale here.

If you go back to v0.1.21, do it when no buyer has been at the payment for 45 minutes. Settle bank disputes first: the older version cannot record a lost one, and keeps an order that you won from being sent. Wait until Pier has the stock of canceled orders back. After that you release such stock in Pier by hand again.

Known faults that can cost money or lose a record:

- A piece you have only one of can be sold here and on Etsy in the same minutes. One of the two buyers then gets the money back. Offer such a piece in one place only.
- If a person entered a sale in Pier under another name than the place and its order number, Stall cannot see that and the call takes the goods off a second time. Pier's stock then shows too little: cancel the second order there.
- Pier keeps goods for 45 minutes. A bank debit takes days, and after those minutes a sale entered in Pier can take its goods. The payment is kept and you get a drafted refund. Before you sell your last piece somewhere else, look at the shop.
- With a Pier before v0.1.11, its screens still show a piece as free while a buyer pays for it here.
- An order to be paid by bank transfer holds no stock until you record the money. Check the stock before you ask for it.
- When goods sell out during a payment, the page the buyer comes back to says so, but the confirmation mail does not. Write to that buyer the same day. Stripe's own payment page was never tried with such an order.
- If Stripe does not answer when a payment page should close, this shop can keep its goods for up to a day longer. They come back by themselves.
- Pier's address must stay the same while orders are open. If it changes, moved orders cannot be sent from Stall, and you release the stock of canceled ones in the old Pier.
- Stall asks Stripe just before it sends a refund. A refund made in Stripe within that instant is still paid as well. Refund in one place only.
- Stall looks for refunds that failed later for 90 days. After that, check failed refunds in Stripe.
- A failed refund that you pay in another way, such as cash, stays open on the order. Note it there and do not approve a second one.
- Stall sees a bank dispute within a few minutes, not at once. A parcel that leaves in that time is gone. Stripe's fee for a dispute is not in Stall's figures: stall.payout.read lists it.
- If a dispatch reached Pier and its answer was lost, the agent's daily limit does not count that parcel. Check the parcels in Pier before you raise a limit.
- If you give money back as goodwill after making an archive, and later restore that archive, the restored shop records that refund with a share of the tax, also when it was a gift. Compare it with Stripe's record before you file.
- If your own address said stop at the relay, messages from the contact form are not forwarded to you. They stay in the desk inbox: read them there.

Back up both stores and keys. No migration. No setting or binding change.

Undo is signed v0.1.21 on the same store. Follow docs/agents.md.

## 0.1.21 — 2026-12-23

A shop that also sells on Etsy, on Shopify or at a market now keeps one count, and money given back in Stripe is seen by every part of Stall and never paid a second time.

You can keep your old shop open for good. Tell your agent what sold there, with that shop's order number, and one call, stall.sale.elsewhere, takes the piece off the shelf in Pier. Nobody can then buy it here. Told twice, it counts once. The answer names the most that the other shop may still offer. If a paid order here already has the last piece, the call is refused and nothing is recorded: one of the two buyers cannot have it. If a buyer here is still paying when it sells there, that buyer's whole payment is drafted as a refund for your yes. The agent's list also names pieces on the shelf that this shop does not offer.

Money given back in Stripe itself counts at once in Reports and in every agent's figures. Until you record what it was for, the parcel stays here and no second refund can go out. If you refund in Stripe and approve a refund here in the same minute, the second does not go out: it waits until you have recorded the first. Stall now also learns when a refund that Stripe called paid fails days later. The order says so, the customer gets a mail, the money counts as yours again, and sales tax that went back with it is recorded once more, by itself. You then approve a new refund, or pay the customer another way.

A bank transfer that never comes can be closed: Stop waiting for this transfer. The buyer now gets the bank details by mail, with a short order number. That number stands on the page after payment and in the mails, and finds the order in the desk. The confirmation shows the delivery address, the tracking mail says what is in the parcel, and the mail that accepts a return says where to send it. A buyer who gave Stripe another postal code than the one you priced now reads that the shop checks it first. The agent and you both see when a buyer left a note or a gift wish.

Somebody who says stop a second time, after a new yes, is stopped again everywhere: the relay and your other tools hear it, with the right day.

The homepage promises only what Stall does today, and names what it leaves to you.

Updating from an old version has its own page now, UPGRADING.md. It says what to do in which order, what only you decide, and how to go back over several versions.

What an agent can now do: with the new grant stock:elsewhere, stall.sale.elsewhere records a sale made in another place. No existing grant or credential gains it: you give it in the Business. stall.shipment.dispatch takes a trackingNumber, and refuses one that another order already has. stall.return.list names the items a customer asks to return or exchange. stall.sales.reconcile always gives four more fields: storeCreditOrders, storeCreditNetCents, stripeNetCents and refundsToRecordCents. Use stripeNetCents to match payouts. It also names money that came in for older orders. Agent clients should list the tools again.

What you still do by hand: tell your agent of each sale in the other shop, or enter it in Pier, but never both for one sale. Lower the other shop's number after each sale here. Record what each refund made in Stripe was for. Cancel an Etsy order, take back an Etsy parcel or add a new item in Pier itself. Exchange goods only for another size or colour of the same product.

If you keep stock in Pier v0.1.10 or later and record Stall's sales export in Pantry, choose Entered from Stall's sales export in Pier's Books. Otherwise your sales stand in the books twice.

If you go back to v0.1.20, first send the tracking mail of parcels that agents sent with a number: the older version forgets that number for good. Wait two minutes for other mail, and record or clear every refund made in Stripe. The older version counts unrecorded ones as kept again, and does not notice a refund that fails later. Sales recorded for other places stay off the shelf in Pier. A bank transfer order you closed reads as waiting there.

Known faults that can cost money or lose a record:

- A piece you have only one of can be sold here and on Etsy in the same minutes. One buyer then gets the money back. Offer such a piece in one place only.
- If a person entered a sale in Pier under another name than the place and its order number, Stall cannot see that and the call takes the goods off a second time. Pier's stock then shows too little: cancel the second order there.
- Pier's own screens still show a piece as free while a buyer pays for it here. Before you sell your last piece somewhere else, look at the shop.
- An order to be paid by bank transfer holds no stock until you record the money. Check the stock before you ask for it.
- When goods sell out during a payment, the page the buyer comes back to says so, but the confirmation mail does not. Write to that buyer the same day. Stripe's own payment page was never tried with such an order.
- If Stripe does not answer when a payment page should close, its goods can stay held for up to a day longer. They come back by themselves.
- Pier's address must stay the same while moved orders are open. If it changes, they cannot be sent from Stall.
- Stall asks Stripe just before it sends a refund. A refund made in Stripe within that instant is still paid as well. Refund in one place only.
- Stall looks for refunds that failed later for 90 days. After that, check failed refunds in Stripe.
- A failed refund that you pay in another way, such as cash, stays open on the order. Note it there and do not approve a second one.
- A card dispute is not marked on its order. Stripe takes the money while the sale still counts here. stall.payout.read lists disputes, so look at each payout, and do not refund a disputed order.
- If a dispatch reached Pier and its answer was lost, the agent's daily limit does not count that parcel. Check the parcels in Pier before you raise a limit.
- If you give money back as goodwill after making an archive, and later restore that archive, the restored shop records that refund with a share of the tax, also when it was a gift. Compare it with Stripe's record before you file.
- If your own address said stop at the relay, messages from the contact form are not forwarded to you. They stay in the desk inbox: read them there.

Back up both stores and keys. No migration. No setting or binding change.

Undo is signed v0.1.20 on the same store. Follow docs/agents.md.

## 0.1.20 — 2026-12-23

A call that needs your yes now reaches you, a US shop can take live orders with sales tax, and a buyer who paid gets the goods or the money back.

Read this first if you sell in the United States. Stall can now add sales tax to live orders through your own Stripe Tax. It is off until you, the owner, turn it on under Settings, Taxed sales. Until then a shop that must collect it still pays it from its own pocket. Nothing was tried against the real Stripe: it was built from Stripe's documentation and tested against a simulated one. Make your first real order the small one under Try one small order, before customers buy. docs/SALES-TAX.md says what you need, what Stripe charges and what to do when something goes wrong.

With taxed sales on, the buyer sees the tax before they pay, Stripe Tax records it, and each refund takes its share back. Reports adds it up by state and month. If Stripe Tax does not answer, nothing is sold and nothing is charged. It works for shops that sell in US dollars, from and to the 50 states and the District of Columbia. It does not work with local pickup, bank transfer or a storefront of your own on the headless API. A state where you are not registered gets no tax.

When your company's rules make an agent wait for you, the request now stands on your Today page in Business. It says what would change: the order, the customer, the sum, the new price or the address and tax codes, with the agent's reason word for word. A No reaches the agent with your reason. Answer the requests that already wait before you update. After it a No still works on the shop's own page, but a yes to one of them runs nothing and the agent has to ask again.

While a buyer pays, the goods are theirs for 35 minutes. The next buyer reads that someone else is paying, before they pay. If a piece still goes another way in that time, such as a sale on Etsy, Stall drafts the whole refund, sales tax included, and tells you. No money goes back until you approve it. A paid order that Pier did not answer for is asked again every minute. Only the buyer's own browser or account closes their payment page early, and every open payment page keeps its turn when Stall asks Stripe who has paid.

A buyer who pays for another address than the one you priced now gets their stock at once. If postage there costs more, the order waits and you choose: send it anyway, ask the customer, or cancel. With sales tax it stays stricter: another address with another tax is not sent, and you refund the whole payment.

Moving in no longer assumes that you close the old shop. docs/MOVE-IN.md now says what stays by hand when you keep both for good, and how an agent records an Etsy sale in Pier.

What an agent can now do: with the new grant tax:read, stall.tax.inspect lists what is still missing for sales tax and stall.tax.report gives the tax by state and month. With the new grant tax:prepare, stall.tax.prepare saves the address the goods leave from and the tax codes. If your company's rules let outside actions run without asking, it saves without asking you. No agent can turn taxed sales on. No existing grant or credential gains either: the owner grants them in the Business. stall.shipment.dispatch now refuses at once, and says what to do first, when an order has a refund, open sales tax, an undecided address or no reserved stock. Before, it could ask you for a yes that did nothing. stall.work.list names orders with open tax, an undecided address or a shortage. Agent clients should list the tools again.

What you still do by hand: register with each state, file each return and pay the state. Work out the tax on orders entered by hand, draft invoices and orders moved from another shop, and on a price difference after an exchange. Release the stock of a canceled order in Pier, press Send for mail about agents' work until you say yes once, enter the postage you paid, and set the shipping rates, discounts and pages that no export of an old shop holds. A gift card balance from the old shop cannot pay here: give Goodwill credit instead.

One limit: Stall holds the mail for a parcel that an agent recorded in Pier only when Pier says an agent did it. Pier does not say so yet, so that parcel's tracking mail goes out by itself, once.

Every mend of v0.1.19 is in this version. If you come from v0.1.18 or earlier, read the notes of 0.1.19 too: they name three things to look at once.

If you go back to v0.1.19, first turn taxed sales off, or checkout takes no payment there. Then wait 35 minutes for open payment pages, or a day if you sell downloads. Settle orders with open sales tax, drafted refunds of taxed orders, orders that say Check address, and requests that wait for you. On v0.1.19 approve no refund of an order with live sales tax: it pays nothing and stays pending. Refund it in Stripe instead, and record it after you come forward again. docs/agents.md says how to free one that is stuck.

Known faults that can cost money or lose a record:

- Pier's own screens still show a piece as free while a buyer pays for it here. Before you sell your last piece somewhere else, look at the shop.
- An order to be paid by bank transfer holds no stock until you record the money. Check the stock before you ask for it.
- If Stripe does not answer when a payment page should close, its goods can stay held for up to a day longer. They come back by themselves.
- Pier's address must stay the same while moved orders are open. If it changes, they cannot be sent from Stall.
- Stall reads Stripe's refunds once a minute. If you refund part of a payment in Stripe and approve another refund in Stall within that minute, both are paid. Refund in one place only.
- Until you record a refund made in Stripe, Reports and the sales tools count that money as kept, and its sales tax stays recorded. If one you recorded fails in Stripe later, Stall does not learn of it: check failed refunds in Stripe.
- If you give money back as goodwill after making an archive, and later restore that archive, the restored shop records that refund with a share of the tax, also when it was a gift. Compare it with Stripe's record before you file.
- netRecordedCents in stall.sales.reconcile still includes store credit, which never reaches a payout. Use the sales export to match payouts.
- If your own address said stop at the relay, messages from the contact form are not forwarded to you. They stay in the desk inbox: read them there.

Back up both stores and keys. One additive migration, 0068. No setting or binding change.

Undo is signed v0.1.19 on the same store. Keep migration 0068: the older version works with it. Follow docs/agents.md.

## 0.1.19 — 2026-12-23

- **Update today.** This version only mends: it closes faults in who can read an order, in discount codes, in limits for one visitor, and in goods and downloads after a refund. There is no migration and nothing new to grant.
- **Look once, after the update:**
  - digital orders that were refunded in full, also in Stripe itself: until this update their files stayed open for up to seven days after the payment;
  - short discount codes that can be guessed: replace them with generated ones;
  - that no public shop runs on a Stripe test key.
- **What honest buyers notice:** who opens an order in another browser signs in or asks for a link. So does who placed the order before the update, also in the same browser. An order's link is mailed at most three times a day.
- A Cloudflare rate rule in front of the shop still helps against somebody with many addresses.

What is now right:

- The order page shows what was bought to the browser that checked out and to the signed-in buyer. Any other browser sees only whether the order is paid.
- A client may try ten unknown discount codes a minute. A code that exists does not count.
- One internet address can start 30 baskets and 30 checkouts and send 30 contact messages a minute, and a basket holds a limited amount of text. Buyers behind one shared address share these.
- A download closes once the whole payment went back, here or in Stripe. After a partial refund it stays open.
- An approved parcel that has not left waits when Stripe shows a refund, until a person records that refund.
- Every unpaid checkout of the last day gets its turn when Stall asks Stripe for late payments.
- The state an agent reads says which order text customers typed. Return reasons and upload file types are taken only from their lists.

No tool, grant or credential changes. The known faults listed under 0.1.18 stay as they are. If you come from v0.1.17 or earlier, read the notes of 0.1.18 first.

Back up both stores and keys; docs/BACKUP-RESTORE.md says how for a hosted shop. No migration, setting or binding change.

Undo is signed v0.1.18 on the same store. There is nothing to undo in the database, and every order, link and basket stays. None of these mends holds while you are back, so come forward again soon. Follow docs/agents.md.

## 0.1.18 — 2026-12-23

Read this first if you moved a shop in with the scripts and send through your company's mail relay. The scripts marked everybody without a marketing yes as unsubscribed, also people who only left the box empty. The first scheduled run after the update tells the relay all of them. From then on no tool of your company can send them a marketing letter, and that cannot be undone. If it would be wrong for your list, do not update yet.

Read this too if you sell in the United States: Stall collects no sales tax on live payments. It works in Stripe's test mode only, and a shop that must collect it pays it from its own pocket.

A person who says stop to any tool of your company gets no more marketing letters from Stall. Stall has one such letter, the basket reminder. After a stop it is not sent, even when it was already prepared. Everything about an order still goes: confirmation, pickup, tracking, return, exchange, refund, cancellation, the link to their orders and the sign-in link. So does your own mail about a new order.

Order mail to a buyer who opted out is no longer held. Before, Stall kept back every mail about an order once the relay had said that the buyer opted out. That was wrong for somebody who has paid. For an order held before the update, open it and press Send. Someone the relay lists as never having asked for mail still gets none.

How a stop travels depends on your mail. With the company's mail relay, Stall tells it each stop within minutes and asks it before each reminder. An opt-out there is permanent: a customer who says yes again later still gets no reminder. Without the relay your agent carries the stops between the tools, and a letter can still leave between two of its rounds. Erasing a person who said stop now waits until the relay has that stop.

Three faults of v0.1.17 are mended. Stall now says so when a tracking number is already on another order; it warns and does not block. A moved or imported order without taxCents counts its tax as unknown in every shop, no longer as 0 in a US dollar shop; an order stored before as 0 stays 0. A promotion already used in another currency stops applying, and the desk asks you to create a new one.

Ways in: Shopify, WooCommerce, Squarespace, Etsy and BigCommerce were each tried with invented files, none with a real export. Compare the counts and totals with your old shop before you cut over. docs/MOVE-IN.md says how.

What an agent can now do: with the new grant stops:read, stall.stops.read lists who said stop, when and where. With the new grant stops:write, stall.stops.take records stops said to you or to another tool. It can only add a stop, never lift one, and a yes given to Stall after that stop stays. No existing grant or credential gains either. The owner grants them in the Business, or ticks "Let this agent read who said stop to marketing mail" for a new personal credential, which covers both. Agent clients should list the tools again.

One limit: Stall holds the mail for a parcel that an agent recorded in Pier only when Pier says an agent did it. Pier does not say so yet, so that parcel's tracking mail goes out by itself, once.

What you still do by hand: collect and pay US sales tax, release the stock of a canceled order in Pier, press Send for mail about agents' work until you say yes once, enter the postage you paid, and set the shipping rates, discounts and pages that no export of an old shop holds. A gift card balance from the old shop cannot pay here: give Goodwill credit instead.

If you go back to v0.1.17, first end each promotion that was used in another currency. While you are back, import no list of unsubscribed people. If you send through the relay, buyers who said stop get no order mail there: write to them yourself, or press Send after you come forward again.

Known faults that can cost money or lose a record:

- If the buyer types another ZIP code at Stripe than in the basket, the order is paid but no stock is set aside, because postage was worked out for the first one. Open the order, choose Cancel this order and approve the refund. The buyer then orders again.
- Two people can pay for the last piece within the same minutes. The second order says that stock is short. Send another piece or cancel it.
- Pier's address must stay the same while moved orders are open. If it changes, they cannot be sent from Stall.
- Stall reads Stripe's refunds once a minute. If you refund part of a payment in Stripe and approve another refund in Stall within that minute, both are paid. Refund in one place only.
- Until you record a refund made in Stripe, Reports and the sales tools count that money as kept. If one you recorded fails in Stripe later, Stall does not learn of it: check failed refunds in Stripe. Recording a refund does not reverse tax that Stripe Tax recorded: reverse that in Stripe.
- netRecordedCents in stall.sales.reconcile still includes store credit, which never reaches a payout. Use the sales export to match payouts.
- If your own address said stop at the relay, messages from the contact form are not forwarded to you. They stay in the desk inbox: read them there.

Back up both stores and keys; docs/BACKUP-RESTORE.md now says how for a hosted shop. No migration, setting or binding change.

Undo is signed v0.1.17 on the same store. There is nothing to undo in the database. v0.1.17 keeps every stop and sends those people no reminder. Follow docs/agents.md.

## 0.1.17 — 2026-12-23

Read this first if you sell in the United States: Stall collects no sales tax on live payments. It works in Stripe's test mode only. A shop that must collect it pays it from its own pocket on every sale. Decide with your accountant before the first sale. The desk now says so before you connect Stripe and in the readiness list.

You can bring a whole shop over from Shopify, WooCommerce, Squarespace or Etsy: products with variants and photos, stock, customers with their notes and tags, dated marketing choices, past orders, and the paid orders you still have to send. One guide, docs/MOVE-IN.md, holds for all four. It says how to lose no sale on the day of the change, what does not come along, and how to go back. For Shopify, Squarespace and Etsy a script writes every file; for WooCommerce an agent does. The same old order is counted once, however its number is spelled and however often you import it. Old product and collection addresses from Shopify, WooCommerce and Squarespace lead to the same product here.

You can also leave. Customers, orders and reviews go out as ordinary CSV files, and one press prepares the full archive.

Customers now hear about their money. Stall sends one mail when a refund has gone through, when an order was canceled and paid back, and when a return or exchange is accepted, with the amount and the day. Each goes out once. While customer mail is off none is sent, and the order says so.

One yes covers the mails about agents' work. Before, you pressed once for each parcel an agent sent. Say yes on an order or in Settings and Stall sends the later ones by itself. Take it back in Settings. Tracking mail that waited more than three days, because customer mail was off, is no longer sent when you turn mail on.

Also new: tracking mail for a parcel number you type yourself, sent within minutes with no desk open; a mail to you for each order paid in the shop; a guest can ask for a link to their own orders; you can correct a mistyped address before the parcel leaves; pickup without a delivery address; a moved order can be canceled and closed. Reports shows apart what another shop was paid and what was paid with store credit.

What an agent can now do: with the new grant payouts:read, stall.payout.list and stall.payout.read give each Stripe payout line by line for the books. With the new grant sales:codes, stall.sales.by_code lists sales and refunds by checkout code for a partner programme, with no name or address. No existing grant or credential gains either. stall.sales.reconcile now gives money another shop was paid and refunds for earlier sales, stall.storefront.inspect gives the shop's address and time zone, and stall.order.read lists the new mails and whether each was sent. An agent's accepted return gives the order a new revision. Agents still cannot approve a refund, cancel an order, or say yes to customer mail. Agent clients should list the tools again.

One limit: Stall holds the mail for a parcel that an agent recorded in Pier only when Pier says an agent did it. Pier does not say so yet, so that parcel's tracking mail goes out by itself, once.

What you still do by hand: collect and pay US sales tax, release the stock of a canceled order in Pier, press Send for mail about agents' work until you say yes once, enter the postage you paid, and set the shipping rates, discounts and pages that no export of the old shop holds. A gift card balance from the old shop cannot pay here: give Goodwill credit instead, which pays for a whole order or not at all.

Known faults that can cost money or lose a record:

- If the buyer types another ZIP code at Stripe than in the basket, the order is paid but no stock is set aside, because postage was worked out for the first one. Open the order, choose Cancel this order and approve the refund. The buyer then orders again.
- Two people can pay for the last piece within the same minutes. The second order says that stock is short. Send another piece or cancel it.
- Pier's address must stay the same while moved orders are open. If it changes, they cannot be sent from Stall.
- Stall does not warn when you type one tracking number on two orders. Check it before you approve the parcel.
- Stall reads Stripe's refunds once a minute. If you refund part of a payment in Stripe and approve another refund in Stall within that minute, both are paid. Refund in one place only.
- Until you record a refund made in Stripe, Reports and the sales tools count that money as kept. If one you recorded fails in Stripe later, Stall does not learn of it. Recording it does not reverse tax that Stripe Tax recorded.
- In a US dollar shop, a moved or imported order that leaves out taxCents counts its tax as 0. Send taxCents: null when the tax is not known.
- A promotion's budget counts cents whatever the currency. If you change the market, end the old promotions and create new ones.
- netRecordedCents in stall.sales.reconcile still includes store credit, which never reaches a payout. Use the sales export to match payouts.

Back up both stores and keys. No migration, setting or binding change. After the update the mails above start by themselves for new events; nothing is sent for older ones.

Undo is signed v0.1.16 on the same store. There is nothing to undo in the database. First approve the drafted refunds you mean to pay, send parcels prepared with a typed tracking number, and wait two minutes for mail that is due. v0.1.16 keeps every record, but does not show the new mails, does not send them for what happens there, and cannot cancel a moved order from its desk. All of it is there again when you come forward. Follow docs/agents.md.

## 0.1.16 — 2026-12-23

You can see what you kept. Reports and the sales tool now show the fees Stripe took and the tax held in your prices, after refunds. A fee Stripe took in another currency, or has not booked yet, is counted as unknown, never as zero.

A shop whose prices already hold GST can name it once, as market.includedTax in src/branding.json. Each new order then records the GST inside its total, goods and postage together, and the receipt becomes a tax invoice. An order sent abroad records none. Older orders keep what they recorded.

You can get out of a paid order you cannot send. More actions → Cancel this order stops shipping, shows the customer your reason and drafts the whole refund. Money moves only when a person approves it. If a parcel has left, or Pier does not answer, nothing changes. If Stripe refuses the refund, the order says why, and canceling again drafts a replacement. Before, such a refund stayed pending for good.

Stall notices a refund you made in Stripe itself. The order says that its money does not match, with the amount, and Stall ships and refunds nothing more on it until an owner or administrator records that refund. If nothing was sent and the whole payment went back, recording it closes the order.

A refund can be marked as a lost parcel. A shop with mail switched off now says that a mail was not sent. Orders paid with a Stripe test key are marked as tests in the work list.

What an agent can now do: when you create a personal agent credential you can tick one box that lets it read the sales report and today's work list. It only reads. No existing credential or Business grant gains anything, so create a new one if you want this. stall.sales.reconcile now gives fees and tax, stall.work.list names orders with an unrecorded Stripe refund as settle_refund for a person, and stall.sales.export splits out the tax inside prices. Agents still cannot cancel an order, approve a refund or record one from Stripe. Agent clients should list the tools again.

What you still do by hand: release the stock of a canceled order in Pier, write to the customer, and enter the postage you paid.

Known money faults:

- Stall reads Stripe's refunds once a minute. If you refund part of a payment in Stripe and approve another refund in Stall within that minute, both are paid. Refund in one place only. Stripe never returns more than was paid.
- Until you record a refund made in Stripe, Reports and the sales tools count that money as kept. Record it first.
- If a refund you recorded from Stripe fails there later, Stall does not learn of it. Check failed refunds in Stripe.
- Recording a refund made in Stripe does not reverse sales tax that Stripe Tax recorded, and does not close such an order. Reverse that tax in Stripe.
- In a US dollar shop, a moved or imported order that leaves out taxCents still counts its tax as 0. Send taxCents: null when the tax is not known.
- A promotion's budget counts cents whatever the currency. If you change the market, end the old promotions and create new ones.
- The totals of stall.sales.reconcile include moved orders and store credit, which never reach this shop's payouts. Use the sales export to match payouts.

Back up both stores and keys. No migration or binding change. The one new setting, market.includedTax, is optional. After the update the first minutes can mark older orders as refunded in Stripe: these are refunds you made there before.

Undo is signed v0.1.15 on the same store. There is nothing to undo in the database. First record every order that says Refunded in Stripe, because v0.1.15 ignores that mark and would ship such an order or refund it again. v0.1.15 keeps all the money records, shows a lost parcel as goodwill and a tax invoice as a plain receipt, approves a cancellation refund drafted before, and limits the new personal credential to the two catalog reads. Orders placed there record no GST, also after going forward again. Follow docs/agents.md.

## 0.1.15 — 2026-12-22

When an agent asks for a yes, you now have 30 days to answer, or as long as your company policy says. Before, the request died with the agent's key, after about five minutes, and a longer company wait was cut short too. A shorter wait that you chose still applies. No, Stop, Pause, unpairing and removing an agent, its access or its key still end a waiting request at once.

Your yes is checked against the policy in force when you give it. If that policy forbids the act, nothing runs. If the policy changed and still asks you, the request you see runs; before, the agent had to ask again. An agent that sends the same request later gets the same request back, then its one receipt. The act runs once.

Stall now accepts a Business agent key that lasts up to 24 hours. The limit was 15 minutes. A key issued for longer than 15 minutes ends when a newer policy is adopted.

A policy already saved in the shop keeps the wait written in it, and the earlier setup form wrote one day. To get 30 days, set those waits to P30D in the policy document and save it. A Business policy keeps the wait the company set.

Requests already waiting at the update keep their short deadline. Answered in time they run. Expired ones stay expired, and the agent asks again.

Known money faults, unchanged from v0.1.14:

- In a US dollar shop, a moved or imported order that leaves out taxCents still counts its tax as 0. Send taxCents: null when the tax is not known.
- A promotion's budget counts cents whatever the currency. If you change the market, end the old promotions and create new ones.
- The totals of stall.sales.reconcile include moved orders and store credit, which never reach this shop's payouts. Use the sales export to match payouts.

Back up both stores and keys. No migration, setting or binding change. Update, then check that /.well-known/oauth-protected-resource/mcp shows bearer_max_lifetime_seconds 86400, and that a newly held call's approval.expires_at lies the policy's wait ahead.

Undo is signed v0.1.14 on the same store. There is nothing to undo in the database. A request made on v0.1.15 stays listed there, but do not answer it: a yes given after the asking key ended closes it as approval_authority_lost, nothing runs, and it stays closed after going forward again. So after an undo, tell owners not to answer old requests. One left unanswered can be answered after going forward again, while its wait lasts. v0.1.14 refuses a Business key that lasts more than 15 minutes, so the Business has to read the shop's metadata again and issue short ones. Follow docs/agents.md.

## 0.1.14 — 2026-12-22

Stall accepts the settings Business sends again. v0.1.13 refused them, because it expected an owner email that Business does not configure. Stall now takes the settings of the owner who claimed the shop. After updating, open this shop in Business and deliver its settings again.

A shop can sell in US, Australian or New Zealand dollars and deliver to those countries, set once as market in src/branding.json. A shop that sets none works as before, in US dollars to US addresses. Every order keeps the currency it was paid in on its page, mail, receipt, refund and reports. A paid order in another currency is named beside a total, never converted or added to it. Tax nobody recorded is shown as not recorded, with one exception listed below.

An agent can list each sale, refund and postage line with the tax inside it, ready for a bookkeeping tool. This needs its own new permission, sales:export.

A new shop takes its time zone from setup. The shop page no longer tells visitors to connect Pier: it says only that the shop does not take orders yet.

Limits: Stripe Tax, store credit and gift balances are US only. No GST is recorded, so a receipt is not an Australian tax invoice. Pier gets no price for an order in another currency than US dollars. Changing a shop's market does not convert saved prices. The products file of Shopify names no currency. Tested with invented shops and stand-ins for Stripe and Pier.

Known money faults:

- Earlier versions show an order in Australian or New Zealand dollars as US dollars, and can ask US shoppers for the same number in US dollars. Do not go back while such an order is open.
- In a US dollar shop, a moved or imported order that leaves out taxCents still counts its tax as 0. Send taxCents: null when the tax is not known.
- A promotion's budget counts cents whatever the currency. If you change the market, end the old promotions and create new ones.
- The totals of stall.sales.reconcile include moved orders and store credit, which never reach this shop's payouts. Use the sales export to match payouts.

Back up both stores and keys. No migration. Pause agents and stop callers. After the update deliver the settings again from the Business, then check that its agents can list a product. Clients should list the tools again. Grant sales:export only where the owner wants it: no existing grant gains it. stall.work.list can now name amounts in another currency in owedInOtherCurrencies: never add them to owedToCustomers. product.prepare on an existing SKU needs its current revision from products in GET /api/stall/state. A saved time zone stays as it is. For a shop outside the United States set market in src/branding.json before the first price, and follow docs/EXTEND-YOUR-SHOP.md.

Undo is signed v0.1.13 on the same store. It refuses the settings from Business again. A shop that only ever sold in US dollars can go back after agents are paused, work is drained and parcels are reconciled. Do not go back while orders in Australian or New Zealand dollars are open. The previous release mails and shows them with a plain dollar sign as US dollars, sells the same prices as US dollars, refuses to record a paid checkout in another currency, and refunds the right money while showing REFUND_MISMATCH. If such a shop must go back, do this first on the new version:

1. Turn off bank transfer and unpublish every product.
2. Approve draft refunds, reconcile pending ones, record transfers that arrived, send waiting mail, reconcile paid orders, and wait until each open checkout is paid or expired.
3. Disconnect Stripe in Settings. If the Stripe keys are Worker secrets, remove them too, because Disconnect does not.

While on the old version do not record transfers, invoices or staff sales, send confirmations, approve refunds or connect Stripe. After coming back connect Stripe, turn on bank transfer and publish again. Follow docs/agents.md.

## 0.1.13 — 2026-12-22

A whole Shopify shop can move in: products with variants and photos, collections, regional rates, customers, order history, old addresses, and the paid orders still to be sent, which keep their Shopify numbers. This was tested with one invented shop whose files follow Shopify’s help pages, not with a real export. What does not come across, first of all: selling to Canada or any other country, and refunds on moved orders, whose money stays with Shopify Payments, so they are paid in Shopify and only recorded in Stall. Opening stock starts from Shopify’s Available. Nobody is marked subscribed without dated proof. A message from the contact form now reaches the owner through the managed mail relay, with the shopper’s address in its text. When the relay refuses a mail, Stall shows people and agents the reason and the next step. A person can send the tracking mail for a parcel an agent sent. Agents still send no customer mail. The agent door refuses an approval that no longer matches the access it was asked under.

Back up both stores and keys. Apply 0067_agent_door_saved_authority.sql, the only migration, before the Worker. Uses rer 0.2.266. Pause agents and stop callers. Decide every Business approval held before the upgrade first: it cannot run after it. Check RER_BUSINESS_TRUST: a shop whose trust audience is self-host loses its Business agents until the audience is its own origin and Business has sent settings signed for it. An approval now lasts at most 15 minutes. Clients should list the tools again. For a move follow docs/MOVE-IN.md: close the old checkout before the last export, prepare again from those files, and from then on send moved orders only from Stall. To undo, pause, drain work, reconcile parcels and serve signed v0.1.12 over the same stores, keeping 0067. With a moved shop in it v0.1.12 still sends moved orders once, but it shows Stall’s own order IDs instead of the Shopify numbers, leaves the tax out of an item refund on a moved order, offers every regional rate to every address, answers 404 for old collection addresses and does not check history against moved orders. Do not prepare those refunds or import history there. Retiring access that has a held call can answer revocation_mismatch the first time: send it again. Coming back to v0.1.13 restores all of it. Follow docs/agents.md.

## 0.1.12 — 2026-12-22

An agent can take a new shop to its first shipped and partly refunded sale, start each day from one ordered work list, report what the week earned and take a customer’s order question to a finished cancellation. New tools set the flat shipping charge, list open work, find one customer’s orders and record a cancellation or return request. Each needs its own new grant, so no existing grant gains them. An accepted cancellation can be refunded in full before anything ships, and Stall then sends nothing more for that order. Every refund still needs a person. Stall cannot release the stock its stock tool holds after a cancellation, so release it there. A payment already partly refunded cannot use the cancellation refund. Test sales are reported apart and are never income.

Back up both stores and keys. No migration from v0.1.11. Pause agents and stop callers before upgrading. Grant shipping:publish, work:read, orders:find and returns:request only where the owner wants them. Existing grants change in four ways: refunds:prepare can also draft item refunds, returns:prepare can draft the refund of an accepted cancellation, sales:read shows recorded postage and storefront:read shows connection status and the shipping charge. The limits of v0.1.11 still stand. Pause does not cancel old work: a held or refused call can act with its original key once agents resume, and a completed one can replay, so withdraw unwanted access and quarantine old retries first. Even pier_refused can follow dispatch, so reconcile the original parcel in Pier and never resubmit. Before an undo, check the refunds export for kind cancellation. v0.1.11 does not understand those refunds, cannot approve an open one and could prepare a parcel for an order already refunded. Finish open ones and release their stock first. Then pause, drain work, reconcile parcels and serve signed v0.1.11 over the same stores with grants, receipts, reviews and revocations intact. Follow docs/agents.md.

## 0.1.11 — 2026-12-20

A Business owner can elect retrospective review for routine return acceptance and dispatch of a paid order’s full original Pier reservation. Both actions happen before review. Publication still requires prior approval or autonomous authority. Personal cases stay with people. Delegated tracking mail stays suppressed.

Pause agents and stop callers before upgrading. Existing returns:accept and fulfillment:dispatch grants and old retries can now act under review. Inventory dormant grants and held approvals, withdraw unwanted access and confirm signed policy adoption before resuming. Follow docs/agents.md. Even pier_refused can follow dispatch. Read the order and refresh the desk against the original Pier receipt without resubmitting. Back up both stores and keys. No migration from v0.1.10. For rollback pause again, drain work, reconcile parcels and serve signed v0.1.10 over the retained stores with reviews, receipts, tracking, consents, revocations and grants intact.

## 0.1.10 — 2026-12-20

Nine new scoped Business tools let an owner-sponsored agent prepare product terms, inspect and update storefront copy, publish manual collections, list paid orders, dispatch a full Pier reservation, list returns, accept routine requests and draft inspected refunds. Dispatch sends no tracking mail. People handle exceptions, inspection and refund approval. Existing grants retain their scope. Owners can choose personal and headless credential lifetimes. The agent dashboard pages through approvals and reviews.

Back up the installation. No migration is required from v0.1.9. Confirm the trusted owner address, delivered settings, policy and installed scopes before use. Keep preparation and publication on the same consent. To roll back, pause work, retire unwanted access, resolve held decisions and reconcile pending parcels with Pier before serving v0.1.9. Preserve keys, both stores, drafts, audit, approvals, receipts and revocations. Changing builds or waiting for bearer expiry does not cancel pending work.

## 0.1.9 — 2026-12-20

With explicit Business consent and company policy, catalog:publish lets an owner-sponsored agent inspect and publish an exact active, unscheduled draft saved by a person. Grant catalog:refresh on the same consent to let that agent replace only the description of an existing unscheduled listing with no pending draft. Company prices and variants stay fixed. Each physical variant on sale needs available Pier stock. Personal grants are unchanged.

Back up the installation and retain settings and grants. No migration is required from v0.1.8. Check the exact draft revision before publishing, then match publishedRevision and the public listing. Respect review and approval decisions. To roll back, pause catalog writes and serve v0.1.8 on the same stores. Retain listings, drafts, history, audit, receipts and revocations. Reconcile outstanding calls before resuming. Do not replay completed work.

## 0.1.8 — 2026-12-20

With explicit Business consent, orders:read lets an agent check one paid order by its verified UUID. refunds:prepare lets it draft a goodwill refund against the current revision. Only an authorized person can approve the refund in Stall. Personal grants remain catalog-only.

Back up the installation and preserve settings and grants. No migration is required from v0.1.7. Check discovery with each scope and confirm the refund ID after human approval. To roll back, redeploy v0.1.7 against the same database and files. Keep refund history, pending requests, access revocations and migration records. Reconcile pending refunds before retrying.

## 0.1.7 — 2026-12-20

Business agents with sales:read can use stall.sales.reconcile to compare paid orders, gross and net amounts, successful and pending refunds, dispatched units and remaining reservations by currency and shop date. Results contain totals only. Personal grants remain catalog-only.

Back up the installation and keep local settings and grants. No new migrations are required from v0.1.6. Compare the totals with Analytics for the same dates and check that a catalog-only grant cannot see sales. To roll back, redeploy v0.1.6 with the current database, files and migration history intact.

## 0.1.6 — 2026-12-17

Orders puts the customer and the next action above the item list. Date, SKU and channel filters sit in one row on desktop and open together on phones. Expand the staff tools to see notes, tags, assignment and history. Keyboard focus stays on Previous or Next as you move between orders, including at the ends of the list.

Back up the installation, then rebuild and deploy v0.1.6 with the existing settings. No database migration is required from v0.1.5. Open Orders, filter the list and check that Previous and Next keep focus. To roll back, redeploy v0.1.5 with the same settings and data.

## 0.1.5 — 2026-12-12

Business can now verify the active owner of this Stall installation. When you’re signed in, Open app takes you straight to the Shop desk. Revoking one Business access token leaves other tokens working.

After shipping, the refund form now uses the displayed order line to calculate the refund and keeps your selection when you change it.

Uses rer 0.2.245. Apply `0065_agent_installer_grants.sql` and `0066_agent_access_revocations.sql` before updating the Worker.

## 0.1.4 — 2026-12-04

- Runs on `@runeditrun/rer` 0.2.191. Company setup opens a branded Shop desk
  with optional unpublished drafts using the company’s exact Pier SKUs.
- Linked sign-in uses Stall’s installation key and an additive dependency-key custody migration.
- Deployment smoke checks owner-mail acceptance through Stall’s configured sender.
- Agents can list and read catalog products through Stall’s scoped MCP door.
- Updated agent instructions cover company setup, local proof, deployment and
  taking later releases.

## 0.1.3 — 2026-12-02

Company setup writes unpublished products with the exact Pier SKUs supplied by the installer. The owner reviews the drafts and publishes through the usual Pier stock check.

Pins `@runeditrun/rer` 0.2.179.

## 0.1.2 (2 Dec 2026)

- rer 0.2.177: setup finishes inside an agent sandbox that refuses ps

## 0.1.1 — 2026-12-02

- **Your shop's name, not Stall's.** The shop header, the page and browser titles and the signed-in shop desk print the company name from `src/branding.json` (the name `rer setup` saved, the one sign-in already shows). A Dev or Demo label still follows it, and a long name wraps at phone width.

## 0.1.0 — 2026-11-27

The first release. Stall is an online shop for US makers and small shops whose stock lives in Pier, and it runs in your own Cloudflare account.

- **Runs on rer 0.2.143.** The pinned platform moves from 0.2.79.
- **Mail optional.** `MAIL_PROVIDER=none` deploys with no sender or mail key: the owner signs in with `rer signin`, paid orders still go through, and the order shows its confirmation email was not sent (`mail_off`) without a provider being contacted. Email sign-in and invitations need a configured provider.
- **Demo follows releases.** The run-demo workflow redeploys the demo at each published release's tag (Base fc087acf), instead of on pushes to main.
- **Deployment spec current.** The managed deployment spec now lists migrations 0052–0054, and OWNER_EMAIL is no longer a public variable.

### Not in this release

CONTRACT.md tracks the Shopify-replacement contract: 32 clauses done, 56 partial and 33 missing at this release.

### Earlier work

- Shipping profiles: group products into profiles with their own zones, services, rates, pickup and local delivery. A mixed basket is quoted per service from each profile's rate for its own items, refused before payment when a line's profile does not serve the ZIP code, and bound to the profile revisions it was quoted under; assign products by grid, product editor or catalog CSV. The flat shipping charge is now the General profile.

- Let hosted Stall reach a Pier Worker on the same Cloudflare zone using public fetch routing.

- Hosted mail takes the provider and verified sender from private deployment settings.

- Use the published rer 0.2.51 package. Current package scripts and command guides replace removed queue/copy paths.

- Orders learn actual Pier dispatches on refresh and reconciliation, including partial shipments, references, dispatch times, carrier tracking and delivery state when supplied. Shipping and Settings explain where to dispatch; preparing shipping again names the existing dispatch, and connection failures retain Pier's exact reason. Order timestamps now show their time zone. Paid reservation recovery keeps its original command content and separately supplies Stripe payment evidence to Pier for its books.
- A shop on your own computer connects Stripe with its secret key alone. Stripe cannot send webhooks to a local address, so Stall confirms each payment by asking Stripe: when the customer comes back from checkout (the order page now says whether payment is confirmed), every minute for orders still awaiting payment (a scheduled check `rer dev` runs too), and on Reconcile. The form says webhooks are for an online shop and gives the steps; an online shop still needs its signing secret, and a local shop refuses one rather than accepting an invented secret. Settings shows Payment confirmations ready once the Stripe key is saved.
- Paid orders reach Pier priced: each line carries its unit price and USD, so Pier's sales order has a total and its invoice posts to the books.
- Pinned rer 0.2.48. API tests run against Pier main 28000f3.

- Connect Pier and Stripe from Stall's own page: Settings → Provider connections now has Connect Pier (Pier's address and the key Pier shows) and Connect Stripe (secret key and webhook signing secret). Stall checks each with Pier or Stripe, keeps them encrypted in its database, reads them on every request and leaves them out of backups and transfers. Server settings of the same names still take priority. No .dev.vars edit or restart is needed.

## 2026-10-16

- Published the run site at https://run-stall.com from GitHub Actions and pointed the README and guides at it.
- Built the picked kraft-tag and periwinkle design across the run site, sign-in, setup and shop.
- Added Markdown-based on-site guides and a disabled run-site deployment workflow.
- Added current-section tabs and expandable order summaries; made status, people and business-time displays readable.
- Let invited people enter local development through the same one-click sign-in as the owner, preserving invitation authority and cancellation checks.
- Updated the pinned rer package to 0.2.27.
