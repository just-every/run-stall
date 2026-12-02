CREATE TABLE st_cart_recovery (
 cart_id TEXT PRIMARY KEY NOT NULL REFERENCES st_shop_carts(id) ON DELETE CASCADE,
 cart_revision TEXT NOT NULL,
 email_hash TEXT NOT NULL,
 policy_version TEXT NOT NULL,
 snapshot_json TEXT NOT NULL CHECK(json_valid(snapshot_json)),
 due_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL,
 token_hash TEXT UNIQUE,
 used_at INTEGER
);
CREATE INDEX st_cart_recovery_due ON st_cart_recovery(due_at) WHERE token_hash IS NULL;
CREATE INDEX st_cart_recovery_email ON st_cart_recovery(email_hash);
