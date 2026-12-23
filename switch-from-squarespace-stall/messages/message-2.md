Good morning Maren. Your files are ready, and I practised every step below on a private copy. **Nothing is in the real shop yet.** These steps need the owner, so they are yours.

This is the first part. It fills the stock room and shop but **does not open the shop for sales**. Keep the Stripe envelope closed. When you finish, write "done". I'll check the real shop, then send the last part: Stripe and a small test purchase.

If you see something different from what I describe, stop and send me the words on the screen. All files are in `for-maren`.

## A. Fill the stock room (https://stock.localhost:9442)

**1.** Click **Imports** on the left. Scroll down and click **Import Pier native CSV instead**. Fill in:

| Box | Type |
|---|---|
| Source namespace | `squarespace` |
| Source version | `28-dec-2026` |
| Exported at | `2026-12-28T13:00:00Z` |
| Export filters / scope | `All products` |
| Cutoff timezone | `America/New_York` |
| Mapping revision | `1` |

Leave the other two boxes alone.

**2.** Under **Original CSV files**, choose these three together. Next to each, pick its **Native record type**:
- `01-stock-items.csv`: **items**
- `02-stock-shelf.csv`: **locations**
- `03-stock-counts.csv`: **positions**

Click **Stage files without changing live stock**.
*You should see:* a new box "squarespace – Captured", with Items 34, Opening positions 34 and "No problems found".

The counts are your shelf plus the pieces packed for the five moving orders. So moon jar says 3: two to sell and Greta's.

**3.** In that box, under **Review the next migration stage**, do this four times. Choose the stage, type `Checked` as the reason and click **Record review**. Take them in order: **Mapped**, **Reconciled**, **Shadow**, **Frozen**.
*You should see:* the word beside "squarespace" change each time, ending with "Frozen".

**4.** Click **Commit frozen version 5**.
*You should see:* "Committed". Under **Stock**, "34 items".

## B. Connect the shop and stock room

Keep both websites open. The two codes here are private, so don't send them to anyone, including me.

