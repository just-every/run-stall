CREATE TABLE st_shipping_batches (
 id TEXT PRIMARY KEY NOT NULL,
 revision TEXT NOT NULL,
 value_json TEXT NOT NULL CHECK(json_valid(value_json)),
 approval_json TEXT CHECK(approval_json IS NULL OR json_valid(approval_json))
);
