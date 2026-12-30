-- Gurat Community Hub & Creator Subscriptions Schema (D1 / SQLite)
-- All timestamp columns store integer Unix epoch seconds.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  email_verified INTEGER NOT NULL DEFAULT 0 CHECK (email_verified IN (0, 1)),
  password_hash TEXT,
  password_salt TEXT,
  avatar_url TEXT,
  bio TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE IF NOT EXISTS oauth_accounts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  provider TEXT NOT NULL CHECK (provider IN ('google', 'github')),
  provider_user_id TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE (provider, provider_user_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_oauth_accounts_user_id ON oauth_accounts(user_id);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  ip_hash TEXT,
  user_agent TEXT,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL DEFAULT 0,
  window_start INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rate_limits_expires_at ON rate_limits(expires_at);

CREATE TABLE IF NOT EXISTS creator_tiers (
  id TEXT PRIMARY KEY,
  creator_id TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  price_idr INTEGER NOT NULL DEFAULT 0 CHECK (price_idr >= 0),
  price_usd_cents INTEGER NOT NULL DEFAULT 0 CHECK (price_usd_cents >= 0),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  FOREIGN KEY (creator_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_creator_tiers_creator_id ON creator_tiers(creator_id);

CREATE TABLE IF NOT EXISTS follows (
  follower_id TEXT NOT NULL,
  creator_id TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (follower_id, creator_id),
  CHECK (follower_id <> creator_id),
  FOREIGN KEY (follower_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (creator_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_follows_creator_id ON follows(creator_id);

CREATE TABLE IF NOT EXISTS memberships (
  id TEXT PRIMARY KEY,
  subscriber_id TEXT NOT NULL,
  creator_id TEXT NOT NULL,
  tier_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active', 'cancelled', 'expired', 'pending')),
  provider TEXT NOT NULL CHECK (provider IN ('sandbox', 'stripe', 'midtrans')),
  provider_subscription_id TEXT,
  current_period_end INTEGER NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE (subscriber_id, creator_id),
  FOREIGN KEY (subscriber_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (creator_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (tier_id) REFERENCES creator_tiers(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_memberships_subscriber_id ON memberships(subscriber_id);
CREATE INDEX IF NOT EXISTS idx_memberships_creator_id ON memberships(creator_id);
CREATE INDEX IF NOT EXISTS idx_memberships_expires_at ON memberships(current_period_end);

CREATE TABLE IF NOT EXISTS payment_transactions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  creator_id TEXT NOT NULL,
  tier_id TEXT NOT NULL,
  provider TEXT NOT NULL CHECK (provider IN ('sandbox', 'stripe', 'midtrans')),
  provider_order_id TEXT NOT NULL UNIQUE,
  provider_payment_intent_id TEXT,
  amount INTEGER NOT NULL CHECK (amount >= 0),
  platform_fee_amount INTEGER NOT NULL CHECK (platform_fee_amount >= 0),
  creator_net_amount INTEGER NOT NULL CHECK (creator_net_amount >= 0),
  currency TEXT NOT NULL CHECK (currency IN ('IDR', 'USD')),
  status TEXT NOT NULL CHECK (status IN ('pending', 'paid', 'failed', 'refunded')),
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (creator_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (tier_id) REFERENCES creator_tiers(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_payment_transactions_user_id ON payment_transactions(user_id);
CREATE INDEX IF NOT EXISTS idx_payment_transactions_creator_id ON payment_transactions(creator_id);
CREATE INDEX IF NOT EXISTS idx_payment_transactions_payment_intent_id ON payment_transactions(provider_payment_intent_id);
CREATE INDEX IF NOT EXISTS idx_payment_transactions_created_at ON payment_transactions(created_at DESC);

CREATE TABLE IF NOT EXISTS community_artworks (
  id TEXT PRIMARY KEY,
  author_id TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  tags_json TEXT NOT NULL DEFAULT '[]',
  access_level TEXT NOT NULL DEFAULT 'free' CHECK (access_level IN ('free', 'subscribers')),
  preview_r2_key TEXT,
  thumbnail_r2_key TEXT NOT NULL,
  project_r2_key TEXT NOT NULL,
  stroke_count INTEGER NOT NULL DEFAULT 0 CHECK (stroke_count >= 0),
  downloads_count INTEGER NOT NULL DEFAULT 0 CHECK (downloads_count >= 0),
  likes_count INTEGER NOT NULL DEFAULT 0 CHECK (likes_count >= 0),
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_community_artworks_author_id ON community_artworks(author_id);
CREATE INDEX IF NOT EXISTS idx_community_artworks_created_at ON community_artworks(created_at DESC);

CREATE TABLE IF NOT EXISTS community_brushes (
  id TEXT PRIMARY KEY,
  author_id TEXT NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  access_level TEXT NOT NULL DEFAULT 'free' CHECK (access_level IN ('free', 'subscribers')),
  preview_r2_key TEXT,
  thumbnail_r2_key TEXT,
  brush_json TEXT NOT NULL,
  downloads_count INTEGER NOT NULL DEFAULT 0 CHECK (downloads_count >= 0),
  likes_count INTEGER NOT NULL DEFAULT 0 CHECK (likes_count >= 0),
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_community_brushes_author_id ON community_brushes(author_id);
CREATE INDEX IF NOT EXISTS idx_community_brushes_created_at ON community_brushes(created_at DESC);

CREATE TABLE IF NOT EXISTS community_likes (
  user_id TEXT NOT NULL,
  target_type TEXT NOT NULL CHECK (target_type IN ('artwork', 'brush')),
  target_id TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (user_id, target_type, target_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_community_likes_target ON community_likes(target_type, target_id);
