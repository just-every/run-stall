# US sales tax

**Stall adds no US sales tax until the owner turns it on.** Until then, if you must collect sales tax, every sale leaves you to pay it yourself. Decide this with your accountant before the first sale.

With taxed sales on, Stripe Tax works out the tax for the buyer's address. The buyer pays it, Stripe Tax records it, and a refund takes it back.

**Nobody has tried this with a real Stripe account or real money yet.** It was built from Stripe's documentation and tested against a simulated Stripe. Only an earlier version was tried once in Stripe's test mode. Make your first real order the small one of [Try one small order](#try-one-small-order), before customers buy.

## What you need first

Open **Settings → Taxed sales**. It lists what is still missing. An agent can prepare the address and the tax codes. Only the owner can turn taxed sales on.

1. A shop that sells in US dollars and ships from the United States.
2. Stripe connected in **Settings → Provider connections**. A restricted key must be able to read the account and read and write Tax.
3. In Stripe, under **Tax → Settings**: your head office address and a preset tax code.
4. A sales tax registration with each state where you must collect. Register with the state first. Then add it in Stripe under **Tax → Registrations**.
5. The US address your goods leave from.
6. A Stripe tax code for each product you sell, and for each variant with its own SKU. A product without one cannot be bought while taxed sales are on.

Then select **Review connected account**, read what you agree to, and select **Enable taxed sales**. Your yes covers one Stripe account and one kind of key, test or live.

A payment page that a buyer opened before you turned taxed sales on stays payable without tax: for up to 35 minutes, or a day when the order is downloads only. A page opened on Stall 0.1.19 or older stays open for up to a day.

## What Stripe charges

Stripe charges for Stripe Tax. As far as Stall knows, in December 2026 that was $0.50 for each paid order sent to a state where you are registered, with 10 calculations included, and $0.05 for each further calculation. Stall asks for a calculation each time a buyer reviews the tax, also when the buyer then does not pay. A refund does not give the fee back. Stripe sets the price: read [stripe.com/tax/pricing](https://stripe.com/tax/pricing) first.

One visitor can ask for at most 20 calculations a minute.

## What stays yours

Stall does not register you, file returns, pay a state or give tax advice. You still:

- decide with your accountant in which states you must collect
- register with each state, and add the registration in Stripe
- choose the right Stripe tax code for each product
- file each state's return and pay the state: the tax you collect is not your income
- watch when your sales oblige you to register in another state

## How a sale runs

1. **Quote.** The buyer enters their address, agrees that it goes to your Stripe account, and selects **Calculate sales tax**. Stall shows the tax and the total before payment. A changed basket, discount, postage, address or tax setting needs a new quote.
2. **Payment.** Stripe's payment page charges the total the buyer reviewed, with sales tax as its own line. When Stall already has the whole address, Stripe's page does not ask for it again. Otherwise it asks, and tells the buyer to enter the same one. [The goods are held](ORDERS.md#while-a-customer-pays) while the buyer pays.
3. **Record.** After the payment, Stripe Tax records the tax. Only then does Stall reserve the stock in Pier, or release a download. The order names the Stripe tax transaction.

### States where you are not registered

The sale goes through with no sales tax. Stripe calculates none for a state you have not added. If you should have been registered there, you pay that tax yourself.

### Tax-free buyers

Record the evidence you reviewed under **Tax settings → Customer exemption evidence**: the buyer's email, the state, your reference and the last valid day. The buyer pays no tax only when they sign in with that email and the order goes to that state. A guest pays the tax. Evidence that is expired, revoked or restored from an archive does not count. Review restored evidence again before you use it.

## When something goes wrong

### Before payment

Nothing is charged. Stall never guesses a rate or sells the order without its tax.

| What happened | What the buyer reads | What you do |
| --- | --- | --- |
| Stripe Tax does not answer | "Sales tax could not be worked out just now, so this order can't be paid yet. Nothing was charged. Try again in a minute." | Nothing, if it passes. |
| A tax code, a Stripe setting or the key is wrong | "This shop can't work out sales tax for this order at the moment, so it can't be paid yet. Nothing was charged. Contact the shop." | Read the reason under **Settings → Taxed sales** and correct it. |
| Stripe cannot place the address | "Stripe Tax cannot place this delivery address. Check the street, city, state and ZIP code." | Nothing. The buyer corrects the address. |
| Your shop was restored, or its key changed between test and live | "The shop is reviewing its sales tax settings, so it can't take payments at the moment. Nothing was charged. Contact the shop." | Review taxed sales again under **Settings**. Until then checkout takes no payment. |

**Settings → Taxed sales** shows since when buyers could not pay, how often it failed and why. The notice goes away with the next quote that works.

### After payment

The order says why Stripe does not hold its tax yet, and **Settings → Taxed sales** lists it. Do not send the order while its tax is open. Stall asks Stripe again every minute for an hour, then twice an hour. You act only in these cases:

| What the order says | What you do |
| --- | --- |
| The address paid in Stripe differs, and its tax is not known to be the same | Refund the whole payment: [prepare a refund](ORDERS.md#refund-one-line) of the type **Paid to a different address**. The buyer checks out again. |
| The calculation ran out and a new one gives another amount | Refund the whole payment with the type **Whole payment · sales tax not recorded**, or settle the sale by hand with your accountant. |
| An earlier request may already have recorded the tax | In Stripe, open **Tax → Transactions** and look for the reference the order names. Enter the transaction ID in Stall. Stall checks that it belongs to the order. If Stripe shows no such transaction, select **Reconcile** on the order. |
| Stripe's record does not match the order | Compare both in Stripe and settle the order by hand with your accountant. |

**The address at Stripe is written differently.** Stall asks Stripe Tax again for the address the buyer entered there. The order continues if the state and the five-digit ZIP code are the same and the tax is the same to the cent. Otherwise Stall reserves nothing, records no tax and asks you to refund the whole payment.

**The goods are gone.** A piece can sell elsewhere while the buyer pays. Stripe then holds the tax of an order you cannot send. Stall drafts the refund of the whole payment, tax included, and tells you. Once you approve it, Stripe takes back exactly the tax it recorded.

**A registration starts or ends.** Stall reads your registrations at Stripe with each new quote. A quote can open a payment page for one hour. That page stays payable for up to 35 minutes, or a day when the order is downloads only. Until then, a buyer can still pay the tax they reviewed before the change.

**The calculation has expired.** If the calculation runs out before Stripe records it, Stall asks for a new one for the day of the payment. The order continues only if the tax is the same to the cent.

**The key changed.** An order's tax stays with the Stripe account, and the kind of key, that worked it out. Reconnect the original key to record or refund it.

## Refunds and changes

Stripe Tax takes tax back only after the refund itself succeeded. If that request fails, Stall repeats it as described above.

| What you do | What happens to the tax |
| --- | --- |
| Refund purchased items | The tax of those items goes back to the buyer with them. |
| Refund shipping | The tax on that part of the postage goes back with it. |
| Cancel an unsent order | The whole payment goes back, all its tax included. |
| Refund a lost parcel | The amount includes its share of the tax. Stripe takes that share back. |
| Lower the price afterwards (goodwill with its tax share) | The amount includes its share of the tax. Stripe takes that share back. |
| Give a gift, such as for a late parcel (goodwill, tax unchanged) | The recorded tax stays. You still owe it to the state. |
| Refund in Stripe itself, then [record it here](ORDERS.md#settle-a-refund-made-in-stripe) | Stripe's own refund leaves the tax alone. When you record it, Stall has the share taken back. If you name the goods, or the amount matches one inspected return, exactly the tax of those items goes back. If the tax was never recorded because the address changed, there is none to take back, and the order is settled once the whole payment is back. |
| A refund fails later at Stripe | You kept the money, so you owe the tax again. Stall has Stripe Tax cancel what it took back and lists that as an adjustment on that day. If Stripe refuses, the order says **Sales tax pending** and why. |
| Accept an exchange | Nothing changes. The replacement must have the same Stripe tax code. Otherwise refuse the exchange, refund the return, and let the customer order again. |
| Offer a [replacement](ORDERS.md#offer-a-same-price-replacement) | Nothing changes. Stall offers only goods with the same price and the same tax code. |
| Settle a price difference after an exchange | A person prepares it as goodwill with its tax share. |
| Correct the delivery address | Not possible on a taxed order. Refund it and let the customer order again. |

After a refund that took a share of the tax, an item may have less left than its full price. Stall then refuses to refund it as an item. Refund what is left as goodwill with its tax share.

Stall can cancel or refund a taxed order only once its tax is recorded. The one exception is the refund of the whole payment for a changed address or a calculation that ran out.

## Reports

**Settings → Sales tax reports** adds up what Stripe holds for the days you choose, in the shop's time zone:

- tax collected and taken back, by state and by month
- the counties, cities and districts Stripe names, and each transaction with its order

A sale that was recorded late counts on the day it was paid. A refund counts on the day Stripe took the tax back. That can be a later month than the sale.

From your first live taxed order on, the report leaves out orders paid in Stripe's test mode, and says how many records that were.

Orders whose tax is still open are not in the report. It says how many there are. Settle them before you file.

Download the report as a CSV file by state, month, jurisdiction or transaction. The `to` day is not included. An agent reads the same sums per month and state with [`stall.tax.report`](agents.md#prepare-live-sales-tax-for-the-owner), where the last day is included.

The report leaves out orders you entered by hand, bank transfers, orders moved from another shop and every sale from before you turned taxed sales on. Add their figures yourself. The same sales are missing from the state thresholds you can set as a warning, so you may reach a real threshold before Stall warns you.

You can enter sales that a marketplace taxed for you. They have their own rows and totals and do count toward the thresholds.

## What works while taxed sales are on

| Sale | Works? |
| --- | --- |
| Shop that sells in another currency | No. Taxed sales cannot be turned on. |
| Delivery outside the 50 states and the District of Columbia | No. Checkout refuses Canada, Puerto Rico, other US territories and military addresses (AA, AE, AP). |
| Card payment through Stripe, with or without a discount code | Yes. Tax is worked out on the discounted price and postage. |
| Local delivery | Yes. |
| Local pickup | No. The buyer must choose delivery. |
| Digital goods only | Yes, by the billing address. The download opens once the tax is recorded. |
| Digital and physical goods together | Yes, by the delivery address. |
| Store credit | Yes, when it pays for the whole order, tax included. Not for digital goods. |
| Gift cards | No. They cannot pay at checkout, with or without tax. |
| Bank transfer | No. Checkout does not offer it. |
| Buy links and Buy Buttons | Yes. The buyer reviews the tax in Stall's checkout. |
| Reorders and restored baskets | Yes, with a new quote. |
| [Headless storefronts](HEADLESS-API.md) | No. Their checkout is refused with `TAX_QUOTE_REQUIRED`. |
| Orders entered by hand and draft invoices | They work, without tax. |
| Orders moved from another shop | They keep the tax the old shop collected. Stripe Tax does not learn of them, nor of their refunds. |

## Try one small order

1. Turn on taxed sales.
2. Open your own shop as a customer. Order one cheap item to a real address in a state where you are registered. Write down the sales tax that the page shows.
3. Pay with your own card. The amount on Stripe's payment page must be the total you reviewed.
4. Open the order in Stall. Its tax must be the tax you wrote down, and it must name a Stripe tax transaction.
5. In Stripe, open **Tax → Transactions**. You must see one transaction with that amount. Its reference is `stall-tax-sale-` and the order number.
6. [Cancel the order](ORDERS.md#cancel-an-order-you-cannot-send) and approve the refund. Stripe must then show a reversal of the whole amount, and the report in Stall must show zero tax for that state.
7. If anything differs, turn taxed sales off again and settle that order in Stripe by hand.

Stripe keeps its fee for this order.

## Turn it off

Under **Settings → Taxed sales**, open **Stop adding sales tax at checkout** and select **Disable taxed sales**. New sales then carry no sales tax, and if you must collect it, you pay it yourself.

These remain:

- Paid orders keep their tax. Refunds still take it back.
- A payment page opened with tax stays payable, and its tax is still recorded.
- Your reports, tax codes, ship-from address and exemption evidence stay.
- Your registrations with the states and in Stripe stay. You still file and pay for what you collected.

Keep the same Stripe account and key connected while such orders can still be refunded.

After you restore the archive of a shop that used taxed sales, they wait for the owner's new yes. Stall does not repeat a tax request that came with the archive. The old shop may also have recorded a sale or a refund after the archive was made. Stripe then refuses to record it twice. Enter the original Stripe transaction ID where an order asks for it.

## Why this was test mode only

Taxed sales arrived on 25 and 26 October 2026 as a first part that accepted only a Stripe test account. Nobody had approved or tried it with live payments. Simply lifting that limit would have put money at risk. Each cause is now handled:

- **A lost answer left an order without recorded tax for good.** Stall now sends the same request again, under a reference Stripe accepts only once. If Stripe refuses it, the order asks the owner for the original transaction ID.
- **An address typed differently at Stripe refused a paid order, even when the tax was the same.** Stripe now works out the tax again for that address, and the order continues when state, ZIP code and tax are the same.
- **A state without a registration refused the sale.** The sale now goes through with no tax and is reported that way.
- **A calculation could expire between the payment page and the payment.** A quote must now outlast the payment page, and an expired calculation is replaced only by one with the same tax.
- **Lost parcels and refunds made in Stripe left the tax with the state.** Their share of the tax is now taken back.
- **A change of key between test and live was not noticed.** Checkout now stops until the owner reviews taxed sales again, and each order remembers which kind of key worked out its tax.

This is proven against a simulated Stripe. It is not proven with a live payment.
