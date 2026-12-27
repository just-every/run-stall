# Move products into Stall

Stall accepts BigCommerce, Squarespace Commerce and WooCommerce product exports,
Shopify's own product export, and complete native catalog files.
Use **Edit complete catalog fields** in the bulk editor to change
existing products and collections together, or use the native file format.

Prices here are in US dollars, the currency of a shop that names no
[market](EXTEND-YOUR-SHOP.md#set-the-currency-and-delivery-countries). A shop
with a market brings prices in its own currency instead. Set the market first:
these product files name no currency, and Stall converts nothing.

## Move in from WooCommerce

In WordPress, open **Products → All Products → Export** and choose **Generate
CSV** with all columns and the default custom-meta setting. Upload the downloaded
`wc-product-export-….csv` directly to **Shop desk → Move in** as an owner or
administrator. Stall recognizes the English-language headers in the built-in
export. [WooCommerce's export guide](https://woocommerce.com/document/product-csv-importer-exporter/#export)

A file with **variable products** brings the whole shop. A file of simple
products alone stages drafts.

### A shop with variable products

Keep each variable product and its variations in the same file, of at most
512 KiB. Connect Pier first.

- A variable product becomes one product with variants. Prices, sale prices
  without dates, weights, categories, tags, photos and descriptions come along.
  A variation without its own weight or cost takes the parent's.
- Your approval publishes products that were live in WooCommerce when Pier has
  every SKU. Drafts, private and hidden products arrive as drafts, and so does a
  product with a SKU Pier does not know.
- Every variation needs its own SKU. A variation without one, a shared SKU, a
  SKU with spaces, and "any colour" sold under one SKU are named in the preview.
  Mend them in WooCommerce and export again.
- A sale with dates is not a price: the product comes at its regular price and
  the preview names it. An automatic promotion with an end date takes the money
  off in the basket, and the product page keeps the regular price. To show the
  lower price there, lower the price, put the regular one under **Compare-at price**,
  and set both back yourself on the day the sale ends.
- **Copy photos** fetches each photo while the old site still answers. Do it
  before you apply.
- Virtual, downloadable, grouped and external products do not move.
- No quantity is read. The preview names products without a count, products
  that share one count between variations, and products WooCommerce keeps
  selling below zero. Stall stops at zero.
- `/product/…` and `/product-category/…` addresses lead to the same product or
  collection here when the name matches. The file does not hold the old
  addresses, so compare the old sitemap with your product list. Import a redirect
  for each one that differs; the redirect file below takes any old path.
  Only the path counts: a link with `?attribute_pa_size=…` opens the product with
  no size chosen, and a short link such as `/?p=592` opens the front page.

### A shop with simple products only

Use up to 200 rows and 256 KiB per file. Run a dry run, review the changes, explicitly exclude any rejected rows, and
select **Apply reviewed import**. Use **Resume apply** until complete. Stall
stages physical **simple** products with a positive **Regular price**, an
existing or planned Pier **SKU**, a **Name**, and a plain-text **Description**
(falling back to **Short description**). Product **ID** identifies the source row
in the preview and journal. Rows with missing SKUs, duplicate IDs or SKUs, and
unsupported types such as grouped and downloadable products are reported by CSV
line. Rows that conflict with a native listing, including a SKU or handle
already in use, are listed for review so the rest of the file can be staged.
Expand **WooCommerce field coverage** in the dry run to see every
populated column kept only in the source, including extension columns, and
which descriptions were converted to plain text. Customers and orders use separate exports.
Review and approve staged listings in **Products** after confirming their SKUs
in Pier.

The journal retains the field coverage, row outcomes, and undo controls.
Use **Download original WooCommerce CSV** to recover the exact uploaded file.
Uploading the same file with the same namespace reopens the existing review and
job. If a later product edit stops a partial apply, review undo for the existing
job and run a new dry run with a new source namespace. A sample is in
[fixtures/woocommerce-products.csv](../fixtures/woocommerce-products.csv).

## Move a whole shop

One order of work and one set of rules hold for every shop service. What differs
is below, under [Shopify](#from-shopify), [WooCommerce](#from-woocommerce),
[Squarespace](#from-squarespace) and [Etsy](#from-etsy).

**The old shop may stay open.** You can close it on the day you change over, keep
it for a while, or run both for good. The steps hold for all three, and say
where one differs. While both sell, [this stays by hand](#keep-both-shops-open).

**First decide about sales tax.** Stall adds no US sales tax until the owner
turns it on. A shop that must collect it pays it from its own pocket on every
sale until then. Turning it on needs Stripe Tax, a registration with each state,
the address goods leave from and a tax code for each product. Nobody has tried it
with real money yet. Read [US sales tax](SALES-TAX.md) and settle this with your
accountant before anything else. If you cannot, stay where you are.

An agent can do the preparation and the checks from exported files. Each upload
and approval is made by a signed-in owner or administrator, because it changes
customers, consent, money records or the public shop.

A shop outside the United States sets its
[market](EXTEND-YOUR-SHOP.md#set-the-currency-and-delivery-countries) and its
time zone before step 3. The scripts read that market. They write the
currency on every order (`movedFrom.currency` on an open order, `currency` on a
history row), and Stall refuses an order in any currency but the shop's own. An
order without one is in US dollars. A price outside the United States
usually holds its tax already, such as GST. Those orders keep their full totals
and say `taxCents: null`, which means not recorded; how much of each was tax stays
in the export. An omitted `taxCents` says the same in every shop. Write 0 only when
the old shop took no tax.

1. **Export** everything the old shop lets you have. Write down by hand what no
   export holds: shipping rates, discount rules, who belongs to a collection,
   pages, and returns on their way.
2. **Mend the source.** Give every product and variant its own SKU, of letters,
   digits, dot, underscore, colon and dash. The preview names each row that has
   none, or that shares one.
3. **Prepare** the files. Exclude erased contacts from each import, including
   late additions. Check that the old shop's payments add up across history,
   open orders, orders that finish in the old shop and orders
   without an email address. If the old shop goes on selling, name each paid order
   that is not sent yet as one that finishes there. Its units then stay out of the
   opening stock below.
4. **Prepare stock.** Bring items into Pier at zero through its reviewed import.
   Opening stock is what the old shop could still sell, plus the units in the
   paid orders that move. Those orders reserve their own share, so what can be
   sold stays the same. A count below zero opens at zero. Count by hand whatever
   the old shop did not count. Published products sell from the moment their
   stock is in, including units promised to open orders. Keep the counted
   quantities for step 7.
5. **Products.** Upload the product file to **Shop desk → Move in**, preview,
   copy the photos while the old shop still answers, preview again and apply.
   Then the collections as a [native catalog file](#complete-native-catalog-files).
6. **Rates, promotions, redirects.** One service per region under **Shipping**,
   each promotion by hand, then the [redirect file](#import-shopify-product-redirects).
7. **Change over.** Keep buyers out of the new shop while you set stock. If
   the old shop stops selling, close its checkout, export once more and prepare
   the final files. Import the counted stock in Pier from `pier-*.csv`, then
   immediately open **Bring in paid orders still to be sent** in Stall. Check
   the order numbers and total, move them and verify their reservations in
   Pier before importing people or history. Send moved orders only from Stall.
   Marking them sent in the old shop can send a second message. If stock arrives
   later, [reserve it in Pier](ORDERS.md#when-the-goods-come-later) first.

   If [both shops keep selling](#keep-both-shops-open), import only the stock
   still available. Move no paid orders. Each shop sends and refunds its own.
8. **Marketing.** Carry every stop. Keep `unsubscribed` for people who said
   stop. It stops marketing across the company and cannot be taken back at
   its mail relay. Change a no that may be an empty box to `unknown` before
   import. A yes needs its date and place and the owner's confirmation.
9. **People and past orders.** In **Shop desk → Move in → Bring in customers,
   marketing choices and past orders**, choose every `customers-N.json`,
   `consent-N.json` and `history-N.json` together. Type the name of the old shop
   system, and the same name each time. Compare the counts with `report.json`,
   approve once, and the files go in one after another. If one is refused, the
   page names it and continues from there. A customer is one email address,
   however it is written. An order is one old number, with or without its `#`:
   it comes in once, as history or as an open order, never as both.
10. **Look for late orders**, once the old checkout is closed. Someone who had the
    payment page open can still pay after your last export. Note its newest order number, and look in the old
    shop again the same day and the next mornings. Export a higher number once
    more, prepare a file with only that order and record it the same way: the
    ones already here are not doubled. Until then the new shop can sell the same
    last piece. If it does, decide whose order to
    [cancel](ORDERS.md#cancel-an-order-you-cannot-send).
11. **Move the address last.** Stall takes orders at its own address only. If the
    old shop stays open, leave its address alone and give this shop another one,
    such as `shop.` in front of your domain. Otherwise let the old one, such as
    `www`, *forward* there and keep the rest of the address, so old product and
    collection links lead on to the same product. When the shop
    itself moves from a trial address to its own, connect it in Pier again under
    the new address and save the new key in Stall. Register Stripe's webhook at
    the final address, and pair the business's agent only then: a pairing made at
    the trial address is refused at the new one. Pier itself needs its
    final address before step 7: an order keeps the Pier it was reserved in, and
    cannot be sent once that address changes.

An open order keeps its old number, date, prices, discount, shipping, tax
and note. No confirmation is sent. Moving the same order again returns the
order that is already here; different details are refused. For a present, add
`"giftReceipt": true` inside `movedFrom`; its packing slip then shows no prices.
When you type its parcel number yourself and that number is not a carrier's, the
order shows **Mail not sent**: press **Send tracking email**.

Its money stays with the old shop's payment provider. **Refund or cancel it
there first**, then record the result in Stall. This moves no money. Check the
[order mail status](ORDERS.md#when-it-is-not-clear-whether-a-mail-went-out)
before telling the customer. A moved order or paid history in the sales
export's `leftOut` needs no second sale or collection.

These finish in the old shop: orders to a country this shop does not deliver to,
orders in another currency, unpaid orders even when already sent, partly sent or
partly refunded orders, cancelled orders whose money is not back with the
customer, orders with an item without its own SKU, and any order with a return on
its way. Name those last ones when you prepare; a name that is not in the export
stops the script. Import each as history when it has settled. Keep your access
to the old shop at least until then.

### Keep both shops open

Stall has no connection to another shop service. The shelf is one, and the two
counts agree only while someone corrects them:

- After every sale in the other shop, take the piece off the shelf in Pier at
  once. An agent of a paired Business does it with one call,
  [`stall.sale.elsewhere`](agents.md#record-a-sale-made-in-another-place). Without
  one, a person enters a sales order in Pier, or an agent with Pier's own tools
  follows [the steps written for Etsy](#record-an-etsy-sale-as-an-agent), with the
  other shop's name and order number in place of Etsy's. Take one way for each
  sale. The shop here shows the lower count as soon as Pier has reserved the piece.
  Do not enter the sale in Stall: it would count as this shop's own.
- After every sale here, lower the quantity in the other shop.
- A piece there is only one of can be sold twice in the time between, also while a
  buyer here is [at the payment](ORDERS.md#while-a-customer-pays). If that buyer
  pays, one of the two cannot have it: refund one of them. To avoid it, offer the piece
  in one place.
- Each shop sends, refunds and taxes its own orders. The other shop's fees, payouts
  and tax are not in Stall's figures. When you work out what you owe a state, add
  both.
- A stop to marketing mail said in one shop counts for both. Carry it over the same
  day, and before any letter goes out.
- A discount code or a gift card of one shop is not known to the other.

#### Books when you sell in two places

**Use Stall's sales export from the first sale**, including checkout here in US dollars.
In Pier choose **Books → Paid Stall sales → Entered from Stall's sales export**. Pier
still handles stock and cost. Choose one way to enter income for both this shop and
sales your agent records elsewhere. A sale showing in Stall need not be in Pantry yet.

**Before changing over**, choose the first whole day in the shop's time zone with your
bookkeeper. For every day you plan to export, check all orders for hand entries,
earlier Pier invoices and credits. Include parcels still waiting to be priced or sent.
Keep older orders and their later refunds together on their original route. If a day
mixes routes, stop and reconcile it before recording anything. Changing the setting
cannot undo an invoice.

##### Find the sale before entering a price or choosing Skip

1. Open the order in Pier. Search Pantry invoices for the first 18 characters of the
   Pier order ID. Check the `PIER-INV-` invoices and the note `Your order Etsy 3344556677`
   using your own place and number. Look for hand entries too. For checkout search
   the first 18 characters of the Stall order ID. For an outside sale also look up the
   export's `E-` number. Confirm the full order before acting on a match.
2. Open the matching invoices and check existing credits against them. Two parcels
   are one order. Wait for the last parcel and Pier's next sync before settling a
   difference. Add all the invoices and subtract all credits once. Compare with what
   the buyer paid for goods and postage less money actually returned, in the same currency.
3. If it balances, leave the money alone. **Never price an order you already entered.**
   An AUD 22 Etsy sale entered by hand and then priced in Pier became AUD 44.
   If a credit already covers the extra AUD 22, another would reduce the sale to zero.
   Equal amounts can be two parcels. Match the manual references, Pier order,
   dispatches, invoices and credits before assuming a duplicate. Never void an
   invoice on amount alone or one named by a credit. Have your bookkeeper correct
   only the difference. Check again after the next sync and any return.

For outside sales with Pier's sales contract 1, open **Channels**, choose the
Stall connection and select **Let Stall say what was paid** if you want Pier to
accept amounts and refunds. This is separate from the agent's `income:elsewhere`
grant. Without approval the agent can still take stock off the shelf. After the
checks above, have the authorized agent repeat any waiting call. Ask for
`income.books.enteredBy` on the order. Pier uses UTC dates for export coverage
and Stall uses shop dates for reports. Check both days near midnight. If the
route is unclear or Pier is offline, wait and read the period again.

##### Entered from Stall's sales export

Have your agent [record the export](agents.md#carry-sales-to-a-bookkeeping-tool) first
in Pantry books kept in the sale's currency. Check that the sale arrived before recording
refunds. Record the export again after each refund, including its day. Never enter the
same money by hand or price it in Pier. If Pier still offers **Skip**, use it only
after verifying the whole order in Pantry. Check later parcels as they leave and
skip their lines too if already covered. If the books reject the currency or you cannot
confirm an entry, stop and ask your bookkeeper. Do not guess an exchange rate.

If the amount is unknown, tell your agent what sold straight away to take it off the
shelf. The export names it under `leftOut`. Check Pantry first. If still unbooked,
confirm the amount, currency and postage from the original order and have an agent
with `income:elsewhere` add them. Check the original day again. Never guess, enter
zero or choose **Skip** because a price is missing.

**Paid cards.** An open invoice can be waiting for its payout. Never collect again
or mark it paid by hand. [Match each sale and each part of a refund](agents.md#carry-a-card-payout-to-a-bookkeeping-tool)
using Stripe references. If Pantry already books Stripe payouts, reconcile the
existing entries. For a partial or held call, [follow Pantry's continuation
steps](agents.md#finish-a-pantry-call).

##### Pier enters each sale when its parcel leaves

If this is how the order started, **do not record the export too**. Check what Pier
actually posted, including every parcel. For an unbooked order use **Price this order**
only if Pier explicitly supports the sale currency and shows the right amount. Use
**Skip** only if your Pier offers it and you have verified the entire sale in Pantry.
If neither is safe, leave the order waiting for your bookkeeper.

- Pier v0.1.11 can silently use its USD list price. An AUD 22 cup can appear as 24.50
  from a USD 24.50 price list. With no price the order can wait. Never type AUD as USD.
  The export would list AUD 26.50 for that cup with AUD 4.50 postage.
- For outside sales on contract 1, have your agent report a late receipt before
  pricing anything. Sync Pier. With USD books, three pieces at USD 22 together
  plus 4.95 postage give invoices of 12.28 and 14.67 when one leaves first.
  A return alone leaves 26.95. Refunding 7.34 then 19.61 leaves zero.
- **A sale waits** when it is not in US dollars, or when your books are not. Nothing of it
  is in the books until you settle it. Your agent says which currency holds it.
  Look in Pantry first. If it is not there and no export will bring it, enter the whole
  sale once at your own rate, then choose **Skip** in Pier. If the wrong books are connected,
  connect the right ones: Pier then enters it. All steps are in
  [Settle a sale that waits](agents.md#settle-a-sale-that-waits).
- **Your own checkout** needs Pier v0.1.12 or later on this route. It enters what the buyer
  paid with postage, and each refund once. Orders with sales tax wait. Pier v0.1.11
  missed postage and refunds without goods, and credited returned goods when no money went
  back: USD 20 in goods plus USD 5 postage less a USD 3 refund leaves USD 22 to account for.
- **Cash and bank transfers** that you recorded in Stall stand in the books as owed.
  [Record the payment](agents.md#carry-sales-to-a-bookkeeping-tool) in Pantry once.
- **A payout from Stripe** needs [separate handling for Pier entries](agents.md#when-pier-entered-the-sales).
  Check first whether Pantry already books those payouts. Never record one twice.
- What goods cost and your suppliers' bills stay at their US dollar figure in books of any currency.

Record goods back in Pier and tell your agent separately how much money went back.
For outside sales use the total refunded so far. Stall's Reports, morning totals, sales
by code and payout comparison omit outside sales. Read the books for the whole business.

### What does not come across

- Orders still to be sent to a country the shop does not deliver to. Without a
  market, that is anywhere outside the United States, Canada included.
- Outside US dollars, what each unit cost. Pier keeps costs in US dollars, so
  opening stock goes in at no cost.
- Money. Payments and refunds of moved orders stay with the old shop's provider.
- A yes to marketing without dated proof. Every no comes along, for email and,
  when the customer export has that column, for texts.
- Who has already used a discount code. A code for one use per customer starts
  again for everybody. Each promotion also needs an end date, a most uses and a
  most money to give away.
- Free shipping "from" an amount after the discount. Stall looks at the goods
  before a discount code.
- Sales over a counter. There is no till, and a sale entered by hand needs the
  customer's email and address.
- Boxes an app put together from other products. Pack them, give them a SKU and
  count them as finished pieces.
- [Gift cards that still hold money](#gift-cards-that-still-hold-money), and
  selling new ones. Free products, and products without their own SKU.
- Customer phone numbers and default addresses.
- Redirects to other sites or to content pages. The preview names them. Old page
  and blog addresses end at a page that is not there.
- Menus, pages, themes, apps, metafields and videos. Copy those by hand.

Copying photos fetches public HTTPS addresses only and keeps images only. At
most 2,000 copied photos, or 400 MiB, can wait for a product to use them. Apply
the import, then copy the rest.

Each kind of shop was tried with one invented shop. Its files follow what is
published about the service's exports. They are not a real export, so check the
totals of your own before you change over.

### Gift cards that still hold money

A sold gift card is money the shop owes. Stall sells none and has no field for
their codes. Shopify's export names each card by its last four characters
only. With `gift_cards_export.csv` beside the other exports, `report.json` lists
every card that still holds money, who bought it, who it was sent to and what is
left. Without that file the script says the amount is unknown. No other
service's export here names them: write down what is open yourself.

Stop selling gift cards before you cut over, and tell the customers who hold one
to write to you. The buyer is often not the person holding the card, so
give nothing out from a list alone. When someone writes, ask for the code and
find it in the old shop, which stays the record of what is left. Then either:

- **Pay it back**, outside Stall or as a Stripe refund. This always works.
- **Give store credit**, only in a shop that sells in US dollars; a shop in any
  other currency is refused. In **Customers**, find or add that mailbox and issue
  **Goodwill credit** for what is left. It pays only for a whole order, shipping
  included, and only once the customer has signed in with that mailbox. **Gift**
  is a record and cannot be spent.
- **For an order that costs more than the card**, let the customer pay it in full
  and refund the card's amount on that order.

Deactivate the card in the old shop in the same minute, so it is not spent twice.
Keep the old shop, or your last export, for as long as cards are open.

### Going back after a move

**To the old shop.** Take the products here off sale. For shipped goods you can
stop delivery under **Shipping → General → Edit** by making `Closed: 000` the
only zone. Allow 35 minutes for buyers already paying. Check outstanding and late
payments separately, including bank debits still in progress.

While the old checkout is closed, check each moved order against Pier's
dispatches. For a parcel sent here, mark it sent there without another message.
If the old shop will send it instead, confirm it has not left here, release its
reservation in Pier and keep those units aside for that order. Resolve uncertain
dispatches before sending anything. Correct the old shop's available counts
from Pier, allowing for all outstanding orders. Carry over stops and erasures.
Only then reopen checkout and point the address back. Sales made in Stall
stay here for shipping and refunds.

[Take your records along](BUSINESS-EXPORTS.md#leave-for-another-service).
Never bring erased contacts back from a prior export or backup. If Pier read
these orders, its records still hold the email addresses and Pier cannot erase
them yet. Tell customers who ask. Product imports can be undone from their
journal. Moved orders and imported history have no bulk undo.

**To an earlier version of Stall.** v0.1.23 runs on the same store and changes no
data by itself. [Roll back with the store intact](agents.md#roll-back-with-the-store-intact)
says what to do first and what it shows of each new record.

### From Shopify

[examples/shopify-move-in](../examples/shopify-move-in/README.md) holds an
invented shop with 140 products and a script that writes the files named above.

- **Export** products, customers, orders, redirects and gift cards as "plain
  CSV", and inventory with all states. The product file goes in as it is: see
  [Move in from Shopify](#move-in-from-shopify).
- **Stock** starts from what Shopify calls **Available**.
- Shopify's customer export has no date for a yes to marketing, so ask for dated
  proof from the mail service that kept it.
- Once orders have moved, archive those in Shopify without fulfilling them.

### From WooCommerce

There is no script. An agent can write the files from a read-only WooCommerce
key, in the shape the [Shopify example](../examples/shopify-move-in/README.md)
writes them.

- **Read** products as the CSV export. WooCommerce has no built-in file for orders
  and customers: read `orders`, `customers` and `coupons` from its REST API
  (`/wp-json/wc/v3/…`, 100 to a page). Save the sitemaps for the old addresses,
  and the members of email-restricted coupons.
- **SKUs.** An order for a variation without its own SKU shows the parent's SKU,
  or none: match order lines by `variation_id`, not by SKU.
- **Stock** starts from WooCommerce's **Stock**. Count products that share one
  number between variations.
- **Open orders.** Check `processing` orders against actual receipts, shipments
  and refunds. Move only confirmed paid orders still to be sent that meet
  [the cutover rules](#move-a-whole-shop). Keep `on-hold`, `pending` and
  failed orders behind. Keep each WooCommerce number with its original payment
  and every refund reference. [Reconcile new Stall sales separately](agents.md#move-from-woocommerce).
- **History** takes one row for each finished order:

  | Row | From the WooCommerce order |
  | --- | --- |
  | `recordId`, `createdAt` | `number`, `date_created_gmt` with a `Z` |
  | `status` | `shipped` for completed, `partially_refunded` when it has refunds, `refunded`, `cancelled` |
  | `lines` | `line_items`, with `unitCents` from `subtotal` divided by `quantity` |
  | `shippingCents`, `taxCents`, `discountCents`, `totalCents` | `shipping_total`, `total_tax`, `discount_total`, `total` |
  | `refunds` | `refunds`, each `total` without its minus sign |

### From Squarespace

[examples/squarespace-move-in](../examples/squarespace-move-in/README.md) names
the three exports and holds the script.

- **Decide what moves.** Goods that are sent in a parcel fit. A class, course
  or appointment does not: it has a date and a limit on places, and Stall keeps
  neither. Leave those in Squarespace, or in a booking service. While Squarespace
  still sells them, keep paying for its plan and give that site its own address,
  such as `classes.` in front of your domain, before you move the domain. A
  download can be sold here, but Squarespace leaves downloads out of its export,
  so add it by hand.
- **Stock** starts from Squarespace's **Stock**. Count anything marked Unlimited.
  The export has no cost, so stock opens at no cost.
- **Products** go in as `products-for-stall.csv`. The file uses Shopify's column
  layout, so the review calls it a Shopify file. Visible products with stock items
  in Pier are published; hidden ones arrive as drafts. A product keeps its slug,
  so `/<store page>/p/<slug>` leads to the same product here.
- **Marketing.** `yes-to-confirm-N.json` lists each yes with the date and place
  Squarespace noted. Choose it with the other files only if you accept that as
  proof. A yes without a date is in `report.json` and stays out.
- **Presents.** Read the notes in `open-orders.json` before you move them.
- Classes, downloads, orders that mix them with goods, and pickups finish in
  Squarespace. Weights stay behind too: the export does not name their unit.

### From Etsy

Etsy has no shop to copy, only downloads. Most sellers keep Etsy open and sell in
both places, so read [what stays by hand](#keep-both-shops-open) first.

1. **Download.** On Etsy: **Shop Manager → Settings → Options → Download Data**
   for the listings, and once per year for the sold orders. Put the files in one
   folder.
2. **Make the count sheet.** `node examples/etsy-move-in/prepare.mjs <folder>
   <output folder>` writes `pieces.csv`, one row for each thing on the shelf.
   Etsy's file has one price and one count for all sizes of a piece, no listing
   number, and often a missing or shared SKU.
3. **Fill it in.** Count the shelf and write the price and count of each size.
   Leave out pieces that are sold and wait for the post. Read every row with a
   **Check**. Shorten the names. Write `etsy` under **Move** for pieces there is only
   one of: they are counted in Pier and stay for sale on Etsy alone. Write `no` for
   reserved listings and downloads, which have no shelf to count. You can sell a
   download here too: add it under **Products** with a variant that has the file
   attached as a private download. Write `draft` for a piece that needs a name or an
   initial from the buyer: Etsy's file does not say which these are, and applying the
   file publishes every piece that is not a draft.
4. **Prepare.** Run the same command again. It names what is still missing, or
   writes the files and `report.json`. Where the text of a listing mentions Etsy
   ("message me on Etsy"), the product arrives as a draft. Rewrite those texts in
   your copy of the Etsy file and run it again, or edit the drafts in Products.
5. **Stock.** In Pier, open **Imports**, then **Import Pier native CSV instead**,
   take the three `pier-*.csv` files through its review and commit them. For the
   source write `etsy`, version `1`, filters `all`, mapping revision `1`, the time
   you downloaded the files and your own time zone, and give each file its record
   type: `items`, `locations` or `positions`.
6. **Etsy's numbers.** The next step puts the pieces on sale here, so do this first.
   Correct every quantity on Etsy that `report.json` lists under `correctOnEtsy`.
   Where the shelf holds none, deactivate the listing. Deactivate each single piece
   that you will sell here instead.
7. **Products.** Upload `products.csv` to **Shop desk → Move in**, copy the
   photos while the Etsy listings still exist, preview again and apply. The
   preview calls the file a Shopify export because it uses the same columns.
8. **Drafts.** Under **Products**, add the field for the name or initial, rewrite
   the texts that name Etsy, and publish each draft.

These do not come across from Etsy:

- Customers. No Etsy download has a buyer's email address, and a purchase on Etsy
  is not a yes to marketing. The shop starts with an empty customer list.
- Past sales. Order history here is kept by email address. Keep Etsy's files for
  the books; `report.json` adds them up by year.
- Reviews, favorites, the star rating, sections, shipping profiles and policies.
- Orders already paid on Etsy. Send and refund those on Etsy.

#### Selling in both places

[Keep both shops open](#keep-both-shops-open) holds for Etsy too, for a while or for
good. `report.json` lists where Etsy's count and the shelf differ on the first day.

- After every Etsy sale, tell your agent at once: what sold, Etsy's order
  number and what the buyer paid for each item and for postage. It takes the piece off
  the shelf with one call,
  [`stall.sale.elsewhere`](agents.md#record-a-sale-made-in-another-place), and the
  shop here shows the lower count straight away. Telling it the same number twice
  changes nothing. Tell it again when the parcel has left. If you cannot look up the
  number or the amounts, say so and tell it anyway: the piece must come off first. A market
  or a shop counter works the same way, with its date as the number.
- What the buyer paid is what your books need, before Etsy's fees and without the sales tax
  that Etsy collects itself. [Who enters it](agents.md#income-of-a-sale-made-in-another-place)
  depends on the setting in Pier's **Books**. A sale without its amount
  is named in that export until you give it. Prefer the export from the first sale. Read
  [Books when you sell in two places](#books-when-you-sell-in-two-places).
- Once a week, send your agent Etsy's monthly statement (**Finances**), and after the
  end of a month that month's once more. It lists every order number, so the agent
  finds the sale you forgot to tell it about.
- That call needs an agent of a paired Business with `stock:elsewhere`, and
  `income:elsewhere` for the amounts. The personal
  credential of a standalone shop only reads. Then, or without an agent, enter a sales
  order in Pier for one customer such as "Etsy sales", with `Etsy` and the order number
  as its PO. Name the warehouse, or nothing is set aside. A direct Pier
  order stays out of Stall's export. [Check Pantry first](#books-when-you-sell-in-two-places)
  and confirm the currency before pricing it. Pier can invoice it even when Stall's
  export covers the other orders.
  Dispatch it when the parcel goes. An agent with Pier's own tools follows
  [these steps](#record-an-etsy-sale-as-an-agent).
- After every sale here or at a market, lower the quantity on Etsy to what is left.
  The agent's morning list has that number for each piece that sold. If Etsy shows
  fewer already, do not raise it: something sold there that your agent does not know
  of yet. Tell it that sale first.
- A piece there is only one of can be sold twice in the time between, also while a
  buyer here is [at the payment](ORDERS.md#while-a-customer-pays). If that buyer pays,
  one of the two cannot have it: refund one of them. To avoid it, offer the piece in one place.
  The morning list names every piece on the shelf that this shop does not offer.
- **From Etsy to this shop.** Deactivate the piece on Etsy first, and look whether it
  sold there just before. Then add it under **Products** with the SKU it has in Pier,
  with its photos. The agent can prepare the text and price, but not photos.
- **From this shop to Etsy.** First take it off sale here: **Edit product**, clear
  **Available for publication**, **Prepare revision**, then approve that revision. That
  takes it off. A buyer who is at the payment page already can still pay, for 35 minutes
  at most, and one who chose a bank transfer until you close that order. Put it on Etsy
  once the agent's morning list shows no `unpaidCheckouts`.
- **A new piece.** In Pier, under **Stock**, add the item and an empty bin for it. Count
  the pieces twice and tell your agent. It records both counts for that bin, because
  Pier checks every count that changes the stock, and asks you to approve them. In a
  bin with other goods, everything there must be counted again. After that, add the
  piece here.
- **An Etsy order cancelled before it left.** In Pier, under **Sales orders**, open the
  order that shows `PO Etsy` and the number, or the day you told your agent. Under
  **Cancel remaining demand**, press **Cancel unshipped demand and release
  reservations**. Then correct Etsy's quantity, and tell your agent how much money the
  buyer got back.
- **An Etsy parcel that came back.** Its sale must be marked as sent. In Pier, use
  **Floor → Returns** with **Restock to bin**. Then correct Etsy's quantity, and tell your
  agent how much money the buyer got back.
- Etsy's fees and payouts are not in Stall's sales figures. Compare the two after
  the fees of each.

**Back to Etsy alone.** Nothing forces a choice: Etsy keeps your reviews and its
buyers, and none of them move here. To stop here, take each product off sale as
above, wait until nobody can still pay, and send or refund the orders this shop still
has. Then set every quantity on Etsy to what is free in Pier, and activate again what
you sold only here.

##### Record an Etsy sale as an agent

Use these steps only when no agent can call
[`stall.sale.elsewhere`](agents.md#record-a-sale-made-in-another-place), and never
both for one sale. These are Pier's tools, not Stall's. They need the scopes
`pier:read` and `pier:write` at Pier. In this example Etsy order `3141592653` is
unbooked and the owner has confirmed USD 40 in a USD order. Check Pantry and the
currency with the owner before using a price.

1. `pier.stock.read` with `{"sku":"VASE"}`. Keep the item's `id` and the name of
   the warehouse that has the piece, under `locations`.
2. `pier.parties.read` with `{"kind":"customer","search":"Etsy sales"}`. Only if
   there is none, add it once: `pier.parties.update` with
   `{"kind":"customer","name":"Etsy sales","idempotency_key":"customer-etsy-sales"}`.
3. `pier.orders.create`:

   ```json
   {"customerId":"<id from step 2>",
    "customerPO":"Etsy 3141592653",
    "warehouse":"<name from step 1>",
    "lines":[{"itemId":"<id from step 1>",
              "quantity":"1","price":"40.00"}],
    "idempotency_key":"etsy-<order number>"}
   ```

   Always name the warehouse. Without it Pier saves the order, reserves nothing,
   and the shop goes on selling the piece.
4. Read the answer. `reserved` must equal the quantity and `backorder` must be
   `"0"`. If not, tell the owner at once: the piece was already gone, or the order
   needs a warehouse. Do not enter it a second time.
5. `pier.stock.read` again. `available` is now lower by the quantity. The shop shows
   that count less what buyers at the payment hold.

If an answer is lost, repeat the same call with the same `idempotency_key`. Never use
a new key for the same Etsy order: Pier does not compare Etsy's numbers and would take
the piece off twice. If Pier says the same sale was already entered and this is another
Etsy order, send it with `"again":true`. If you are not sure, ask the owner.

When the parcel goes, call `pier.dispatch.post` with the `orderId`, the
`trackingNumber` and an `idempotency_key`. When the Etsy buyer cancels before that, no
agent tool gives the piece back: a person opens the order in Pier under **Sales
orders** and selects **Cancel unshipped demand and release reservations**.

## Move in from Shopify

Choose the `products_export.csv` that Shopify writes, unchanged, in **Shop desk
→ Move in**. Both the current and the older column names are read. A file can
hold up to 512 KiB; export in parts by collection if yours is larger.

- A product with options becomes one product with variants. A product without
  options is one listing. Names, descriptions, prices, compare-at prices, tags,
  types, weights and photo order come along.
- Active products published in the online store are published when Pier has every
  SKU. The rest arrive as drafts, archived products as archived.
- **Copy photos** fetches each photo from Shopify into this shop. Do it before
  you apply: a product applied without its photos arrives without them.
- `/products/…` and `/collections/…` addresses lead to the same product or
  collection here without a redirect file. A saved redirect wins.

The preview names every product that cannot move and why: no SKU, a shared SKU,
a price of zero, a gift card, or a SKU with spaces or slashes. It also lists the
columns kept only in the retained file, such as vendor and metafields. The
six-column file below still works.

## Shopify's six-column subset

The first move-in kit imports listing metadata from a deliberately small Shopify
product CSV subset. It uses Base import-kit for a read-only dry-run, exact reviewed
fingerprint, retained source bytes, resumable journal and protected partial undo. It never
imports inventory, customers, cards, orders, images, options, tax calculations or
fulfillment settings, and never writes to Pier.

Start with two products while keeping your existing shop open. The importer takes
listing metadata only; it does not migrate your Shopify shop as a whole.

1. Keep your original Shopify export. Prepare a private copy containing only the
   six columns documented below, optionally followed by `Stall Details`, with one row per unique handle and SKU. Use USD
   prices and the same SKUs as Pier. Remove extra columns and variant or image
   continuation rows; a full Shopify export may not match this supported subset.
2. Sign in as an owner or administrator and open **Shop desk → Move in**. Under
   **1. Add your CSV**, choose the file or paste it into **CSV source**. Leave
   **Source namespace (optional)** blank for `shopify-products`, or use a stable
   label containing letters, digits, dot, underscore, colon or dash. Keep the same
   namespace when resuming this source.
3. Select **Run dry run**. Under **2. Review & apply**, read the counts and every
   diagnostic, then expand **Review planned product changes**. Check names,
   descriptions, SKUs, exact prices and all optional details against their before-images. A dry run does not change products.
4. Correct rejected value rows and run another dry run, or explicitly check
   **Exclude the … rejected CSV rows listed above** to apply only valid rows.
   Structural problems, ambiguous duplicate SKUs/handles and unsupported columns
   require correcting the file. A file with no valid rows cannot be applied.
   Review the warning that all products remain unpublished. The **Reviewed fingerprint** binds this source
   and the destination state you inspected; changed input needs a new review.
5. Select **Apply reviewed import**. If the job needs another batch, select
   **Resume apply** until complete. Existing staged product details may be
   replaced by the reviewed changes.
6. Open **Products**, select each staged listing (the **Staged** tab lists them), then **Edit product**, check its
   details and select **Available for publication**. Prepare a revision, then
   separately approve it. The [products guide](PRODUCTS.md) covers publication;
   matching SKUs must exist and be active in Pier.

If you leave before completion, return to **Move in → History**, select
**Refresh journal**, then **View** the job. **Resume apply from retained source**
uses its saved CSV and reviewed fingerprint. Inspect any reported conflict before
starting another import.

To undo, view the job and inspect **Job journal**, **Source custody** and **Undo
report**. Select **Review undo**, then **Undo import** in the confirmation dialog.
Use **Resume undo** if more work remains. New jobs reverse untouched products
while keeping products changed by native edits, publication or orders.
**Product undo outcomes** names each kept/reversed SKU and protecting order.
Older v1 jobs retain their original strict behavior: a conflict stops the whole
undo. Existing jobs remain readable and resumable after an upgrade. Undo keeps
the journal and retained source; it is not customer erasure.

## BigCommerce Products CSV

In BigCommerce, go to **Products → Export**, start the export and download the
CSV. For stores using the Legacy experience, choose **Bulk Edit** and keep
product options enabled so Stall can identify products with variants or rules.
Upload the original UTF-8 file to **Shop desk → Move in**. Stall detects the
format from its headers. Leave the optional namespace blank for
`bigcommerce-products`, or keep the same namespace when resuming. The limit is
200 CSV records and 256 KiB. For larger stores, export product selections in
separate files so related rows stay together.

Run a dry run, review the changes, explicitly exclude the listed CSV rows and
apply. Eligible products are single-SKU physical listings with a positive base
USD price. Stall uses the export ID as source evidence and the SKU as the Pier
reference, converts the price to cents and strips description HTML. Duplicate
product IDs or SKUs, variants and their parent products, rules, digital products,
and image or video rows are reported by line. Other fields such as dates,
categories, stock, sale prices, publication and media URLs stay in the retained
CSV. To publish, first confirm the base price and active Pier SKU, then use the
usual product approval. **History** can resume or undo the import. Uploading
the same file in the same namespace returns its existing job.

See the [Modern export instructions](https://support.bigcommerce.com/s/article/Modern-to-Modern-Product-Transfer?language=en_US)
and [Legacy Bulk Edit instructions](https://support.bigcommerce.com/s/article/Updating-via-Import?language=en_US).
Sample files are available for [Modern](../fixtures/bigcommerce-products.csv)
and [Legacy](../fixtures/bigcommerce-bulk-edit.csv) exports.

## Import Shopify product redirects

1. Publish the destination products in Stall. Copy their current storefront
   paths, such as `/shop/stoneware-mug`. A Shopify destination like
   `/products/stoneware-mug` resolves when the published Stall handle matches
   it. The six-column product import keeps the original Shopify handle in the
   journal. Check the published URL because Stall can derive a different handle
   from the SKU.
2. In **Shop desk → Move in → Import Shopify redirects**, choose a UTF-8 Shopify
   redirect file with the exact columns `Redirect from` and `Redirect to`.
   Each file can hold up to 200 redirects and use up to 256 KiB.
3. Select **Preview redirects**. Check the original values and the published
   Stall URLs. Correct rejected rows and preview again, or check **Skip the
   rejected rows and apply the valid redirects** to exclude those rows.
4. Select **Apply reviewed redirects**. Open an accepted old path on the Stall
   storefront to check that it goes directly to the product. Reapplying the
   same mappings reports them as already applied.

The same file format takes any old shop's paths. A Squarespace product address,
`/<store page>/p/<slug>`, needs no redirect when the published Stall handle is
the same slug. When it differs, add a row such as
`/shop/p/old-mug,/shop/stoneware-mug`.

Use local URL paths without query strings or fragments. The import supports
published products, published collections and the whole shop (`/collections/all`) as destinations.
External URLs, redirect chains, and redirects to content pages are reported in
preview. Stall stores the normalized old path and the destination product ID. A later change to the
product handle updates where the old path leads. The owner can download the
mappings from Business exports or include them in an installation archive.

## Prepare the supported CSV

Shopify documents product CSVs, their columns, decimal prices and legacy-column
compatibility in [Using CSV files to import and export products](https://help.shopify.com/en/manual/products/import-export/using-csv).
The legacy headers used here are also listed in Shopify's
[CSV import troubleshooting guide](https://help.shopify.com/en/manual/products/import-export/common-import-issues).
This kit accepts the six legacy headers below, optionally followed by `Stall Details`. It does not implement every
Shopify import feature or accept arbitrary full exports. Prepare a private copy
with only these supported columns; do not replace your original Shopify export.

```csv
Handle,Title,Body (HTML),Variant SKU,Variant Price,Published
stoneware-mug,Stoneware mug,"<p>A handmade mug, glazed in blue.</p>",MUG-BLUE,24.50,TRUE
```

A two-product example is in [fixtures/shopify-products.csv](../fixtures/shopify-products.csv).
Use UTF-8, comma separators and these exact case-sensitive headers in this order.
An optional UTF-8 BOM, LF or CRLF, quoted commas, escaped double quotes and quoted
multiline descriptions are supported. Empty lines are ignored. Limits are 256 KiB
and 200 product rows per import, including rejected value rows.

| Column | Mapping and restrictions |
| --- | --- |
| Handle | Required unique Shopify handle, at most 160 characters; letters, digits and dashes. Retained as source evidence; not used as the destination ID. |
| Title | Required trimmed product name, at most 160 characters. |
| Body (HTML) | Description, up to 4,000 characters. Formatting is stripped to plain text; source HTML remains in the retained CSV. Scripts/styles are removed; common entities are decoded. HTML is never executed. May be empty. |
| Variant SKU | Required unique stable SKU, at most 100 characters; letters, digits, dot, underscore, colon and dash. Becomes both the Stall product ID and Pier SKU reference. |
| Variant Price | Positive decimal in the installation's currency, at most two decimal places, no symbols, exponent or thousands separators. Converted exactly to integer cents, up to 1,000,000.00 (the native product limit). Zero-price products are outside this kit. |
| Published | Required TRUE or FALSE, case-insensitive. Both become `active:false`. |

One row, one distinct handle and one distinct SKU are supported. Repeated SKUs,
multiple variants for a handle, image continuation rows, unknown columns and
blank required cells are rejected. Value errors name their physical CSV line
(including blank lines and multiline fields) in preview; an explicitly excluded
row remains in custody and makes no product change. Structural ambiguity refuses
the entire source. Resolve variants in your source copy rather
than allowing this kit to guess a combination. Currency conversion is not
performed; check the installation currency before review.


### Optional Stall Details extension

Append a seventh header, `Stall Details`, to import the optional facts already
supported by the [product editor](PRODUCTS.md#optional-product-details). This is
Stall's extension, not a Shopify export column. Each cell is a complete JSON
object using `costCents`, `weightGrams`, `dimensionsMm` (`length`, `width`, `height`),
`taxCategory`, `hsCode`, `countryOfOrigin` and `customFields`. Custom fields have
`key`, `label`, `type` (`text`, `number` or `boolean`) and a matching `value`.
Unknown keys, invalid units/types and duplicate custom-field keys are rejected
at their physical CSV row before any change. Tax categories and format-checked
HS/origin facts do not claim tax or customs verification.

For example, the JSON object `{"costCents":735,"weightGrams":350}` is written as
this CSV cell (including the surrounding quotes):

```csv
"{""costCents"":735,""weightGrams"":350}"
```

The extended object **replaces all optional details**, including pending native
facts, after exact reviewed apply. A literal `{}` clears the details; a blank
cell is invalid. Review the full current/pending before-image and planned values.
A six-column CSV still refuses products with current or pending optional details
instead of silently dropping them. The staged bulk grid retains the same refusal.
Published and ordered products remain protected for both CSV forms.

New jobs use mapping v4. Older v1/v2/v3 jobs keep their retained mapping, source,
fingerprint and resume/undo semantics. Original source, row outcomes, business
CSV/JSON exports and installation archives preserve the supported facts.

## API reference: review, apply and publish

1. A signed-in owner or admin, or their current Stall agent credential, submits
   `{csv, namespace?}` to `POST /api/stall/imports/preview`. Namespace defaults to
   `shopify-products` for Shopify or `bigcommerce-products` for BigCommerce. Use a
   stable export-source label.
   Preview changes no data. Review every mapped product and warning.
2. A human owner or admin submits the same CSV and namespace with the preview's
   exact `fingerprint` to `POST /api/stall/imports/apply`. Agents cannot apply or
   undo. If preview contains rejected entries, include `excludedRows:[...]`
   listing exactly their physical CSV row numbers. Missing, extra or duplicate
   exclusions are refused. All-invalid plans are refused even with exclusions.
   Source bytes, mapping and complete existing product before-images bind
   that fingerprint. A stale review fails; preview and review again.
3. Apply processes bounded batches of up to ten source records, including excluded rows. While the returned job
   is `applying`, repeat the same apply request with the original fingerprint and exclusions.
   A replay resumes the same journal job instead of duplicating products.
4. All results are unpublished drafts, including rows whose Published value was
   TRUE. Confirm each SKU exists and is valid in Pier, then use Stall's separate
   human product approval flow. Import does not create stock or publish listings.

The destination row is `st_products(id=sku,value_json,revision)`. Its imported JSON
is `{sku,name,description,unitCents,active:false}`, with optional validated `details` when the extended column is present. Updating a reviewed
existing draft replaces its listing metadata; the journal retains the complete
original draft. Published products and any SKU referenced by an existing order
are refused. Concurrent edits, including same-revision edits, are fenced in the
native SQL transaction. Live operator role, version, session expiry/revocation or
agent grant expiry are checked within Base's reads and writes.

## Journal and undo

`GET /api/stall/imports` returns `{jobs:[...]}`. Each job includes `id`, `state`,
`checkpoint`, `total`, `fingerprint` and `error`. `GET /api/stall/imports/:id`
returns `{job,originals,undoReport,rejectedRows}` with the exact retained CSV bytes.
Each rejected row has its physical `row`, source identity and `reason`. Preview
returns `{plan,fingerprint,counts,diagnostics}`; plan entries expose mapped effects
and before-images. Keep source files free of personal data: this kit is only for
public product metadata and has no customer-erasure custody.

A human owner or admin can `POST /api/stall/imports/:id/undo` with an empty JSON
object. Repeat while `state` is `undoing`. Undo deletes a newly imported draft or
restores an existing draft only while it still matches this import's attributed
after-image. Current v2/v3/v4 jobs retain changed or dependent rows while reversing
untouched rows. The report names each SKU, its disposition/reason, observed and
expected revisions/content, and protecting order/publication references. Every
observation and dependency set is fenced in the undo transaction. A repeated undo
observes the same final dispositions. Source checkpoints include rejected rows;
undo reports count only product effects. The seed returns all reports within its
200-row source bound.

Legacy v1 jobs keep strict undo: a native edit, publication or order reference
stops the whole reversal. No upgrade silently relabels those jobs or changes
their retained mapping/fingerprint. The journal and original bytes remain
available after either form of undo.

Publication and undo are separate human decisions. An agent can prepare and
review a move-in, but cannot grant itself either decision.


## Move in from Squarespace Commerce

In Squarespace, open **Products → Physical → Export all**, or select a group of
products and click **Export**. Upload the original Products CSV in Stall under
**Shop desk → Move in**, then select **Run dry run**. Stall recognizes the
Squarespace headers and uses `squarespace-products` as the default namespace.
Confirm the source store used your shop's currency. The CSV has no currency column. Keep each
file within 200 data rows and 256 KiB by exporting selected products in
groups when needed. [Squarespace
export instructions](https://support.squarespace.com/hc/en-us/articles/360000694948-Export-products-to-a-csv)

Stall stages single-SKU physical products with their title, plain-text description
and USD price. An active sale becomes the draft price, with the regular price
retained in the CSV. The preview names populated columns kept only in the
original, including source IDs, URLs, image links, visibility, categories,
measurements and stock when present. It identifies unsupported variants,
services, duplicate identities, invalid values and protected Stall listings by
CSV line. Review the drafts and acknowledge the excluded rows before applying.
When the matching SKUs exist in Pier, open the staged products in **Products**,
prepare a revision with **Available for publication** checked, and approve it.
Stall requires a positive price. [Example export](../fixtures/squarespace-products.csv)

Uploading the same file with the same namespace reopens its job in **History**.
History shows the coverage report and excluded rows. Use **Resume apply from
retained source** for pending batches or **Review undo** to reverse untouched
changes. Undo keeps later edits and published products, plus products needed
by orders, collections or shipping assignments. The API uses the same preview
and apply endpoints above. On replay, preview also returns `existingJob`.
If a later edit blocks resume, review undo for the job and start a dry run
with a new source namespace. The new preview reflects the current catalog.

The source export omits additional product information, reviews, featured
images, image alt text and variant images. To bring variants, photos, customers,
orders and stock too, follow [Move a whole shop](#move-a-whole-shop) with the
notes [for Squarespace](#from-squarespace).

## Complete native catalog files

From **Move in**, choose **Export native catalog CSV**. This downloads current
product and collection records with the headers `Kind,ID,Value`. Each `Value`
cell is a complete JSON object; standard CSV quoting doubles embedded quotes.
The importer accepts at most 200 records and 256 KiB per file. Use an
installation archive to move a larger catalog intact. Original files and
rejected physical row numbers remain in the same import journal as Shopify jobs.

A `product` row's ID equals its `sku`. Its value includes `sku`, `name`,
`description` (plain text), `unitCents` (USD integer cents), `stockMode` (`pier`),
`publication` (`draft`, `published`, `scheduled` or `archived`), optional
`publishAt` for a scheduled product, and complete optional `details`.
Details use the native product editor's fields, including option definitions,
variant SKUs and prices, tax category, weight in grams, dimensions in
millimeters, HS code, country of origin and typed custom fields. Empty details
clear them. Only the existing Pier-tracked mode is available; the file never
changes stock quantities. Other stock modes and quantity changes remain the
stock clauses' work. Tax categories and customs values are merchant facts,
not provider tax calculation or customs verification.

The CSV contains current listing records and media IDs. Use an installation
archive to carry pending revisions, original approvals and media files. A
native CSV import of a listing whose media is absent reports that missing
reference during review.

A `collection` row's ID equals its `handle`. Its value is the native collection
record: `handle`, `title`, `description`, `kind` (`manual` or `rule`), `published`,
optional `sort`, and either `skus` or `match` and `rules`. Manual membership lists
product IDs, including products in the same file. Rule-based collections use
the existing category, tag, title, attribute and price rules. Product and
collection identities must be unique. Existing shipping-profile assignments
stay in the independent reviewed shipping-assignment grid and catalog CSV;
these edits preserve them.

Run a dry run and inspect the complete before-images and effects. Native
catalog publication is an explicit human approval in **Apply reviewed import**:
every live variant must currently exist and be active in Pier, and native
handle, SKU, price and media checks still apply. Draft, scheduled and archived
states remain private under their ordinary listing rules. The native format
can update an already published or ordered product; orders keep their purchased
snapshots. Unlike Shopify's six-column mapping, native descriptions stay literal
plain text and native records replace any pending revision too.

For the API, send the returned `reviewedAt` with the exact `fingerprint`, CSV,
namespace and rejected-row exclusions on the first apply. The reviewed time,
current actor, complete catalog before-images and source bind the review.
A stale review cannot write. Apply processes at most ten source records per
request. Resume with the original file and fingerprint, or use **Resume apply
from retained source** after leaving the form. Every resume checks current
local authority and current listing and stock validity; restored sessions and
credentials grant nothing. Completed replay returns the original job.

Native undo restores complete before-images for untouched records and names
records kept because of later edits, purchases or retained collection
references. A purchased variant protects its whole product. Undo never changes
an order, reservation or provider ledger. Complete files, business exports,
installation archives, original source custody and the journal preserve the
supported facts; original source bytes are distinct from the current catalog
download.


Native catalog jobs keep an independent, portable journal. A fresh reviewed
native file may update an earlier import after a native edit; its before-image
includes that edit, so undo restores it. Each publication batch records its
native changes and checkpoint in one transaction. The existing Shopify import
ownership and protected-undo rules remain unchanged.
