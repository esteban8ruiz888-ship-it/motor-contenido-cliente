-- AI news read each morning (Anthropic, OpenAI, Google AI, Hacker News, GitHub). Read-only sources; kept 30 days.
-- url is unique: a second fetch of the same item updates its stars/score and keeps the first fetched_at.
-- picked_at / pick_why / pick_angle: set when the daily pick chose it for a video. script_id: the last script written from it.
CREATE TABLE news_items (
  id           TEXT PRIMARY KEY,
  source       TEXT NOT NULL,
  title        TEXT NOT NULL,
  url          TEXT NOT NULL UNIQUE,
  summary      TEXT,
  published_at INTEGER,
  fetched_at   INTEGER NOT NULL,
  stars        INTEGER,
  score        INTEGER,
  picked_at    INTEGER,
  pick_why     TEXT,
  pick_angle   TEXT,
  script_id    TEXT
);
CREATE INDEX news_items_fetched ON news_items (fetched_at);
CREATE INDEX news_items_script ON news_items (script_id);
