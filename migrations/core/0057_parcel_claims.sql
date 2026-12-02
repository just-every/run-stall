CREATE TABLE st_parcel_claims (
 id TEXT PRIMARY KEY NOT NULL,
 order_id TEXT NOT NULL,
 dispatch_id TEXT NOT NULL,
 revision TEXT NOT NULL,
 value_json TEXT NOT NULL CHECK(json_valid(value_json)),
 UNIQUE(order_id,dispatch_id)
);
