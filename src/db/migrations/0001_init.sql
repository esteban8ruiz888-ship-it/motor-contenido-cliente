CREATE TABLE accounts (
  id         TEXT PRIMARY KEY,
  platform   TEXT NOT NULL,
  handle     TEXT NOT NULL,
  is_own     INTEGER NOT NULL DEFAULT 0,
  active     INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  UNIQUE (platform, handle)
);

CREATE TABLE posts (
  id            TEXT PRIMARY KEY,
  account_id    TEXT NOT NULL REFERENCES accounts(id),
  platform      TEXT NOT NULL,
  external_id   TEXT NOT NULL,
  url           TEXT,
  caption       TEXT,
  transcript    TEXT,
  published_at  INTEGER NOT NULL,
  duration_s    REAL,
  is_pinned     INTEGER NOT NULL DEFAULT 0,
  first_seen_at INTEGER NOT NULL,
  UNIQUE (platform, external_id)
);
CREATE INDEX idx_posts_account ON posts(account_id, published_at);

CREATE TABLE snapshots (
  id          TEXT PRIMARY KEY,
  post_id     TEXT NOT NULL REFERENCES posts(id),
  captured_at INTEGER NOT NULL,
  age_bucket  TEXT,
  views       INTEGER,
  likes       INTEGER,
  comments    INTEGER,
  shares      INTEGER,
  saves       INTEGER,
  reach       INTEGER
);
CREATE INDEX idx_snapshots_post ON snapshots(post_id, captured_at);

CREATE TABLE outliers (
  post_id       TEXT PRIMARY KEY REFERENCES posts(id),
  x             REAL,
  ratios_json   TEXT NOT NULL,
  floors_met    INTEGER NOT NULL,
  is_meme       INTEGER NOT NULL,
  reason        TEXT NOT NULL,
  baseline_n    INTEGER NOT NULL,
  scored_at     INTEGER NOT NULL,
  hook_pattern  TEXT,
  format        TEXT,
  angle         TEXT,
  cta_type      TEXT,
  classified_at INTEGER
);
CREATE INDEX idx_outliers_scored ON outliers(scored_at);

CREATE TABLE scripts (
  id                TEXT PRIMARY KEY,
  source_post_id    TEXT REFERENCES posts(id),
  plan_id           TEXT,
  title             TEXT NOT NULL,
  body_md           TEXT NOT NULL,
  hook_pattern      TEXT,
  format            TEXT,
  angle             TEXT,
  cta_type          TEXT,
  pillar            TEXT,
  status            TEXT NOT NULL DEFAULT 'draft'
                    CHECK (status IN ('draft','approved','rejected','filmed','published')),
  published_post_id TEXT REFERENCES posts(id),
  created_at        INTEGER NOT NULL
);
CREATE INDEX idx_scripts_status ON scripts(status);

CREATE TABLE carousels (
  id          TEXT PRIMARY KEY,
  script_id   TEXT REFERENCES scripts(id),
  title       TEXT NOT NULL,
  slides_json TEXT NOT NULL,
  out_dir     TEXT,
  status      TEXT NOT NULL DEFAULT 'draft',
  created_at  INTEGER NOT NULL
);

CREATE TABLE plans (
  id         TEXT PRIMARY KEY,
  date       TEXT NOT NULL UNIQUE,
  seed       TEXT NOT NULL,
  items_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE lessons_log (
  id         TEXT PRIMARY KEY,
  rule       TEXT NOT NULL,
  evidence   TEXT,
  source     TEXT,
  scope      TEXT,
  actor      TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE llm_cache (
  key         TEXT PRIMARY KEY,
  task        TEXT NOT NULL,
  model       TEXT NOT NULL,
  output_json TEXT NOT NULL,
  created_at  INTEGER NOT NULL
);

CREATE TABLE llm_runs (
  id          TEXT PRIMARY KEY,
  task        TEXT NOT NULL,
  model       TEXT NOT NULL,
  cache_hit   INTEGER NOT NULL DEFAULT 0,
  items       INTEGER NOT NULL DEFAULT 0,
  turns       INTEGER NOT NULL DEFAULT 0,
  duration_ms INTEGER,
  ok          INTEGER NOT NULL,
  error       TEXT,
  created_at  INTEGER NOT NULL
);
CREATE INDEX idx_llm_runs_created ON llm_runs(created_at);
