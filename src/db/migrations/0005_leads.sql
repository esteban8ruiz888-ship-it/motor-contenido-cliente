-- Keyword leads: people who commented an offer keyword on one of the owner's own posts.
-- Usernames are personal data kept only for the owner's follow-up.
CREATE TABLE keyword_leads (
  comment_id    TEXT PRIMARY KEY,
  post_id       TEXT NOT NULL REFERENCES posts(id),
  keyword       TEXT NOT NULL,
  offer_id      TEXT,
  username      TEXT NOT NULL,
  commented_at  INTEGER NOT NULL,
  first_seen_at INTEGER NOT NULL,
  status        TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','contacted','won','lost')),
  contacted_at  INTEGER
);
CREATE INDEX idx_keyword_leads_post ON keyword_leads(post_id);
CREATE INDEX idx_keyword_leads_status ON keyword_leads(status, commented_at);
