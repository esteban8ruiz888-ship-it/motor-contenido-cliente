-- Publications gain the 'story' kind (an Instagram Story published from an uploaded image or video, or from a carousel slide).
-- SQLite cannot change a CHECK constraint, so the table is rebuilt exactly like 0009 did (0008 and 0009 are left as they were). Every row is kept.
CREATE TABLE publications_new (
  id           TEXT PRIMARY KEY,
  kind         TEXT NOT NULL CHECK (kind IN ('reel','carousel','story')),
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
INSERT INTO publications_new (id, kind, source_id, status, caption, ig_media_id, permalink, error, created_at, published_at, container_id, heartbeat_at)
  SELECT id, kind, source_id, status, caption, ig_media_id, permalink, error, created_at, published_at, container_id, heartbeat_at FROM publications;
DROP TABLE publications;
ALTER TABLE publications_new RENAME TO publications;
CREATE UNIQUE INDEX uq_publications_active ON publications(kind, source_id) WHERE status IN ('pending','publishing','published','unknown');
CREATE INDEX idx_publications_source ON publications(kind, source_id, created_at);
