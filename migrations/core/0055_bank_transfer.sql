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

-- The original Stripe trigger still redeems card purchases. Only exact staff
-- receipt on a bank transfer checkout can redeem without Stripe evidence.
DROP TRIGGER st_promotion_allocation_update;
CREATE TRIGGER st_promotion_allocation_update BEFORE UPDATE ON st_promotion_allocations BEGIN
 SELECT CASE WHEN NEW.order_id<>OLD.order_id OR NEW.promotion_id<>OLD.promotion_id OR NEW.promotion_revision<>OLD.promotion_revision
  OR NEW.code_hash IS NOT OLD.code_hash OR NEW.discount_cents<>OLD.discount_cents OR NEW.reserved_at<>OLD.reserved_at
  OR (NEW.customer_key<>OLD.customer_key AND (NEW.customer_key<>'erased:'||OLD.order_id OR NEW.status<>OLD.status OR NEW.used_at IS NOT OLD.used_at))
  OR ((NEW.status<>OLD.status OR NEW.used_at IS NOT OLD.used_at) AND (
   OLD.status<>'reserved' OR NEW.status<>'used' OR NEW.used_at IS NULL
   OR NOT EXISTS(SELECT 1 FROM st_orders o WHERE o.id=NEW.order_id AND json_extract(o.value_json,'$.payment.paidAt')=NEW.used_at
    AND ((json_extract(o.value_json,'$.payment.intentId') IS NOT NULL AND json_extract(o.value_json,'$.payment.sessionId') IS NOT NULL
     AND COALESCE(json_extract(o.value_json,'$.payment.source'),'stripe')='stripe')
    OR (json_extract(o.value_json,'$.bankTransfer')=1 AND json_extract(o.value_json,'$.payment.source')='staff'
     AND json_extract(o.value_json,'$.manualPayment.method')='bank_transfer'
     AND json_extract(o.value_json,'$.manualPayment.amountCents')=json_extract(o.value_json,'$.totalCents'))))))
  THEN RAISE(ABORT,'ST_PROMOTION_ALLOCATION_IMMUTABLE') END;
END;

CREATE TRIGGER st_promotion_bank_transfer_paid AFTER UPDATE ON st_orders
 WHEN json_extract(NEW.value_json,'$.promotion') IS NOT NULL
 AND json_extract(OLD.value_json,'$.payment') IS NULL
 AND json_extract(NEW.value_json,'$.bankTransfer')=1
 AND json_extract(NEW.value_json,'$.payment.source')='staff'
 BEGIN
  UPDATE st_promotion_allocations SET status='used',used_at=json_extract(NEW.value_json,'$.payment.paidAt')
  WHERE order_id=NEW.id AND status='reserved';
 END;
