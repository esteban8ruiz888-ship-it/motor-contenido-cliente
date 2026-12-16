-- Human-approved publications to Instagram. One row per attempt; the partial unique index is the lock:
-- a source (script or carousel) cannot have two attempts that are pending, publishing or published at once,
-- while failed attempts stay as history and can be retried.
CREATE TABLE publications (
  id           TEXT PRIMARY KEY,
  kind         TEXT NOT NULL CHECK (kind IN ('reel','carousel')),
  source_id    TEXT NOT NULL,
  status       TEXT NOT NULL CHECK (status IN ('pending','publishing','published','failed')),
  caption      TEXT,
  ig_media_id  TEXT,
  permalink    TEXT,
  error        TEXT,
  created_at   INTEGER NOT NULL,
  published_at INTEGER
);
CREATE UNIQUE INDEX uq_publications_active ON publications(kind, source_id) WHERE status IN ('pending','publishing','published');
CREATE INDEX idx_publications_source ON publications(kind, source_id, created_at);