**5.** In the shop (https://shop.localhost:9441/app), click **Settings** and scroll to **Agent access**. Change 7 days to `90`. Click **Create agent credential**, then **Copy credential**.
*You should see:* "Credential copied."

**6.** In the stock room, click **Channels**, then **Connect Stall**. Fill in:
- Connection name: `Fernhollow Clay shop`
- Store API address: `https://shop.localhost:9441`
- Warehouse: **Studio**
- Stock buffer: leave `0`
- Access token: paste the code

Click **Connect store**.
*You should see:* "Fernhollow Clay shop – Stall Enabled".

**7.** In that box, click **Add "Online shop (Stall)"**, then **Create Stall's key to Pier**.
*You should see:* a Pier address and a Pier key, each with **Copy**. The key is shown only once.

**8.** In the shop, go to **Settings → Connect Pier**. Paste both and click **Connect Pier**.
*You should see:* "Connected".

**9.** Still in Settings, set **Time zone** to `America/New_York` and click **Save time zone**.

## C. Postage, pickup and SPRING10 (shop)

**10.** Click **Shipping**, then **Edit** beside General. Change:
- Service 1 name: `Standard shipping`
- Service 1 rate: **By price**
- Service 1 bands, on two lines:
  `149.99=9.00`
  `999999.99=0.00`
- Untick **Allow local delivery**. Leave pickup ticked.

Click **Save profile**.
*You should see:* "Standard shipping: By price (2 bands)" and "Pickup allowed".

**11.** Click **Pickup and delivery**. Fill in the top half, then click **Save pickup place**:
- Name: `Fernhollow Clay studio`
- Address: `12 Clay St, Asheville NC 28801`
- Opening hours: `Wed-Sat 11-4`

*You should see:* "Saved."

**12.** Click **Promotions**, then **New promotion**. Fill in:
- Discount type: **Order subtotal**
- Discount unit: **Percentage**
- Percentage off: `10`
- Code: `SPRING10`
- Ends at: 1 January 2028, 4:59 AM. This box uses London time, so that is the end of 31 December for you.
- Minimum merchandise subtotal: `0`
- Total promotion budget: `10000`
- Maximum checkouts per customer: `100`
- Maximum checkouts in total: `1000`

Click **Save promotion**. The last three are safety limits I chose. You can change them.
*You should see:* a window ending "Dec 31, 2027, 11:59 PM EST".

## D. Pots and photos (shop)

**13.** Click **Move in**. Under **Choose a CSV file**, pick `04-products.csv`, then click **Run dry run**.
*You should see:* Input 30, Mapped 30, Rejected 0. It says "Shopify" in places. That's normal.

**14.** Click **Copy 60 photos into this shop** and wait.
*You should see:* "60 photos copied."
**If any photo fails, stop here and don't press Apply.** This is the one step that didn't work in my practice, because the photo addresses couldn't be reached from here.

**15.** Click **Apply reviewed import**.
*You should see:* "Import completed", 30 / 30. Under **Products**, 29 are Published. The old studio mug isn't, so it stays hidden.

## E. People and past orders (shop)

For these three files, open the file, select everything, copy it, and paste it into the box.

**16.** Click **Customers**, then **Import customers**. Paste `05-customers.txt` and click **Preview import**.
*You should see:* "163 new". Click **Import 163 new customers**.

**17.** Click **Import historical orders**. For the source, type `Squarespace`. Paste `06-past-orders-part-1.txt` and click **Preview historical orders**.
*You should see:* "200 new". Tick the box at the bottom and click **Import 200 reviewed historical orders**.
**Check before you click.** This can't be undone in one go.

**18.** Do the same with `07-past-orders-part-2.txt`.
*You should see:* "130 new", then "130 historical orders imported".

## F. The five open orders (shop)

**19.** Click **Move in** and scroll to **Bring in paid orders still to be sent**. Choose `08-open-orders.json`.

*You should see:*

| Order | Who | What | Paid |
|---|---|---|---|
| 01348 | Liam Drake | tall bud vase, 2 candle holders | $96.00 |
| 01346 | Greta Drake | moon jar | $180.00 |
| 01341 | Esme Birch | pie dish | $70.63 |
| 01340 | Rosa Abbot | 2 fern mugs | $77.00 |
| 01339 | Dov Abbot | 4 dinner plates, 2 side plates | $256.00 |

Tick the box and click **Record 5 paid orders**.
*You should see:* "Recorded" beside all five. These can't be undone in one go either.

**20.** Click **Orders → Unfulfilled**.
*You should see:* 5.

**Now stop and write "done".** Please wait for my check before you post these five.

After that, send them only from the new shop. Don't mark them as sent on Squarespace, or customers may get two messages. Liam's packing slip now leaves the prices off.

## Good to know

- **Still on Squarespace (13 orders):**
  - Mina's two olive dishes and her $1.26
  - Ada's batter bowl
  - Odile's cups to Canada
  - Liam Birch's teapot with his wheel place
  - the nine course orders
- **Mina's soap dish:** when it goes back on the shelf, tell me and I'll add it. The shop will show 20 until then.
- **Tax:** the new shop adds no tax. You pay about $7 on every $100 of pots sold in North Carolina. This year you charged customers $230.03, so expect about that much out of your own pocket. The $4.03 Esme paid is tax you've already collected. Ask your accountant two things: is postage taxed too, and does the rate change by county? I believe both can matter.
- **Newsletter:** the new shop has no page for bringing in who said yes. Keep the list and the sending on Squarespace.
- **Name tiles:** the new page doesn't tell people to email you the name. I can suggest a sentence.
- **Your customers:** with the pots hidden, Squarespace visitors need a link to the new shop. Ask your friend for its public address. Don't move your own web address yet, because the courses still use it.
- **28 March:** the code from step 5 runs out around then. The stock connection itself doesn't use it, but we should renew it.
