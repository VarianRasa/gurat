-- Gurat Migration 0002: Creator Profile Website URL, Subscription Cancellation Metadata, and Content Moderation Reports (D1 / SQLite)

PRAGMA foreign_keys = ON;

ALTER TABLE users ADD COLUMN website_url TEXT;

ALTER TABLE memberships ADD COLUMN cancel_at_period_end INTEGER NOT NULL DEFAULT 0 CHECK (cancel_at_period_end IN (0, 1));
ALTER TABLE memberships ADD COLUMN canceled_at TEXT;

CREATE TABLE IF NOT EXISTS content_reports (
  id TEXT PRIMARY KEY,
  reporter_id TEXT NOT NULL,
  target_type TEXT NOT NULL CHECK (target_type IN ('artwork', 'brush')),
  target_id TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('spam', 'copyright', 'inappropriate', 'broken', 'other')),
  details TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'reviewed', 'resolved', 'dismissed')),
  created_at TEXT NOT NULL,
  UNIQUE (reporter_id, target_type, target_id),
  FOREIGN KEY (reporter_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_content_reports_target ON content_reports(target_type, target_id);
CREATE INDEX IF NOT EXISTS idx_content_reports_status ON content_reports(status);
