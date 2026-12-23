# Squarespace exports into Stall and Pier

`prepare.mjs` turns what Squarespace lets you download into the files the
reviewed imports of Stall and Pier take. It reads and writes local files and
sends nothing anywhere. The guide is
[Move a whole shop](../../docs/MOVE-IN.md#move-a-whole-shop), with
[the notes for Squarespace](../../docs/MOVE-IN.md#from-squarespace).

Put three exports in one folder under these names:

| File | Where Squarespace makes it |
| --- | --- |
| `products.csv` | **Products → Physical → Export all** |
| `orders.csv` | **Orders → Export**, every order, not a filtered list |
| `profiles.csv` | **Contacts → Export**, everyone |

```sh
node examples/squarespace-move-in/prepare.mjs ./old ./ready
node examples/squarespace-move-in/prepare.mjs ./old ./ready 01342,01345 Asheville
```

The third argument names orders that finish in Squarespace although they look
ready to send. The last is a warehouse name for Pier. A column that is missing,
an amount or a time that cannot be read, or an order number that is not in the
export stops the script and says which.

| Written | For |
| --- | --- |
| `products-for-stall.csv` | **Move in** in Stall, in the column layout of its full product import |
| `pier-items.csv`, `pier-locations.csv`, `pier-positions.csv` | Pier's reviewed import |
| `customers-N.json`, `consent-N.json`, `history-N.json` | **Bring in customers, marketing choices and past orders**, 200 rows each |
| `yes-to-confirm-N.json` | People who said yes to marketing, with the date Squarespace noted, for the owner to confirm in the same place |
| `open-orders.json` | **Bring in paid orders still to be sent** |
| `stock.csv` | Opening stock beside Squarespace's own figure, to check against the shelf |
| `report.json` | Totals to check, what finishes in Squarespace, what does not move and whose yes to marketing has no date |

`tests/squarespace-move-in.mjs` moves a small invented shop into the built
Worker. Its column names follow public descriptions of the exports. They are
not a real export, so check your own totals.
