CREATE TABLE st_local_stock (
 product_id TEXT NOT NULL,
 sku TEXT NOT NULL,
 on_hand INTEGER NOT NULL CHECK(on_hand BETWEEN 0 AND 100000000),
 revision TEXT NOT NULL,
 PRIMARY KEY(product_id, sku)
);
CREATE TABLE st_local_stock_claims (
 order_id TEXT NOT NULL,
 product_id TEXT NOT NULL,
 sku TEXT NOT NULL,
 quantity INTEGER NOT NULL CONSTRAINT ST_LOCAL_STOCK_UNAVAILABLE CHECK(quantity > 0),
 expires_at INTEGER NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('held', 'committed', 'shipped', 'released')),
 PRIMARY KEY(order_id, sku)
);
CREATE INDEX st_local_stock_claims_variant ON st_local_stock_claims(product_id, sku, status, expires_at);

CREATE VIEW st_local_stock_balance AS
SELECT s.*,
 COALESCE(SUM(CASE WHEN c.status = 'committed' THEN c.quantity END), 0) AS committed,
 COALESCE(SUM(CASE WHEN c.status = 'held' THEN c.quantity END), 0) AS held,
 s.on_hand - COALESCE(SUM(c.quantity), 0) AS available
FROM st_local_stock s
LEFT JOIN st_local_stock_claims c ON c.product_id = s.product_id AND c.sku = s.sku
 AND (c.status = 'committed' OR (c.status = 'held' AND c.expires_at > unixepoch()))
GROUP BY s.product_id, s.sku;

CREATE TRIGGER st_local_stock_check_adjustment BEFORE UPDATE OF on_hand ON st_local_stock
WHEN NEW.on_hand < (SELECT committed + held FROM st_local_stock_balance WHERE product_id = OLD.product_id AND sku = OLD.sku)
BEGIN
 SELECT RAISE(ABORT, 'ST_LOCAL_STOCK_COMMITTED');
END;

CREATE TABLE st_local_stock_movements (
 id TEXT PRIMARY KEY NOT NULL,
 product_id TEXT NOT NULL,
 sku TEXT NOT NULL,
 before_count INTEGER NOT NULL,
 after_count INTEGER NOT NULL,
 reason TEXT NOT NULL,
 at TEXT NOT NULL,
 order_id TEXT,
 UNIQUE(order_id, sku)
);
CREATE INDEX st_local_stock_movements_variant ON st_local_stock_movements(product_id, sku, at DESC);
