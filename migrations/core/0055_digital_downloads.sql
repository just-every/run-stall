-- Private merchant files travel with the business archive, like catalog media.
-- Uploaded versions are immutable so past purchases keep the original bytes.
CREATE TABLE st_digital_files (
 id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL, size INTEGER NOT NULL,
 data TEXT NOT NULL, created_at TEXT NOT NULL
);
