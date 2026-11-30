CREATE TABLE IF NOT EXISTS locations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  sensor_index INTEGER NOT NULL,
  lat REAL,
  lon REAL,
  last_aqi INTEGER,
  last_level INTEGER,
  last_checked_at TEXT,
  -- Telegram chat_id of whoever ran /addlocation for this row (NULL for
  -- locations registered via the /admin/locations HTTP endpoint, e.g. the
  -- seeded Leadville, CO). Only this chat - or the admin endpoint - may
  -- remove the location via /removelocation.
  added_by_chat_id INTEGER
);

CREATE TABLE IF NOT EXISTS subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id INTEGER NOT NULL,
  location_id INTEGER NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(chat_id, location_id)
);

-- One row per poll per location. Used to report "was X ~30m ago" alongside
-- threshold-crossing alerts. Purged after 1 day (see purgeOldReadings in
-- db.ts) since we only need recent history for trend context, not a
-- long-term archive.
CREATE TABLE IF NOT EXISTS readings_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  location_id INTEGER NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
  aqi INTEGER NOT NULL,
  level INTEGER NOT NULL,
  checked_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_readings_history_location_checked
  ON readings_history(location_id, checked_at);

-- One row per /reportissue call. Doubles as a 24h-per-chat-per-location rate
-- limit (see getRecentSensorReport) and an audit trail of what the
-- flatline/divergence self-heal checks did (or didn't) confirm when a
-- subscriber flagged a sensor.
CREATE TABLE IF NOT EXISTS sensor_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  location_id INTEGER NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
  chat_id INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  status TEXT NOT NULL CHECK (status IN ('auto_resolved', 'pending_review')),
  resolution TEXT
);

CREATE INDEX IF NOT EXISTS idx_sensor_reports_chat_location_created
  ON sensor_reports(chat_id, location_id, created_at);

-- Tiny key/value store for operational state that must survive between
-- scheduled runs (e.g. when we last paged the admin about running out of
-- PurpleAir points, so a 10-minute cron doesn't re-page every run).
CREATE TABLE IF NOT EXISTS app_state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Audit trail of automatic sensor swaps (divergence/offline/flatline/erratic
-- self-heals). Swaps are deliberately silent to subscribers and the admin, so
-- this is what the weekly digest summarizes - and what shows if a location
-- keeps churning through sensors.
CREATE TABLE IF NOT EXISTS sensor_swaps (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  location_id INTEGER NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
  slug TEXT NOT NULL,
  from_sensor INTEGER NOT NULL,
  to_sensor INTEGER NOT NULL,
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_sensor_swaps_created ON sensor_swaps(created_at);

-- Periodic PurpleAir API-points balance snapshots, used to estimate burn rate
-- and remaining runway (see src/points.ts). Purged after 60 days.
CREATE TABLE IF NOT EXISTS points_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  remaining INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_points_snapshots_created ON points_snapshots(created_at);

-- Per-chat preferences (one row per chat that has changed a setting, absent =
-- defaults). min_aqi: only alert when the highest AQI boundary crossed is at
-- or above this (50/100/150/200/300, where 50 = every boundary, the original
-- behavior). announcements: 1 = receives operator announcements (/announce),
-- 0 = opted out via /updates off.
CREATE TABLE IF NOT EXISTS chat_settings (
  chat_id INTEGER PRIMARY KEY,
  min_aqi INTEGER NOT NULL DEFAULT 50,
  announcements INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
