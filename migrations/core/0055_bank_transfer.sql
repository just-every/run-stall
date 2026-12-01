CREATE TABLE st_bank_transfer_settings (
 id INTEGER PRIMARY KEY CHECK(id=1),
 revision TEXT NOT NULL,
 enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
 instructions TEXT NOT NULL
);

CREATE TABLE st_bank_transfer_instructions (
 order_id TEXT PRIMARY KEY NOT NULL REFERENCES st_orders(id) ON DELETE CASCADE,
 instructions TEXT NOT NULL
);
