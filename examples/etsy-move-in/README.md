# From Etsy's downloads to Stall and Pier

`prepare.mjs` turns the files an Etsy seller can download into files the
reviewed imports take. It works on local files and sends nothing anywhere.

```sh
node examples/etsy-move-in/prepare.mjs <Etsy folder> <output folder> [Pier warehouse]
```

Run it twice. The first run writes `pieces.csv`. Fill that in, and run it again.
The order of the whole move is in [Move a whole shop](../../docs/MOVE-IN.md#move-a-whole-shop), with [the notes for Etsy](../../docs/MOVE-IN.md#from-etsy).

| It reads | For |
| --- | --- |
| `EtsyListingsDownload.csv` | Names, text, tags, photos, choices. The columns with one, two or three variations are all read. |
| `EtsySoldOrders<year>.csv` | Totals by year and the orders Etsy still has to send. Optional. |

`pieces.csv` has one row for each thing that is counted:

| Column | What to do |
| --- | --- |
| Etsy photo, Etsy title | Leave as they are. They tie the row to its listing. |
| Name | The words before the first comma or dash of the title. Shorten it to what a buyer should read. |
| SKU | Etsy's own when it is there, is legal and belongs to one listing. Otherwise a suggestion. |
| Price, On the shelf | Empty for a piece with choices. Etsy's file has one price and one count for all of them. |
| Cost | Optional, in US dollars. Pier uses it for what was earned. |
| Move | `etsy` counts the piece in Pier and keeps it for sale on Etsy alone. `no` leaves the row on Etsy and out of the count. `draft` on one row brings the piece in unpublished, for example until it can ask for an initial. |
| Check | Why the row needs a look. |

The second run stops with a list while anything is missing. Then it writes
`products.csv` for **Shop desk → Move in**, `pier-items.csv`,
`pier-locations.csv` and `pier-positions.csv` for Pier's reviewed import, and
`report.json`: the totals to check, what stays on Etsy, counted or not, which texts mention Etsy
(those products arrive as drafts), and where Etsy's count differs from the shelf.
