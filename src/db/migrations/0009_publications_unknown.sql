-- Publications gain an 'unknown' status (Instagram may or may not have published: the owner must check before retrying),
-- the container id (saved right before media_publish so an unknown outcome can be checked), and a heartbeat so a long
-- upload or a slow Instagram processing is not mistaken for a dead attempt.
-- SQLite cannot change a CHECK constraint, so the table is rebuilt (the 0008 migration is left as it was).
CREATE TABLE publications_new (
  id           TEXT PRIMARY KEY,
  kind         TEXT NOT NULL CHECK (kind IN ('reel','carousel')),
  source_id    TEXT NOT NULL,
  status       TEXT NOT NULL CHECK (status IN ('pending','publishing','published','failed','unknown')),
  caption      TEXT,
  ig_media_id  TEXT,
  permalink    TEXT,
  error        TEXT,
  created_at   INTEGER NOT NULL,
  published_at INTEGER,
  container_id TEXT,
  heartbeat_at INTEGER
);
INSERT INTO publications_new (id, kind, source_id, status, caption, ig_media_id, permalink, error, created_at, published_at, heartbeat_at)
  SELECT id, kind, source_id, status, caption, ig_media_id, permalink, error, created_at, published_at, created_at FROM publications;
DROP TABLE publications;
ALTER TABLE publications_new RENAME TO publications;
CREATE UNIQUE INDEX uq_publications_active ON publications(kind, source_id) WHERE status IN ('pending','publishing','published','unknown');
CREATE INDEX idx_publications_source ON publications(kind, source_id, created_at);
