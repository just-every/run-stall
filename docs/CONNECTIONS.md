# Pier and Stripe connections

Connect both from Stall's own page: sign in as the owner and open **Settings → Provider connections** (`/app#connections`). Nothing to edit in files and no restart.

- **Pier**: in Pier open **Channels**, add the Stall connection, choose the customer Stall's orders belong to and choose **Create Stall's key to Pier**. In Stall's **Connect Pier** form paste Pier's address (from Pier's browser tab, up to the first single slash) and the key, which starts with `pier_stall_`. Stall checks the key with Pier before saving and learns the shop customer from it. Creating a new key in Pier stops the old one; paste the new one here.
- **Stripe**: in Stripe copy the secret key from **Developers → API keys** (test mode first) and paste it into **Connect Stripe**. Stall checks the key with Stripe before saving. A Stall on your own computer needs nothing more: Stripe sends webhooks only to public web addresses, so the form has no webhook field and Stall confirms each payment by asking Stripe. An online Stall also takes a webhook signing secret (below), and its form asks for one.

Stall keeps these values encrypted in its own database (with a key derived from its session secret), reads them on every request, and never puts them in a backup or transfer: a restored or moved Stall connects again on this page. **Disconnect** removes a value saved here.

The same values can still be set as server settings, which take priority over the page (Settings then says so): `PIER_ORIGIN`, `PIER_SESSION` (`pier_channel=<key>`), `PIER_CUSTOMER_ID`, `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` in `.dev.vars` locally, or with `rer deploy --set-secret NAME` for a deployment. `deploy.json` declares them optional, so a deploy without them succeeds and the page shows Not connected.

For store-managed stock, prepare a product revision, open **Stock** in its product panel, and give each variant an opening count and reason at the Main stockroom. Publish the revision after setting the counts. Checkout holds the units for 35 minutes and verified payment commits them. Enter a shipment reference and approve the shipment in Orders after arranging delivery. Approval deducts the units once.

For Pier-managed stock, keep sellable units in Pier warehouse bins. Publication checks each Pier SKU and checkout rechecks availability. Keep store-managed items and Pier-managed items in separate checkouts. If Pier is unavailable, store-managed items can still sell. A verified payment without its stock commitment stays visible for reconciliation with the shopper. Retry an uncertain operation with its original order.

Webhooks are for an online shop. In Stripe open **Developers → Webhooks → Add endpoint**, enter `https://YOUR-SHOP-ADDRESS/api/stall/webhook`, and select `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.expired` and `checkout.session.async_payment_failed`. Save the signing secret in the online shop’s **Connect Stripe** form. Stall verifies the canonical Stripe session before recording payment and uses expiration and terminal failure events to release store-managed holds. Hosted Checkout collects card details and US shipping addresses. Browser return URLs are informational.

Use Stripe test mode for a first transaction. Stall checks payment with Stripe on customer return, during the scheduled check for recent unpaid orders, and when you choose **Reconcile**. A verified payment commits units at the order’s original stock authority. An online shop also accepts signed webhooks. Real payment processing, delivery and refunds depend on your account and provider availability.

Keep the original Stripe account and, for Pier-managed orders, the original Pier connection. Reconcile pending effects with their existing IDs. When returned units are ready to sell again, record the physical count in the variant’s stock authority.

Stripe references: [Checkout Sessions](https://docs.stripe.com/api/checkout/sessions/create), [webhook signatures](https://docs.stripe.com/webhooks/signature), [idempotent requests](https://docs.stripe.com/api/idempotent_requests), [refunds](https://docs.stripe.com/api/refunds/create).
