-- Gurat Real-Time Collaboration Rooms Schema (D1 / SQLite)
-- All timestamp columns store integer Unix epoch seconds.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS collab_rooms (
  id TEXT PRIMARY KEY,
  host_user_id TEXT NOT NULL,
  project_name TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  FOREIGN KEY (host_user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_collab_rooms_host ON collab_rooms(host_user_id, is_active);
