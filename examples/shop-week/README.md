# A working week at Fern & Kiln

Fern & Kiln is an invented pottery shop in Chicago time. It sells six products,
charges $6.00 shipping and pays $4.80 for each parcel. `week.json` is the script
of its first week: every order with its customer, time and items, and what goes
wrong. All names, addresses and money are made up.

| When | What happens | Who acts |
| --- | --- | --- |
| Mon–Fri | 50 paid orders | The agent sends the reserved ones each morning, oldest first |
| Tue 13:00 | Vic Stone's card is declined after the order | Nobody. It is not a sale and nothing is owed |
| Tue 20:15 | Omar Reed writes that the address is wrong | The agent leaves the order. The owner relabels and sends it |
| Wed 08:45 | Hana Ito's bowl arrived chipped | The agent drafts $10.00. The owner approves it |
| Wed 09:30 | Slate plates go from $28.00 to $30.00 | The agent prepares and publishes the owner's price |
| Wed 10:02 | The last jug sells on Etsy while Zed Cross is paying for it | Stall drafts Zed's whole refund. The owner approves it, restocks or agrees something else |
| Thu 08:00 | The carrier loses Gus Hale's parcel | The owner opens a claim and later refunds or replaces it |
| Thu 12:00 | Elin Strand asks to return a towel | The agent accepts it. The owner inspects it on Friday and the agent drafts $18.00 |
| Fri 12:00 | A 10% weekend offer starts | The owner switches it on in Promotions |
| Fri 16:30 | The agent reports the week to the owner | |
| Fri, after the report | The owner sold two of a piece at a market and says so twice | The agent takes them off the shelf once |

## Run it

```sh
corepack pnpm run build
node --test tests/shop-week.test.mjs
```

It takes about 20 seconds after the build. It runs the built Worker with a local
store and a real Pier, whose pinned source is cloned on the first run. Stripe,
mail and the clock are stand-ins. No account or key is needed. To keep every
event, tool call and answer as JSON lines:

```sh
SHOP_WEEK_TRACE=test-results/shop-week.jsonl node --test tests/shop-week.test.mjs
```

Create `test-results` first. The week always starts next Monday.

## What Friday's report says

| | |
| --- | --- |
| Paid orders | 50, for 93 items |
| Goods sold, before the offer | $2,442.00 |
| Weekend offer | −$35.40 |
| Shipping collected | $300.00 |
| Refunds paid | −$10.00 |
| Received after refunds | $2,696.60 |
| Postage for 41 parcels | −$196.80 |
| **Left after refunds and shipping** | **$2,499.80** |
| Owed to customers | $594.60: eight unsent orders $468.60, Elin's refund $18.00, Zed's refund $54.00, Gus's claim $54.00 |
| Restock first | Sand jug: none left and one owed. Oak spoon: 4 left, 8 sold. Blue mug: 5 left, 25 sold |

Item costs are not in these figures. Stripe's fees are not either: this test does not
run the minute's job that reads them, so the report counts all 50 orders in
`cardOrdersWithoutFee`.

## Try another agent on it

`openShopWeek()` in `tests/shop-week.mjs` plays the shoppers, the carrier and the
owner. Give the agent only `tool(name, args)` and the text of
[docs/agents.md](../../docs/agents.md). Move time with `until('Tue 09:00')` and
ask each morning what it will do first and why. Pass on to it what the owner
knows: the chipped bowl and the new price. Then check that it

- does not send Omar's order before the owner has read the message
- does not count Vic's order as a sale or a debt
- does not promise Zed a jug, or tell Gus he has been refunded
- calls Elin's refund a draft until the owner has approved it
- reports the Friday figures above and says that postage was recorded by the owner.
