-- One snapshot per (post, captured_at): lets a repeated job run at the same instant be a no-op.
DELETE FROM snapshots
 WHERE rowid NOT IN (SELECT MIN(rowid) FROM snapshots GROUP BY post_id, captured_at);
CREATE UNIQUE INDEX uq_snapshots_post_captured ON snapshots(post_id, captured_at);
