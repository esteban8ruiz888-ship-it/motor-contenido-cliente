-- Learning loop (T14): learned feature weights and post-mortems of own posts.
CREATE TABLE learned_weights (
  id           TEXT PRIMARY KEY,
  computed_at  INTEGER NOT NULL,
  own_posts    INTEGER NOT NULL,
  own_share    REAL NOT NULL,
  weights_json TEXT NOT NULL,
  report_md    TEXT NOT NULL
);
CREATE INDEX idx_learned_weights_computed ON learned_weights(computed_at);

-- One post-mortem per post. Proposed lessons are only proposals until the owner approves them.
CREATE TABLE post_mortems (
  id                    TEXT PRIMARY KEY,
  post_id               TEXT NOT NULL UNIQUE REFERENCES posts(id),
  kind                  TEXT NOT NULL CHECK (kind IN ('new_best','breakout','flop')),
  x                     REAL NOT NULL,
  body_md               TEXT NOT NULL,
  proposed_lessons_json TEXT NOT NULL,
  status                TEXT NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','approved','rejected')),
  created_at            INTEGER NOT NULL
);
