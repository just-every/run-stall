-- Extend the append-only ledger without changing any existing entry.
CREATE TABLE st_customer_balance_ledger_next (
 id TEXT PRIMARY KEY NOT NULL,
 account_id TEXT NOT NULL REFERENCES st_customer_balance_accounts(id),
 command_id TEXT NOT NULL UNIQUE,
 kind TEXT NOT NULL CHECK(kind IN ('gift','credit')),
 action TEXT NOT NULL CHECK(action IN ('issue','adjust') OR (kind='credit' AND action IN ('redeem','refund'))),
 amount_cents INTEGER NOT NULL CHECK(typeof(amount_cents)='integer' AND
  ((action IN ('issue','refund') AND amount_cents>0) OR (action IN ('adjust','redeem') AND amount_cents<0))),
 currency TEXT NOT NULL CHECK(currency='usd'),
 previous_revision TEXT NOT NULL,
 revision TEXT NOT NULL UNIQUE,
 actor_id TEXT NOT NULL,
 created_at TEXT NOT NULL
);
CREATE TABLE st_customer_balance_details_next (
 entry_id TEXT PRIMARY KEY NOT NULL REFERENCES st_customer_balance_ledger_next(id),
 request_hash TEXT NOT NULL,
 reason TEXT NOT NULL
);
INSERT INTO st_customer_balance_ledger_next SELECT * FROM st_customer_balance_ledger;
INSERT INTO st_customer_balance_details_next SELECT * FROM st_customer_balance_details;
DROP TABLE st_customer_balance_details;
DROP TABLE st_customer_balance_ledger;
ALTER TABLE st_customer_balance_ledger_next RENAME TO st_customer_balance_ledger;
ALTER TABLE st_customer_balance_details_next RENAME TO st_customer_balance_details;
CREATE INDEX st_customer_balance_ledger_account ON st_customer_balance_ledger(account_id,created_at,id);
CREATE TRIGGER st_customer_balance_ledger_no_update BEFORE UPDATE ON st_customer_balance_ledger
BEGIN SELECT RAISE(ABORT,'Balance financial entries are append-only'); END;
CREATE TRIGGER st_customer_balance_ledger_no_delete BEFORE DELETE ON st_customer_balance_ledger
BEGIN SELECT RAISE(ABORT,'Balance financial entries are append-only'); END;

-- A promoted credit checkout reserves the discount before marking the order
-- paid, then consumes it against the verified debit in the same transaction.
DROP TRIGGER st_promotion_allocation_update;
CREATE TRIGGER st_promotion_allocation_update BEFORE UPDATE ON st_promotion_allocations BEGIN
 SELECT CASE WHEN NEW.order_id<>OLD.order_id OR NEW.promotion_id<>OLD.promotion_id OR NEW.promotion_revision<>OLD.promotion_revision
  OR NEW.code_hash IS NOT OLD.code_hash OR NEW.discount_cents<>OLD.discount_cents OR NEW.reserved_at<>OLD.reserved_at
  OR (NEW.customer_key<>OLD.customer_key AND (NEW.customer_key<>'erased:'||OLD.order_id OR NEW.status<>OLD.status OR NEW.used_at IS NOT OLD.used_at))
  OR ((NEW.status<>OLD.status OR NEW.used_at IS NOT OLD.used_at) AND (
   OLD.status<>'reserved' OR NEW.status<>'used' OR NEW.used_at IS NULL
   OR NOT EXISTS(SELECT 1 FROM st_orders o WHERE o.id=NEW.order_id
    AND json_extract(o.value_json,'$.payment.paidAt')=NEW.used_at
    AND ((COALESCE(json_extract(o.value_json,'$.payment.source'),'stripe')='stripe'
      AND json_extract(o.value_json,'$.payment.intentId') IS NOT NULL AND json_extract(o.value_json,'$.payment.sessionId') IS NOT NULL)
     OR (json_extract(o.value_json,'$.payment.source')='store_credit'
      AND EXISTS(SELECT 1 FROM st_customer_balance_ledger l WHERE l.command_id='checkout:'||o.id AND l.action='redeem'
       AND l.amount_cents=-json_extract(o.value_json,'$.totalCents') AND l.created_at=NEW.used_at))))))
  THEN RAISE(ABORT,'ST_PROMOTION_ALLOCATION_IMMUTABLE') END;
END;
