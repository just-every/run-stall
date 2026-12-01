-- Consumption belongs to the order line, including after a shop restore.
CREATE TABLE st_download_uses (
 order_id TEXT NOT NULL REFERENCES st_orders(id), line_index INTEGER NOT NULL,
 used INTEGER NOT NULL CHECK(used > 0), PRIMARY KEY(order_id, line_index)
);
