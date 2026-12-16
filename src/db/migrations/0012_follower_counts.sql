-- Followers per platform and day (YYYY-MM-DD in the owner's time zone). Instagram is read by the metrics job, TikTok is typed in by hand.
-- A second reading on the same day replaces the first, so the table keeps one number per day.
CREATE TABLE follower_counts (
  platform TEXT NOT NULL,
  day      TEXT NOT NULL,
  count    INTEGER NOT NULL CHECK (count >= 0),
  PRIMARY KEY (platform, day)
);
