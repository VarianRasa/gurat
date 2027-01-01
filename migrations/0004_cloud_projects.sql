-- Gurat Private Cloud Projects Schema (D1 / SQLite)
-- Stores per-user private project metadata; payloads and thumbnails are stored in R2.
-- Timestamps: client_updated_at in Unix ms, created_at/updated_at in Unix seconds.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS user_projects (
  id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  schema_version INTEGER NOT NULL DEFAULT 5,
  stroke_count INTEGER NOT NULL DEFAULT 0,
  byte_size INTEGER NOT NULL DEFAULT 0,
  project_r2_key TEXT NOT NULL,
  thumbnail_r2_key TEXT,
  client_updated_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_user_projects_user_updated
  ON user_projects(user_id, client_updated_at DESC);
