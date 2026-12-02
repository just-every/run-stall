ALTER TABLE st_return_receipts ADD COLUMN inspection_json TEXT
 CHECK(inspection_json IS NULL OR json_valid(inspection_json));
