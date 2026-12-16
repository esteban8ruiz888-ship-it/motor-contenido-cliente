-- Reels the owner uploaded to TikTok by hand (TikTok has no publishing API for this app). One row per script; the first tap is kept.
CREATE TABLE tiktok_uploads (
  script_id   TEXT PRIMARY KEY REFERENCES scripts(id),
  uploaded_at INTEGER NOT NULL
);
