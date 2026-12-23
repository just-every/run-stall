# Stall guides

Stall is a shop of your own for a maker or small shop whose stock lives in Pier. It starts in US dollars; an Australian or New Zealand shop [sets its currency, delivery countries and GST](EXTEND-YOUR-SHOP.md#set-the-currency-and-delivery-countries) before its first price. Customers pay through your Stripe account; you manage products, orders, shipping and refunds at the Shop desk.

| Start here | What it covers |
| --- | --- |
| [Getting started](GETTING-STARTED.md) | Run locally, finish setup, connect providers and take your first test order. |
| [Adapt Stall](EXTEND-YOUR-SHOP.md) | Choose catalog fields, set a staff workflow and verify a customized shop. |
| [Products](PRODUCTS.md) | Prepare a product, publish the reviewed revision and change a listing. |
| [Collections, menus and search](SHOPFRONT.md) | Group products, build menus, tune search and read the search report. |
| [Orders, shipping and refunds](ORDERS.md) | Follow payment and stock, approve shipping, refund a line and recover pending work. |
| [Returns, exchanges and cancellations](RETURNS.md) | Publish a return policy, review eligible-line requests, decide with an explanation and set an exchange aside. |
| [US sales tax](SALES-TAX.md) | Read what Stripe Tax needs, costs and leaves to you, turn taxed sales on or off, and settle, refund and report the tax. |
| [Shipping profiles](SHIPPING.md) | Group products into profiles with their own zones, services, rates, pickup and local delivery, and assign them in bulk. |
| [Move in](MOVE-IN.md) | Move a whole Shopify shop, come from Etsy, or bring in products from another; review and apply an import, resume or undo it. |
| [Staff permissions](STAFF-PERMISSIONS.md) | Invite staff, assign functional shop access and configure refund controls. |
| [Risk review](RISK-REVIEW.md) | Configure advisory processor holds and record explicit fulfillment decisions. |
| [Workflows](WORKFLOWS.md) | Configure current-source rules, quiet hours and attributable staff follow-up. |
| [Headless storefront API](HEADLESS-API.md) | Use scoped v1 customer/cart/checkout APIs and signed minimal events. |
| [Backup and restore](BACKUP-RESTORE.md) | Save a customized shop, rehearse recovery and upgrades, and handle customer erasure. |

The Shop desk is at `/app`; customers shop at `/shop`. Owners and administrators manage shop records. In **Settings**, the archive (**Your installation, your data**), customer erasure and agent credentials are available to the owner.

For connection and technical details:

- [Pier and Stripe connections](CONNECTIONS.md) — private configuration, webhook setup and provider responsibilities.
- [Preview sales tax](TAX-PREVIEWS.md) — ask Stripe Tax about an example sale without charging anyone.
- [Agent commands, approvals and recovery](COMMANDS.md) — API payloads, permissions and provider recovery.
- [Run locally](../RUN-LOCALLY.md) — the complete RER command and installation reference.
- [First-release scope](../ACCEPTANCE.md) — the supported shop journey and its boundaries.
- [Source reuse](SOURCES.md) — the foundations Stall uses.

The public run site is at https://run-stall.com. To see it locally, follow the [README's local `/run` entry](../README.md#from-clone-to-app). A domain purchase is not needed to run your own installation.
