CREATE TABLE st_gift_cards (
 id TEXT PRIMARY KEY NOT NULL,
 code_hash TEXT NOT NULL UNIQUE,
 last_four TEXT NOT NULL,
 issued_cents INTEGER NOT NULL CHECK(issued_cents BETWEEN 1 AND 100000000),
 reason TEXT NOT NULL,
 issued_by TEXT NOT NULL,
 issued_at TEXT NOT NULL
);

CREATE TABLE st_gift_card_entries (
 kind TEXT NOT NULL CHECK(kind IN ('hold','release','refund')),
 event_id TEXT NOT NULL,
 card_id TEXT NOT NULL REFERENCES st_gift_cards(id),
 order_id TEXT NOT NULL REFERENCES st_orders(id),
 amount_cents INTEGER NOT NULL CHECK(
  (kind='hold' AND amount_cents<0) OR (kind IN ('release','refund') AND amount_cents>0)
 ),
 created_at TEXT NOT NULL,
 PRIMARY KEY(kind,event_id)
);
CREATE INDEX st_gift_card_entries_card ON st_gift_card_entries(card_id,created_at);
CREATE UNIQUE INDEX st_gift_card_order_hold ON st_gift_card_entries(order_id) WHERE kind='hold';
CREATE INDEX st_gift_card_entries_order ON st_gift_card_entries(order_id,kind);

-- SQLite serializes the balance check and debit with the order creation batch.
CREATE TRIGGER st_gift_card_funds BEFORE INSERT ON st_gift_card_entries
WHEN NEW.kind='hold' AND (
 SELECT issued_cents+COALESCE((SELECT SUM(amount_cents) FROM st_gift_card_entries WHERE card_id=NEW.card_id),0)
 FROM st_gift_cards WHERE id=NEW.card_id
)<-NEW.amount_cents
BEGIN SELECT RAISE(ABORT,'ST_GIFT_CARD_FUNDS'); END;
