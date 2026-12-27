# Orders, shipping and refunds

Open **Shop desk → Orders** as an owner or administrator. **Needs action** lists the orders waiting on a person (a stock shortfall, a shipping or refund draft to approve, a payment to reconcile, or an email to the customer that [may not have arrived or did not go](#when-it-is-not-clear-whether-a-mail-went-out)); **All** lists every order. Select an order: its panel shows the customer's details, purchased lines, exact total with its currency, payment and current state, with the next step and its approval. Approvals apply to the saved revision you reviewed. If the order changes during review, refresh and review it again.

While agents are paused, on **Agents** or in your Business, the Orders page says so and how many paid orders wait to be sent. The shop goes on selling, and you can send each order here yourself. A question that an agent had asked you ends with the pause. The agent has to ask it again.

Order, payment, approval and shipment times show their time-zone abbreviation. The Orders page names the shop's saved business time zone (initially the one given at setup, or America/Chicago), so a Pier warehouse using another zone can show a different local time for the same moment.

## Follow payment and stock

Customers select products at `/shop`, enter their email, select **Review order**, then **Pay … with Stripe**. Stripe hosts payment. Card details never enter Stall. Returning to `/order` does not mark an order paid. That page shows what was bought in the browser that checked out and to the signed-in buyer. Any other browser sees only whether the order is paid. One internet address can start 30 baskets and 30 checkouts and send 30 contact messages a minute. Stall emails the owner's address once for each order paid in the shop, with the items, the total and a warning when the stock does not cover it.

| State | What to do |
| --- | --- |
| **checkout pending** or **awaiting payment** | Payment is not confirmed. The order shows until when its goods are held. Use **Reconcile** to check the existing Stripe operation. |
| **paid** | Payment has been verified. Reconcile to complete or check the Pier reservation. |
| **shortfall** | Payment arrived, but stock could not be fully reserved. Approve the refund Stall drafted, [set new goods aside in Pier](#when-the-goods-come-later) and reconcile, or review a replacement offer when zero units were reserved. Without a draft, [cancel the order](#cancel-an-order-you-cannot-send). |
| **reserved** | The paid order's stock is reserved in Pier. Pick, pack and dispatch in Pier, or arrange delivery and prepare shipping in Stall. |
| **shipped** | Pier has confirmed dispatch. Review shipping or prepare a partial refund. |

Stall checks the verified payment's session, amount and currency before recording money and reserving stock. If Pier does not answer then, Stall keeps the pieces back from other buyers and asks Pier again every minute. Keep working on the same order when resolving a shortfall.

A paid card can still have an open invoice in Pantry. [Match the payment and
each refund to Stripe's payouts](agents.md#carry-a-card-payout-to-a-bookkeeping-tool).
Never collect again, use **Record paid sale** or mark the invoice paid by hand.

### While a customer pays

The goods are held for 35 minutes from the moment the customer goes to Stripe. The shop then shows one piece less, and **On hold** when it was the last. The next buyer reads that someone else is paying for it and in how many minutes it may be free, before they pay. The payment page closes with the hold. The goods come back when the customer returns to the shop without paying, in the browser where they checked out or signed in, when the page expires, or when a bank debit fails. A bank debit that is still on its way keeps its goods for up to 14 days.

With Pier v0.1.11 or later, Pier sets the whole basket aside before the payment page opens. Nobody can sell or move those pieces there either. If Pier does not have enough, the customer reads which goods are short and how many are left, and pays nothing. If Pier does not answer, nobody can pay until it does. Stall gives Pier the SKUs and quantities. For a parcel to a known address it also gives the country, state and ZIP code, because your rules in Pier may choose the warehouse by them. It gives no name, street or email.

Pier's hold lasts 45 minutes, ten more than the payment page, so that a payment in the last minute still finds its goods. A bank debit takes days. After those 45 minutes only this shop keeps its goods, and a sale entered in Pier can take them.

An older Pier cannot do this. Stall then keeps its own hold, Pier's screens show the piece as free, and a sale entered in Pier can take it. The owner reads once by email, and under **Settings → Provider connections**, that Pier wants an update. After it, Stall uses Pier's hold at the next checkout.

An order to be paid by bank transfer holds nothing until you record the money.

A piece can still go another way, for example when the message about a payment comes after the hold is over, or when pieces are damaged. The customer who paid then gets a **shortfall**. Stall drafts the whole refund, tells you by email and puts the order first for your agent. No money goes back until you approve it.

### When the goods come later

New stock does not go to a waiting order by itself. Until you set it aside, the shop offers it to everybody. So do these right after another:

1. Enter the goods in Pier.
2. In Pier, open the order under **Sales orders** and choose **Reserve newly available stock**.
3. In Stall, open the order and choose **Reconcile**. It turns to **reserved**, and a refund that Stall drafted for the shortage goes away.

**Reconcile** alone only reads what Pier has set aside.

### When the parcel goes to another address than you priced

At `/shop` the customer types the address before they pay, and Stripe does not ask for another. A buy link, a custom storefront or an agent may know only the ZIP code. Stripe then asks for the address, and the customer can type one elsewhere. The order is paid and its stock is reserved at once. When postage there costs more, or the shop does not deliver there, the order says **Check address** and names the difference. No parcel leaves until you choose:

- **Send anyway**: you accept the postage that was paid.
- **I am asking the customer**: the order keeps waiting, and your agent sees that you are asking. **Write to …** opens the mail. If the customer wants the first ZIP code after all, use **Correct the address**.
- **More actions → Cancel this order**: this drafts the whole refund for approval.

## Ship a reserved order

Pier owns the stock and records dispatch. If you use Pier's warehouse workflow, pick, pack and dispatch the parcel there, then select **Refresh shop** in Stall. The open desk also checks every minute, and so does the shop itself while a paid order waits for its parcel. The order shows Pier's shipment references, dispatch times, carrier tracking links and delivery status when Pier supplies them. It stays **Partly shipped** until Pier confirms dispatch of all purchased quantities.

For delivery you arrange yourself, prepare each parcel in Stall.

1. Check the purchased lines and **Delivery address**. When a customer mistyped it, confirm the right one with the email on the order, then use **Correct the address** before anything leaves. Name, street and city can change. The state and postal code stay, because postage was charged for them, except that they can go back to the postal code postage was worked out for. So does the whole address of an order with calculated sales tax: refund those and let the customer order again. An internal note keeps the address the customer paid with.
2. Under **Shipping**, enter a distinct **Shipping reference** such as the tracking reference. If you bought postage yourself, add the **Tracking number for the customer** and, if you have one, the **Tracking link**. Set the quantities for this parcel and use zero to leave a line for later. Select **Prepare shipping for approval**.
3. Review the saved reference and quantities under **Parcel for approval**. Select **Approve shipping · revision …**.
4. Check **Remaining to ship** before preparing the next parcel. If Pier confirmation is pending, use **Reconcile** to recover the original dispatch before preparing another parcel.

To change a prepared parcel or refund before approval, select **Edit** and prepare it again. **Needs action** lists drafts the shop agent prepared first, each with its **Agent note**.

Approval dispatches the reviewed quantities through Pier. Stall prices shipping at checkout from your shipping profiles and keeps the service, ZIP code and charge on the order. Arrange physical delivery before approving each dispatch. [Shipping profiles](SHIPPING.md)

Stall sends the customer one tracking email per parcel, once it has a tracking number or link. A label from Pier brings its own; without one, Stall uses the tracking number you approved with the parcel. A tracking number typed as the **Shipping reference**, here or in Pier, counts too when it has a carrier's form: 12 to 34 digits, a UPS `1Z` number or a postal number such as `RA123456785US`, with or without the carrier's name before it. A parcel with none of these sends no email by itself: the order shows **Mail not sent**, and **Send tracking email** gives the customer its shipping reference. When an agent dispatched the parcel here, the order shows **Mail not sent**, and you select **Send tracking email**. The same holds for a parcel an agent recorded in Pier, once Pier says who recorded it. Pier does not say so yet, so the mail for that parcel goes out by itself. One yes covers the later ones: **Send tracking email, and later ones without asking** sends this one, and from then on Stall sends the tracking mail of agents' parcels, and the mail about returns that agents accept, by itself. An owner or administrator takes it back under **Settings → Email about agents’ work**. Mails that already waited still need a press. The same place explains a mail that the managed relay refused. **Send** appears again when the owner can clear the reason, such as turning on mail to customers. Someone who said stop is not written to again.

Before preparing or approving, Stall checks Pier for an existing dispatch. An order already shipped there names its shipment instead of offering another shipment. A revoked or unrecognized connection key shows Pier's exact reason. After a Pier restore, create a new Stall key in **Pier → Channels**, then paste it into **Stall → Settings → Connect Pier**. If the restored Pier lacks an order or a dispatch Stall already recorded, restore its original business history before shipping again. When a refresh cannot check Pier, Orders shows the reason and clearly marks its shipment information as the last recorded state.

## Offer a same-price replacement

1. Select a paid order with no stock reserved. In **Stock substitution**, choose **Find same-price replacements**, or ask the shop agent to propose them.
2. Review the original and replacement goods, quantities and price. Choose **Approve offer for shopper** to publish the offer to the shopper's private order page.
3. The shopper signs in at `/order` with their verified order email and selects **Accept replacement**. If stock or price changed, review a new offer in the order desk.
   On an order with calculated sales tax, Stall offers only goods with the same Stripe tax code.
4. The **Replacement shipment draft** shows the goods the shopper accepted and when Pier stock was rechecked. Staff use this record to arrange reservation and fulfillment.

## Cancel an order you cannot send

When the goods went another way while a customer paid, Stall has already drafted the refund: start at step 2. For any other order you cannot fill:

1. Open **More actions → Cancel this order**, enter the **Reason the customer will read** and select **Cancel order and prepare refund**.
2. Read the refund. It covers the whole payment, postage included. Select **Approve … refund · revision …**.
3. Read what the order says about its stock:
   - **Pier has its stock back.** Nothing is left to do. The goods were free again when you canceled.
   - **Pier has not answered yet.** Stall asks again every minute.
   - **Goods on this order have already left Pier.** Pier canceled nothing and Stall does not ask again. In Pier, a person cancels what is still waiting and records what comes back. If they left just as you canceled, no refund goes out: use a return, or refund the items.
   - **Release the stock Pier still holds.** Your Pier is older than v0.1.11, or the order went to another Pier. There, open the order under **Sales orders** and select **Cancel unshipped demand and release reservations**. Until then a backorder can claim the next stock you receive.

This works for any paid order that has not been sent and has no refund yet. An unapproved parcel is dropped. Stall checks Pier first: if a parcel has left, or Pier does not answer, nothing changes. If part of the payment was already refunded, refund the rest in Stripe and then [record it](#settle-a-refund-made-in-stripe), which closes the order. The reason shows on the customer's order page. Once the refund went through, the customer gets [one email](#mail-about-refunds-cancellations-and-returns) with that reason, the amount and the day.

If Stripe refuses the refund, no money moved and the order says so. Settle the cause in Stripe, then cancel again: that drafts a replacement for approval. For a payment Stall did not take, such as cash, give the money back yourself. The approval only records it.

## Settle a refund made in Stripe

If you refund a payment in Stripe's own dashboard, Stall notices within a few minutes. The order says **Refunded in Stripe**, with the amount, and Stall refuses to ship it or refund more until you settle it. A shop restored from an archive treats a refund its former installation paid later in the same way.

1. Open the order. If the refund was for goods, enter how many of each. Their price, with the sales tax added at checkout, must equal what Stripe paid back. Leave them at 0 for goodwill, postage or part of a price.
2. Enter the **Reason for the refund** and select **Record the refund from Stripe**. Only an owner or administrator can. No money and no stock moves: goods that come back need a return, or a count in Pier.
3. Stall reads the payment's refunds from Stripe and records those the order does not have. A refund you had prepared but not approved is dropped, so look again at what is still owed. If nothing was sent and the whole payment went back, the order closes as **canceled** and Pier gets its stock back, as in step 3 above.

Reports and `stall.sales.reconcile` count a Stripe refund when Stall sees it.
[The sales export](agents.md#carry-sales-to-a-bookkeeping-tool) lists it under
`leftOut` until you record it. Read the refund days again and check each part
against its own Stripe refund ID, even when the whole payment went back. Each minute Stall reads the newest 100 refunds of your Stripe account, and 100 older ones in turn, back to 90 days. For one it has not seen, open **More actions → Record a refund made in Stripe**.

Stripe's own refund leaves recorded sales tax alone. When you record the refund, Stall has Stripe Tax [take back its share](SALES-TAX.md#refunds-and-changes). Until then the tax reports still count the whole tax of that sale.

Right before Stall sends a refund, it asks Stripe what was already given back on that payment. If Stripe shows a refund that the order does not have, nothing is sent and yours is a draft again. Record the one from Stripe first, then decide what is still owed. If Stripe does not answer, nothing is sent and your approval is kept. Reconcile the order once Stripe answers.

## When a refund fails later

A refund can fail days after Stripe took it, for example because the card was closed. The money comes back to your Stripe balance and the customer has nothing. Stall notices as described above. The order says **Refund failed** with Stripe's reason, the sales totals count the money as yours again, and the customer gets one email that takes back the earlier one. Prepare a new refund and approve it, or pay the customer another way. Stall cannot record a payment made another way, so note it on the order.

If a refund made in Stripe fails before you recorded it, the order shows that too. Decide whether it is still owed, then select **Clear the failed refund**.

If Stripe Tax had taken the tax of that refund back, Stall has it counted again, because you kept the money. You do nothing for it unless the order says that its sales tax is still open.

## When a bank takes a payment back

A customer can dispute a payment with their bank, and the bank then takes the money back. Stall notices within a few minutes. The order says **Bank dispute open**, and nobody can send it, refund it or offer a replacement, your agent included.

1. Answer the dispute in Stripe before the date Stripe names.
2. If you win, the order continues by itself.
3. If you lose, the order says **Bank dispute lost**. Open it, enter a reason and select **Record the refund from Stripe**. No money moves and the customer gets no email. If only part of the order was sent, the rest stays here: release it in Pier.

An inquiry that has not taken any money does not stop the order. Goods that already left cannot be called back. A restricted Stripe key must be able to read disputes. Without that right Stall works as before, but does not notice a dispute.

## Refund one line

These refunds require a paid order with confirmed shipping. Choose **Purchased items** for one line and quantity, **Shipping only** for postage, **Lost parcel** for a parcel that never came, or **Goodwill** for any other amount. Together they cannot exceed what the customer paid. **Lost parcel** starts with everything not yet refunded, items and postage.

If the order has recorded [sales tax](SALES-TAX.md#refunds-and-changes), items and postage take their tax back with them. The amount of a lost parcel includes its share of the tax, and Stripe Tax takes that share back. For goodwill you choose: a lower price includes its share of the tax, and a gift leaves the recorded tax as it is.

If the order says that the buyer paid for another address, or that its tax can no longer be recorded, you can refund the whole payment before anything is sent. See [After payment](SALES-TAX.md#after-payment).

1. Open **More actions → Prepare a refund** on the shipped order.
2. Choose the **Refund type** and **Order line**, enter **Refund quantity** and a **Reason**, and inspect **Refund · …**. Stall checks the remaining unrefunded quantity and paid amount.
3. Select **Prepare refund**, then review the saved line, quantity, reason and amount.
4. Select **Approve … refund · revision …**. This records your approval and asks Stripe for that refund.
5. Check the refund state. **succeeded** confirms completion. Use reconciliation to retrieve a pending operation's latest result; resolve a pending refund before preparing another. For **failed** or **canceled**, inspect the existing operation in Stripe before deciding whether to prepare another refund.

A refund changes money only. Handle a physical return and any restock separately in Pier. **Activity** and **Payment, stock reservation & provider details** retain actors and provider references.

## When it is not clear whether a mail went out

Stall saves each order mail before it sends it. If the mail service's answer is lost, or its result cannot be saved, nobody knows whether the customer has it. Stall does not send it again by itself. For thirty days **Needs action** lists the order with, for example, **Confirmation email may not have arrived**, and your agent has it as a step for you.

Open the order and look for the customer among the sent messages in your mail service. Then answer **Did this email go out?**:

- **It was sent** closes the question. Nothing is mailed. The order keeps who found the mail, and when.
- **It was not sent: send it now** sends the mail once more. If that result is lost as well, the same question comes back.

If you cannot tell, leave the question open. Only a person can answer, never an agent. An order whose customer was erased asks nothing.

A mail that the mail service certainly did not take, for example because it was too busy, is different: nothing reached the customer. **Needs action** lists the order with **Confirmation email not sent**, and **Send** on the order sends it once. If the relay gives a reason for refusing mail, follow the instruction on the order and respect any stop.

## Mail about refunds, cancellations and returns

The customer gets one email, once, when:

- a refund went through: the amount, the day, the items and where the money goes back to
- an order was canceled: the same, and your reason, once its refund went through
- a return or exchange was accepted: the items, what was paid for them, the day and your explanation
- a refund that had gone through failed later: the amount, and that the shop still has to pay it

These are order mails, not marketing. The reason you type for a plain refund is a note for the shop and is not in the email. A refund made in Stripe itself is told when you record it, with the day it was made there.

Nothing is sent while mail to customers is off, and nothing goes out later by itself. The order says so under the refund. If the managed relay refused the mail because the owner has mail to customers turned off, **Mail not sent** offers the button once that has changed. When an agent accepted the return, a person sends its mail, or you gave the one yes described [above](#ship-a-reserved-order). For an order that moved here from another shop, the email says that you paid the money back there, so do that before you record it.

## Record a lost or damaged parcel claim

On an order with a recorded parcel dispatch, open **Parcel claims → Open a parcel claim**. Choose the dispatch, select lost or damaged, assign a staff member and describe the evidence. Enter the carrier claim number or insurance reference when you have it. File and follow up with the carrier or insurer directly, then use **Edit claim** to update the case in Stall.

To close the claim, record the decision and select a completed, approved refund from the original order or a separately approved, shipped order for the same customer. The claim links to the selected record. It leaves the original shipment, refund and replacement order intact. Owners, administrators, and staff with fulfillment or customer-support access can manage claims. Case actions appear in **Full order history**.

If someone changes the claim while you edit, the desk keeps your draft. Review
the latest details, choose **Use current claim revision**, then save the draft.

## Recover pending provider work

Use **Reconcile** on the existing order when a payment, reservation, shipment or refund needs attention. A recorded approval can remain pending while a provider is unavailable.

If Stripe completed an operation but its result was lost, inspect that operation in your Stripe account. Expand **More actions → Recover an existing provider operation**, verify the amount and order, and enter its existing Checkout session ID or select the saved refund and enter its Stripe refund ID. Select **Reconcile existing provider IDs**.

Keep the same order and provider operation. Creating a replacement to recover a timeout can create another payment or stock effect. Keep the original Stripe account and Pier origin for existing orders. For API recovery and retry limits, see [Commands and recovery](COMMANDS.md) and [Connections](CONNECTIONS.md).

Personal agents may prepare shipping and refund drafts for human approval. A [signed Business agent](agents.md#fulfillment-and-returns) with `orders:list` can find paid orders without customer details. With independent `fulfillment:dispatch` permission and company approval or autonomous policy, it can dispatch an untouched, fully reserved shipping order against its current revision. The parcel records the agent and uses a stable Pier command. This grants no mail authority. Leave existing desk drafts, pickups, risk holds, cancellations, split shipments and substitutions with staff. A person approves every refund and handles financial reconciliation.

An owner or administrator can select the business time zone in Settings → Shop time zone. Timestamps remain UTC in storage and exports; the desk uses the selected IANA zone and the offset at the event, including daylight saving time.

On an order, choose active staff under Responsible staff and save the assignment. Unassign there to remove the current responsibility. Assignment history keeps who changed it and when; a stale order must be refreshed before saving. Assignment gives no additional access. Archives and business exports retain this history, while a restored installation keeps its own people and permissions.

Above the status tabs, **Order filters** narrow the list by the date the order was placed (From and To, both days included), by item SKU, and to **Overdue partly shipped** orders. They combine with the status tab and the search box. Dates are calendar days in the shop's saved time zone, so an order placed late in the evening there counts on that evening's date even when its UTC date is the next day. An order is overdue when Pier shipped only part of it and Pier's latest recorded dispatch is more than 7 × 24 hours old (an unstamped dispatch counts from payment); the label never changes the order. Signed-in owners and administrators can read the same filters at `GET /api/stall/orders?from=&to=&sku=&customer=&status=&channel=&overdue=partial`, which accepts any subset.

Select **Full order history** in an order's panel to see every audited action on it (checkout, payment, stock, shipping, refund and assignment) with who and when, oldest first, plus the Stripe and Pier references the order keeps (`GET /api/stall/orders/history?orderId=`). It is a record of what Stall observed, not proof of delivery.

## Record a sale already paid outside Stall

An owner or administrator selects **Record paid sale**, chooses published items and quantities at their current prices, and enters the customer's email, name and delivery address in a country the shop ships to. Choose cash, check, bank transfer or other, the received date in the shop zone, and an optional reference. Review the exact total including configured shipping, then select **Record paid sale**. A changed price or shipping charge requires a fresh review. Keep the form and its original retry identity if a response is lost; reconcile the existing order rather than creating a replacement sale.

**Payment recorded by staff, not confirmed by a payment provider.** The recorded amount must equal the order total, and its received date cannot be in the future. Stall sends no confirmation or receipt and records `no_tax_recorded`. It reserves stock in Pier with the same recovery and shortfall handling as a storefront order. Pier receives the merchandise order and reservation, without Stripe payment evidence or your payment reference. The current Pier connector's Stripe feed excludes these staff records; the reservation and dispatch remain in Pier Orders.

Shipment approval is unchanged. On a shipped manual order, prepare and approve item, shipping or goodwill refunds under the same purchased-quantity and remaining-value limits. **Refund recorded by staff; Stall moved no money.** No processor is contacted.

## Save a draft and share an invoice

An owner, administrator or finance staff member opens **Orders → Draft orders → New draft order**, selects published catalog items, and enters the customer, delivery address and shipping service. Review the total and save. A draft keeps the currency it was priced in: after a change of market, edit and save it to price it again before you share or record it. To share the invoice, save payment instructions, choose **Get invoice link**, and send the link to the customer. Anyone with the link can read the items, amount and payment instructions for seven days. Saving an edit retires the previous link. The invoice gives the customer instructions for paying outside Stall.

Once the shop receives the full amount, choose **Record payment** on the draft, enter the received date, method and optional reference, then confirm. Stall closes the invoice and creates one paid order with the saved prices and shipping charge. The order records no tax. If the Pier reservation result is unavailable after the receipt is saved, use **Retry stock reservation** on the paid draft to recover the original reservation.

## Bank transfer checkout

The owner can open **Settings → Bank transfer**, enable the payment method and save the instructions shoppers should use. The shop’s own storefront displays the exact amount and currency, instructions and order reference after checkout. Stall attempts one email to the shopper with the same details and the link to that page, where they can check whether the shop recorded receipt. The method is available without Stripe Checkout and is withheld while Stripe Tax sales are enabled.

In **Orders → Awaiting payment**, an owner, administrator or finance staff member can enter the actual amount in the order's currency, received date in the shop time zone and an optional statement reference. Stall accepts only the exact order total, then attempts to email a confirmation. Pier stock is reserved after receipt, and shipment preparation still requires a full reservation. If the receipt was saved and Pier confirmation is pending, open the order and select **Retry bank transfer reservation**. A reserved promotion use on an unpaid bank transfer stays attached to that order until payment is recorded or the order is closed.

If the transfer never comes, select **Stop waiting for this transfer**. The order closes without a payment, its promotion use is free again, and it no longer holds up the erasure of the customer's details. The customer gets no email about it; their order page says that the order was closed. If the money arrives after all, record the receipt on the closed order in the same way.

Changes to settings apply to new orders. Pending orders keep their original instructions on this installation. Archives carry order and receipt history. Transfer settings and instructions stay on the original installation, where staff continue to record any outstanding receipts.

## Internal notes and tags

Only signed-in owners and administrators can read or write **Internal notes and tags**. Notes are append-only, with author and time; add a correction as another note. The owner can redact a note with a reason. Each note holds up to 2,000 characters; each order has up to 50 tags of up to 40 characters. These actions appear in **Full order history** and owner business exports and archives. Members, agents, shoppers and providers never receive these annotations. Customer erasure replaces note text with an attributable placeholder and removes tags and the manual payment reference, including from subsequent restored archives. It does not find text on another customer's order.

The **Channel** filter combines Online store or Manual with the other filters. Customer search matches retained email or recipient name without a separate index, across every order. Search and history endpoints require a signed-in owner or administrator; agent credentials use the existing commerce state/draft doors with internal annotations removed. Saving a new time zone relabels existing orders and date filters from the next request, without rewriting UTC times. Calendar-day filters include the whole 23- or 25-hour day across daylight saving transitions.
