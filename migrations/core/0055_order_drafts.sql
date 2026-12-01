CREATE TABLE st_order_drafts (
 id TEXT PRIMARY KEY NOT NULL,
 revision TEXT NOT NULL,
 value_json TEXT NOT NULL CHECK(json_valid(value_json)),
 invoice_expires_at INTEGER,
 invoice_opened_at INTEGER,
 order_id TEXT UNIQUE REFERENCES st_orders(id)
);
CREATE INDEX st_order_drafts_email ON st_order_drafts(json_extract(value_json,'$.customerEmail'));
