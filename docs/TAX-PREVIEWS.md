# Preview sales tax

A preview asks Stripe Tax what an example sale would owe. It charges no buyer, records no tax and does not turn taxed sales on. To collect tax on real orders, read [US sales tax](SALES-TAX.md).

Previews work with a test key and with a live key. With a live key Stripe may charge for each calculation, and the text you agree to says so. Only the owner can ask for one, in **Settings → Tax settings** or through the doors below.

You need Stripe connected, a head office address and a preset tax code in Stripe, and a sales tax registration in Stripe for the state you ask about. A restricted key must be able to read the account and read and write Tax. Stall never adds a registration or files anything.

## Ask for a preview

`GET /api/stall/tax/boundary` names the data that is sent, what Stall keeps, whether the key is live and the exact text to agree to. `GET /api/stall/tax/readiness` reads the Stripe settings and your active US registrations.

Send `POST /api/stall/tax/preview` with the owner's session, this shop's `Origin` header and a JSON object:

- `id`: a new random UUID. Keep it with the input, in case the answer is lost.
- `consent`: the exact text from the boundary door.
- `destination` and `shipFrom`: full US addresses with `line1`, optional `line2`, `city`, two-letter `state`, `postal_code` and `country: "US"`.
- `lines`: one to 50 entries, each with its own `reference`, a positive `unitCents`, a whole `quantity` and a Stripe `taxCode`.
- `shippingCents`: the postage after any discount, zero or more.

All amounts are whole US cents without tax. The answer has the tax, the total, Stripe's calculation reference, when it expires, and the breakdown Stripe gives. Stall adds no county, city or district that Stripe does not name. If Stripe fails, Stall never assumes a zero rate.

`GET /api/stall/tax/previews` shows the latest 100 previews, with the full count. Stall keeps no street addresses with them. They travel in an archive; keys and sessions do not.

## When an answer is lost

Keep the original UUID and input. Find the calculation ID in Stripe, then send the same preview again with `calculationId`. Stall reads that calculation and checks its addresses, amounts and tax codes. It never asks for a second one in its place, and it refuses a calculation that does not match.

A preview from a restored archive can only be read, or recovered in this way.
