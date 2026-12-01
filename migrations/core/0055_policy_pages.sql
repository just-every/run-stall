CREATE TABLE st_policy_pages (
  slug TEXT PRIMARY KEY CHECK (slug IN ('shipping', 'returns')),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  revision TEXT NOT NULL
);

CREATE TABLE st_policy_publications (
  id INTEGER PRIMARY KEY,
  slug TEXT NOT NULL REFERENCES st_policy_pages(slug),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  publish_at INTEGER NOT NULL
);

CREATE INDEX st_policy_publications_by_slug ON st_policy_publications (slug, publish_at DESC, id DESC);
