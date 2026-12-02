-- Preserve promotion reservations across card, bank transfer and store credit payments.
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
       AND l.amount_cents=-json_extract(o.value_json,'$.totalCents') AND l.created_at=NEW.used_at))
     OR (json_extract(o.value_json,'$.bankTransfer')=1 AND json_extract(o.value_json,'$.payment.source')='staff'
      AND json_extract(o.value_json,'$.manualPayment.method')='bank_transfer'
      AND json_extract(o.value_json,'$.manualPayment.amountCents')=json_extract(o.value_json,'$.totalCents'))))))
  THEN RAISE(ABORT,'ST_PROMOTION_ALLOCATION_IMMUTABLE') END;
END;
