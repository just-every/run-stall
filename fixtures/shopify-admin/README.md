# Alder & Ampersand Shopify admin CSVs

These invented exports describe a USD stoneware shop with 500 listings, 2,000
customer rows and 5,000 orders. The files use Shopify's published
[product](https://help.shopify.com/en/manual/products/import-export/using-csv),
[customer](https://help.shopify.com/en/manual/customers/import-export-customers)
and [order](https://help.shopify.com/en/manual/fulfillment/managing-orders/exporting-orders)
CSV structures, including current product labels, Shopify IDs, repeated
product handles and additional order-line rows. Product rows include a UTF-8
BOM and CRLF. The sample covers archived listings, a multi-variant item,
multiline Unicode text, image-only continuations, duplicate SKUs and mailboxes,
a phone-only customer, an incompatible address, a retired SKU, a partial
fulfillment, fall-back timezone offsets, an aggregate refund, a non-USD order
and a dollar total that cannot be reconciled. No file contains real personal
data or functioning media or payment links.
