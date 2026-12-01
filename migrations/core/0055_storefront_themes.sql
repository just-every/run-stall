CREATE TABLE st_theme_revisions (
  id TEXT PRIMARY KEY NOT NULL,
  value_json TEXT NOT NULL CHECK(json_valid(value_json)),
  published_at TEXT
);
CREATE TABLE st_theme_state (
  id INTEGER PRIMARY KEY CHECK(id=1),
  draft_id TEXT REFERENCES st_theme_revisions(id),
  published_id TEXT REFERENCES st_theme_revisions(id)
);
