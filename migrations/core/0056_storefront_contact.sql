CREATE TABLE st_contact_messages (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  order_reference TEXT,
  message TEXT NOT NULL,
  received_at INTEGER NOT NULL,
  client_key TEXT,
  review_reason TEXT CHECK (review_reason IN ('honeypot','sender_limit','client_limit')),
  mail_status TEXT NOT NULL CHECK (mail_status IN ('held','forwarding','sent','failed','unavailable','suppressed'))
);
CREATE INDEX st_contact_messages_received ON st_contact_messages(received_at,id);
CREATE INDEX st_contact_messages_sender ON st_contact_messages(email,received_at);
CREATE INDEX st_contact_messages_client ON st_contact_messages(client_key,received_at);
