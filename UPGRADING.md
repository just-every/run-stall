# Update Stall, also over several versions

Go straight from the version you run to the newest one. Do not install the versions between. Two filled synthetic shops went from 0.1.9 and from 0.1.13 to 0.1.18 this way, on a local store. Orders, refunds, returns, customer links, credit, keys, the scheduled product and the reminders came out the same as in a copy left on the old version, and no mail, refund or parcel went out a second time. The step from 0.1.24 back to 0.1.23 and forward again was tried on one store too, with sales made elsewhere, refunds and Pier v0.1.12. The whole jump to 0.1.24 was not.

Read this page as it is in the new release while the old one still runs:

```sh
git fetch https://github.com/just-every/run-stall.git refs/tags/NEW_TAG
git show FETCH_HEAD:UPGRADING.md
```

## Tell the owner first

The agent does the steps below. These are for the owner:

- **Waiting requests. Answer them all before the update.** Approve or reject every one in **Agents**. A request that still waits then runs nothing. From 0.1.12 or earlier it is refused (`approval_unbound`), from 0.1.13 or 0.1.14 it ends within minutes, and up to 0.1.19 a yes answers `approval_evidence_changed`. The agent then asks again.
- **Who can never get a letter again.** This is the one step that cannot be undone. If the shop sends through the company's mail relay and you come from 0.1.17 or earlier, the first scheduled run of the new version tells the relay everybody whom Stall holds as unsubscribed. The relay keeps that for good, for every tool of the company. Shops moved in with the scripts also hold people so who only left the box empty. [List them](#list-who-the-relay-will-be-told) before the update. If the list is wrong, stop at 0.1.17.
- **The Business.** From 0.1.13 or earlier, open the shop in the Business after the update and deliver its settings again. Until then its agents can be refused.
- **Mail that starts.** From 0.1.17 customers hear when a refund went through, an order was canceled or a return was accepted, and the owner hears of each paid order. From 0.1.21 they also hear when a refund failed later, and a bank transfer buyer gets the payment details by mail. This is for new events only. Order mail to a buyer who opted out of letters goes out again from 0.1.18.
- **Refunds made in Stripe.** From 0.1.16 the first minutes mark older orders that were refunded there. Somebody has to record each one.
- **Sales tax in the United States.** From 0.1.20 Stall can add it to live orders. It stays off until the owner turns it on. Read [docs/SALES-TAX.md](docs/SALES-TAX.md) first.
- **Pier.** From 0.1.22 Pier itself keeps the goods of a buyer who is paying, and has the stock of a canceled order back. That needs Pier v0.1.11 or later. Either one can be updated first, also while buyers pay. With an older Pier the shop goes on as before and says once that Pier wants an update.
- **Bank disputes.** From 0.1.22 an order stops when the customer's bank takes the payment back. If Stall uses a restricted Stripe key, give it the right to read disputes. Without it Stall does not notice them.
- **Sales made elsewhere.** From 0.1.23 an agent with a grant of its own can state what their buyers paid. Pier may have entered earlier ones at its own list price, or not at all. Compare them with the other place's statement and [check whole days in Pantry](docs/MOVE-IN.md#books-when-you-sell-in-two-places) before switching routes. From 0.1.24, with Pier v0.1.12 or later and your yes in Pier, Pier can enter them at what was paid, in US dollar books.
- **When.** The shop is closed for a few minutes on one computer.
- **Going back.** It is possible, also over the whole jump, and keeps every order. What was told to the relay stays told. Below 0.1.13 agents stop after you went back, until you send the policy again from the Business. Do not go below 0.1.14 while an order in Australian or New Zealand dollars is open. Read [Go back](#go-back-over-several-versions) before you say yes.

## Steps, in this order

1. Take every row of the table that is newer than your version. Do what it says under **Before the switch**, and follow [Before upgrading](docs/agents.md#before-upgrading).
2. Pause agents, stop the app and back up. `rer export` leaves out sign-ins and private settings, so on one computer also copy `.wrangler/state` and `.dev.vars` to a private place. Hosted, follow [Back up a hosted shop](docs/BACKUP-RESTORE.md#back-up-a-hosted-shop-before-an-update).
3. Rehearse and merge as in [Take an update](AGENTS.md#take-an-update). Run no copy with the live Stripe, Pier or mail settings: it would act on the same payments, stock and people.
4. Switch once, on the same stores. Both commands apply the migrations that are missing: 0067 came with 0.1.13 and 0068 with 0.1.20.
   - on one computer run `rer install`, then `rer setup` with the same owner and address. It keeps the owner and the shop, and sets `MAIL_PROVIDER` in `.dev.vars` back to `development`, which sends no mail. If you had changed that setting, set it again before `rer dev`;
   - hosted, commit and run `rer deploy` from the checkout that holds the deployment record.
5. Resume agents and let them list their tools again. Do what the table says under **After the switch**.
6. Compare with the old version: open orders, refunds, returns, one order link of a customer, the scheduled products, one agent key, and that a sign-in mail still goes out.

| Version | Before the switch | After the switch | Before you go back below it |
| --- | --- | --- | --- |
| [0.1.10](CHANGELOG.md#0110--2026-12-20) | | New: `catalog:prepare`, `storefront:refresh`, `collections:publish`, `orders:list`, `fulfillment:dispatch`, `returns:read`, `returns:accept`, `returns:prepare`, `storefront:read` | Reconcile open parcels with Pier |
| [0.1.11](CHANGELOG.md#0111--2026-12-20) | Withdraw a `returns:accept` or `fulfillment:dispatch` that nobody wants: the policy can now let both act before a review | | |
| [0.1.12](CHANGELOG.md#0112--2026-12-22) | `refunds:prepare` can now also draft item refunds, `returns:prepare` the refund of an accepted cancellation. `sales:read` shows postage, `storefront:read` the connections | New: `shipping:publish`, `work:read`, `orders:find`, `returns:request` | Finish every cancellation refund |
| [0.1.13](CHANGELOG.md#0113--2026-12-22) | Answer every waiting request. If the `audience` in `RER_BUSINESS_TRUST` is `self-host`, make it the shop's own address, or Business agents get HTTP 401 | Deliver the settings again from the Business | Read [Going back after a move](docs/MOVE-IN.md#going-back-after-a-move) if a Shopify shop moved in. See **Business policy** below |
| [0.1.14](CHANGELOG.md#0114--2026-12-22) | | Deliver the settings again from the Business. New: `sales:export` | Have no open order in another currency than US dollars |
| [0.1.15](CHANGELOG.md#0115--2026-12-22) | Answer waiting requests: they keep their short deadline | Set waits to `P30D` in the policy if you want 30 days | Answer every waiting request. The Business has to issue short keys again |
| [0.1.16](CHANGELOG.md#0116--2026-12-23) | | Record each order that says **Refunded in Stripe** | Record them all, or the older version ships or refunds them again |
| [0.1.17](CHANGELOG.md#0117--2026-12-23) | | New: `payouts:read`, `sales:codes` | Approve the drafted refunds you mean to pay, send parcels with a typed number, wait two minutes for mail |
| [0.1.18](CHANGELOG.md#0118--2026-12-23) | The owner's answer about the relay | Press **Send** on orders whose mail was held. New: `stops:read`, `stops:write` | End promotions used in another currency. Write to open buyers who said stop: the relay refuses their order mail |
| [0.1.19](CHANGELOG.md#0119--2026-12-23) | | A buyer signs in or asks for a link to see an order from another browser | Record each refund made in Stripe. Check parcels that are approved and have not left |
| [0.1.20](CHANGELOG.md#0120--2026-12-23) | Answer every waiting request | The owner decides about sales tax. New: `tax:read`, `tax:prepare` | Select **Disable taxed sales** and wait 35 minutes, or a day if you sell downloads. Settle open sales tax, drafted refunds of taxed orders and **Check address**. Answer every waiting request |
| [0.1.21](CHANGELOG.md#0121--2026-12-23) | Agree on one way to enter a sale made elsewhere: the new call or Pier, never both | Record or clear each refund that Stripe reports as failed. New: `stock:elsewhere` | Send the tracking mail of parcels that agents sent with a number. Wait two minutes for mail. Record or clear every refund made in Stripe |
| [0.1.22](CHANGELOG.md#0122--2026-12-24) | Let a restricted Stripe key read disputes | Update Pier to v0.1.11 or later if it is older. Record each order that says **Bank dispute lost**. No new permissions | Have no buyer at the payment for 45 minutes. Settle open bank disputes and record the lost ones. Wait until Pier has the stock of canceled orders back |
| [0.1.23](CHANGELOG.md#0123--2026-12-24) | Decide who enters the income of sales made elsewhere: Pier, or Stall's sales export. Never both | Look at the sales told before: the export now names each one without an amount. State it only if its income is not in the books. New: `income:elsewhere` | Answer every waiting request. Record the sales export through today only for days on the export route. Send in Pier what is left of an order that went out in part |
| [0.1.24](CHANGELOG.md#0124--2026-12-25) | If Pier shall enter sales made elsewhere, update it to v0.1.12 or later, keep the books in US dollars and select **Let Stall say what was paid** in Pier under **Channels** | Read `income.books` and `income.next`. [Settle what waits](docs/agents.md#settle-a-sale-that-waits) once. No new permissions | Answer every waiting request. Settle what waits in Pier's review queue. While you are back, record no sales export if Pier enters the sales, and add the postage of sales first told there once in Pantry |
| [0.1.25](CHANGELOG.md#0125--2026-12-25) | Answer every waiting request | An order can now say that a mail may have been sent. Look at your mail service before you write to that customer. No new permissions | The older version shows such a confirmation as not sent, and sends it again if its payment message still repeats |
| [0.1.26](CHANGELOG.md#0126--2026-12-27) | Answer every waiting request | Answer **Did this email go out?** on the orders that ask it, for mail of the last thirty days. [Read the export again](docs/agents.md#carry-sales-to-a-bookkeeping-tool) for days with a refund after an address change, and ask first whether its credit was entered by hand. No new permissions | Answer the open email questions: the older version has no buttons for them. It leaves the second part of a split refund out of the export again, and keeps the basket of a failed bank payment for a download locked |
| [0.1.27](CHANGELOG.md#0127--2026-12-27) | Answer waiting requests. Keep uncertain email questions open | [Check split refunds](docs/agents.md#carry-sales-to-a-bookkeeping-tool) with Pantry 0.3.42. Stop for manual credits, hold the whole payout for a missing credit and [reconcile every payout](docs/agents.md#carry-a-card-payout-to-a-bookkeeping-tool) even with zero clearing. Never collect again | Keep these checks. Run signed v0.1.26 on the same store with current data. It keeps both refund lines and the mail controls but loses the updated guide, stable basket status during hydration and checkout resume checks on push |
| [0.1.28](CHANGELOG.md#0128--2026-12-29) | Have the owner answer waiting requests. Keep original requests and outcomes for outside sales | [Check lost replies](docs/agents.md#record-a-sale-made-in-another-place) in Pier and `stall.sales.export`, including `leftOut`. Never replay an uncertain sale, amount, shipment or refund | Pause agents, stop callers and the app, and back up again. Use signed v0.1.27 on the same store. Preserve sales, holds, credits and original outcomes. False refusals can return. Keep unresolved work paused |

**New** names permissions that an agent gets only when the owner gives them.

### List who the relay will be told

No screen shows this list. Run this on the version before 0.1.18, in the checkout that serves the shop. It only reads. Hosted, use `stall-production-db --remote` in place of `DB --local`:

```sh
npx wrangler d1 execute DB --local --command "SELECT email, created_at FROM st_customer_consents WHERE channel='email' AND source='import' AND subscribed=0 AND proof_json IS NULL AND created_at IN (SELECT created_at FROM st_customer_suppressions WHERE channel='email') ORDER BY email"
```

It holds everybody imported as `unsubscribed`. Somebody imported as `unknown` in the same request shows up too, but is not told. Everyone who said stop in the shop itself is told as well, rightly. Compare the list with the old shop's record of who said no.

## Go back over several versions

Go straight back to the version you came from. This was tried from 0.1.18 to 0.1.9 and to 0.1.13 on the same local stores, after refunds, parcels, a return and a scheduled product. The older versions served every order, link and refund, and ran ten more days without a second mail or payment. From 0.1.24 only the step to 0.1.23 was tried.

1. Do the last column of the table, from the newest row to the first one above your old version. The details are in [Roll back with the store intact](docs/agents.md#roll-back-with-the-store-intact). Answer every waiting request.
2. Pause agents, stop the app and back up again. Do not put the older backup back: it lacks everything that happened since.
3. Take the old source. If it is older than 0.1.20, keep the newer migrations beside it and commit. The database already holds them, and `rer deploy` refuses a build that lacks one (`changed-or-uncertain-migration-history`):

   ```sh
   git switch -c back-to-old OLD_COMPANY_COMMIT
   git checkout NEW_COMPANY_COMMIT -- migrations/core
   git commit -m "Keep the applied migrations"
   ```

4. Run `rer install`, then `rer setup` or `rer deploy` as in the update. `rer deploy --put-back` refuses when the update brought a migration, as 0.1.13 and 0.1.20 do.
5. **Business policy.** Below 0.1.13 Stall reads a policy that a newer version stored as another one and refuses every renewal (`policy_stale`). Once it ends, after a few minutes, agents are refused until the owner sends the policy again: save it once more in the Business. If nobody can, run this once on the shop's database while the old version serves:

   ```sql
   UPDATE agent_door_state SET envelope=json_remove(envelope,'$.receipt_sha256') WHERE id=1
   ```

   From 0.1.21 to 0.1.20 agents went on working in the trial. If they are refused after another step back, save the policy again there too.

The hosted commands were checked against rer's own rules, without a real Cloudflare account. The limits that each section of the changelog names still hold.
