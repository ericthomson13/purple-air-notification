import type { LocationRow, PastReading } from "./types";

export function listLocations(db: D1Database) {
  return db.prepare("SELECT * FROM locations ORDER BY name").all<LocationRow>();
}

export async function countLocations(db: D1Database): Promise<number> {
  const row = await db.prepare("SELECT COUNT(*) as count FROM locations").first<{ count: number }>();
  return row?.count ?? 0;
}

export function listLocationSlugs(db: D1Database) {
  return db.prepare("SELECT slug FROM locations").all<{ slug: string }>();
}

export function getLocationBySlug(db: D1Database, slug: string) {
  return db.prepare("SELECT * FROM locations WHERE slug = ?").bind(slug).first<LocationRow>();
}

export function addLocation(
  db: D1Database,
  location: {
    slug: string;
    name: string;
    sensorIndex: number;
    lat: number | null;
    lon: number | null;
    addedByChatId: number | null;
  },
) {
  return db
    .prepare("INSERT INTO locations (slug, name, sensor_index, lat, lon, added_by_chat_id) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(location.slug, location.name, location.sensorIndex, location.lat, location.lon, location.addedByChatId)
    .run();
}

// Explicit cascade rather than relying on the schema's ON DELETE CASCADE -
// D1/SQLite doesn't enforce foreign keys unless PRAGMA foreign_keys is on,
// so this can't be assumed to fire on its own.
export function deleteLocation(db: D1Database, locationId: number) {
  return db.batch([
    db.prepare("DELETE FROM readings_history WHERE location_id = ?").bind(locationId),
    db.prepare("DELETE FROM subscriptions WHERE location_id = ?").bind(locationId),
    db.prepare("DELETE FROM sensor_reports WHERE location_id = ?").bind(locationId),
    db.prepare("DELETE FROM sensor_swaps WHERE location_id = ?").bind(locationId),
    db.prepare("DELETE FROM locations WHERE id = ?").bind(locationId),
  ]);
}

// Used when a location's sensor turns out to be unreliable (e.g. diverging
// A/B channels) and gets swapped for a healthier nearby one.
// Also records the swap in sensor_swaps (old sensor read in the same batch,
// before the update) so automatic swaps stay auditable - see the weekly digest.
export function updateLocationSensor(db: D1Database, locationId: number, sensorIndex: number, reason = "unspecified") {
  return db.batch([
    db
      .prepare(
        `INSERT INTO sensor_swaps (location_id, slug, from_sensor, to_sensor, reason)
         SELECT id, slug, sensor_index, ?, ? FROM locations WHERE id = ? AND sensor_index != ?`,
      )
      .bind(sensorIndex, reason, locationId, sensorIndex),
    db.prepare("UPDATE locations SET sensor_index = ? WHERE id = ?").bind(sensorIndex, locationId),
  ]);
}

export async function getRecentSensorSwaps(db: D1Database, days: number) {
  const { results } = await db
    .prepare(
      `SELECT slug, from_sensor, to_sensor, reason, created_at FROM sensor_swaps
       WHERE created_at >= datetime('now', '-' || ? || ' days') ORDER BY created_at DESC`,
    )
    .bind(days)
    .all<{ slug: string; from_sensor: number; to_sensor: number; reason: string; created_at: string }>();
  return results;
}

export function updateLocationReading(db: D1Database, locationId: number, aqi: number, level: number) {
  return db
    .prepare("UPDATE locations SET last_aqi = ?, last_level = ?, last_checked_at = datetime('now') WHERE id = ?")
    .bind(aqi, level, locationId)
    .run();
}

export function insertReadingHistory(db: D1Database, locationId: number, aqi: number, level: number) {
  return db
    .prepare("INSERT INTO readings_history (location_id, aqi, level) VALUES (?, ?, ?)")
    .bind(locationId, aqi, level)
    .run();
}

// Most recent reading at least `minutesAgo` old, for "was X ~Nm ago" context.
export function getPastReading(db: D1Database, locationId: number, minutesAgo: number) {
  return db
    .prepare(
      `SELECT aqi, checked_at FROM readings_history
       WHERE location_id = ? AND checked_at <= datetime('now', ?)
       ORDER BY checked_at DESC LIMIT 1`,
    )
    .bind(locationId, `-${minutesAgo} minutes`)
    .first<PastReading>();
}

// Most recent `limit` readings for a location, newest first - used by the
// flatline check (see checkAndHealFlatline) to look at recent AQI variance.
// Only readings taken since the location's last sensor swap: the self-heal
// checks judge the current sensor, and the previous one's readings would
// otherwise condemn its replacement (seen as repeat swaps every few hours).
export function getRecentReadings(db: D1Database, locationId: number, limit: number) {
  return db
    .prepare(
      `SELECT aqi, checked_at FROM readings_history
       WHERE location_id = ?1
         AND checked_at > COALESCE((SELECT MAX(created_at) FROM sensor_swaps WHERE location_id = ?1), '')
       ORDER BY checked_at DESC LIMIT ?2`,
    )
    .bind(locationId, limit)
    .all<PastReading>();
}

export function purgeOldReadings(db: D1Database) {
  return db.prepare("DELETE FROM readings_history WHERE checked_at < datetime('now', '-1 day')").run();
}

// Subscribers for a location, with each one's alert threshold (defaults to 50,
// i.e. every boundary, for chats that never changed it).
export function listSubscriptionsForLocation(db: D1Database, locationId: number) {
  return db
    .prepare(
      `SELECT s.chat_id, COALESCE(c.min_aqi, 50) AS min_aqi FROM subscriptions s
       LEFT JOIN chat_settings c ON c.chat_id = s.chat_id
       WHERE s.location_id = ?`,
    )
    .bind(locationId)
    .all<{ chat_id: number; min_aqi: number }>();
}

export async function countSubscriptionsForLocation(db: D1Database, locationId: number): Promise<number> {
  const row = await db.prepare("SELECT COUNT(*) as count FROM subscriptions WHERE location_id = ?").bind(locationId).first<{ count: number }>();
  return row?.count ?? 0;
}

export async function countAllSubscriptions(db: D1Database): Promise<number> {
  const row = await db.prepare("SELECT COUNT(*) as count FROM subscriptions").first<{ count: number }>();
  return row?.count ?? 0;
}

export async function countDistinctSubscribers(db: D1Database): Promise<number> {
  const row = await db.prepare("SELECT COUNT(DISTINCT chat_id) as count FROM subscriptions").first<{ count: number }>();
  return row?.count ?? 0;
}

export function listSubscriptionsForChat(db: D1Database, chatId: number) {
  return db
    .prepare(
      `SELECT l.slug, l.name FROM subscriptions s
       JOIN locations l ON l.id = s.location_id
       WHERE s.chat_id = ?`,
    )
    .bind(chatId)
    .all<{ slug: string; name: string }>();
}

export function addSubscription(db: D1Database, chatId: number, locationId: number) {
  return db
    .prepare("INSERT OR IGNORE INTO subscriptions (chat_id, location_id) VALUES (?, ?)")
    .bind(chatId, locationId)
    .run();
}

export function removeSubscription(db: D1Database, chatId: number, locationId: number) {
  return db
    .prepare("DELETE FROM subscriptions WHERE chat_id = ? AND location_id = ?")
    .bind(chatId, locationId)
    .run();
}

// Gates /reportissue to subscribers of the location being reported, so
// reports can't be filed for locations someone has no stake in.
export async function isSubscribed(db: D1Database, chatId: number, locationId: number): Promise<boolean> {
  const row = await db
    .prepare("SELECT 1 FROM subscriptions WHERE chat_id = ? AND location_id = ? LIMIT 1")
    .bind(chatId, locationId)
    .first();
  return row !== null;
}

// Most recent report this chat filed for this location within the last
// `hours`, if any - used to rate-limit /reportissue to one per day per
// chat+location so a single sensor issue doesn't turn into a flood of admin
// notifications.
export function getRecentSensorReport(db: D1Database, chatId: number, locationId: number, hours: number) {
  return db
    .prepare(
      `SELECT id FROM sensor_reports
       WHERE chat_id = ? AND location_id = ? AND created_at >= datetime('now', ?)
       ORDER BY created_at DESC LIMIT 1`,
    )
    .bind(chatId, locationId, `-${hours} hours`)
    .first<{ id: number }>();
}

export function insertSensorReport(
  db: D1Database,
  report: { locationId: number; chatId: number; status: "auto_resolved" | "pending_review"; resolution: string },
) {
  return db
    .prepare("INSERT INTO sensor_reports (location_id, chat_id, status, resolution) VALUES (?, ?, ?, ?)")
    .bind(report.locationId, report.chatId, report.status, report.resolution)
    .run();
}

export async function getAppState(db: D1Database, key: string): Promise<{ value: string; ageMinutes: number } | null> {
  const row = await db
    .prepare("SELECT value, (julianday('now') - julianday(updated_at)) * 1440 AS age FROM app_state WHERE key = ?")
    .bind(key)
    .first<{ value: string; age: number }>();
  return row ? { value: row.value, ageMinutes: row.age } : null;
}

export function setAppState(db: D1Database, key: string, value: string) {
  return db
    .prepare(
      `INSERT INTO app_state (key, value, updated_at) VALUES (?, ?, datetime('now'))
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`,
    )
    .bind(key, value)
    .run();
}

// Fleet-wide signals for adaptive poll scheduling (see src/polling.ts):
// minutes since any location was last refreshed, whether any location is
// currently above "Good", and the biggest AQI swing / any level change over
// the last `windowMinutes` of readings_history.
export async function getPollingSignals(db: D1Database, windowMinutes: number) {
  const fleet = await db
    .prepare(
      `SELECT (julianday('now') - julianday(MAX(last_checked_at))) * 1440 AS minutes_since_poll,
              COALESCE(MAX(CASE WHEN last_level > 0 THEN 1 ELSE 0 END), 0) AS elevated
       FROM locations`,
    )
    .first<{ minutes_since_poll: number | null; elevated: number }>();
  const recent = await db
    .prepare(
      `SELECT COALESCE(MAX(r), 0) AS max_range, COALESCE(MAX(changed), 0) AS any_level_change FROM (
         SELECT MAX(aqi) - MIN(aqi) AS r, CASE WHEN MAX(level) != MIN(level) THEN 1 ELSE 0 END AS changed
         FROM readings_history
         WHERE checked_at >= datetime('now', '-' || ? || ' minutes')
         GROUP BY location_id
       )`,
    )
    .bind(windowMinutes)
    .first<{ max_range: number; any_level_change: number }>();
  return {
    minutesSincePoll: fleet?.minutes_since_poll ?? null,
    anyElevated: (fleet?.elevated ?? 0) === 1,
    maxAqiRange: recent?.max_range ?? 0,
    anyLevelChange: (recent?.any_level_change ?? 0) === 1,
  };
}

// Records a PurpleAir points-balance snapshot unless one was already taken
// within minAgeMinutes (so per-poll callers don't write a row every run).
export async function recordPointsSnapshot(db: D1Database, remaining: number, minAgeMinutes: number): Promise<void> {
  const last = await db
    .prepare("SELECT (julianday('now') - julianday(MAX(created_at))) * 1440 AS age FROM points_snapshots")
    .first<{ age: number | null }>();
  if (last?.age != null && last.age < minAgeMinutes) return;
  await db.prepare("INSERT INTO points_snapshots (remaining) VALUES (?)").bind(remaining).run();
}

export async function getPointsSnapshots(db: D1Database, days: number) {
  const { results } = await db
    .prepare(
      `SELECT remaining, julianday(created_at) AS day FROM points_snapshots
       WHERE created_at >= datetime('now', '-' || ? || ' days') ORDER BY created_at ASC, id ASC`,
    )
    .bind(days)
    .all<{ remaining: number; day: number }>();
  return results;
}

export function purgeOldPointsSnapshots(db: D1Database) {
  return db.prepare("DELETE FROM points_snapshots WHERE created_at < datetime('now', '-60 days')").run();
}

export interface ChatSettings {
  min_aqi: number;
  announcements: boolean;
}

export const DEFAULT_MIN_AQI = 50;

export async function getChatSettings(db: D1Database, chatId: number): Promise<ChatSettings> {
  const row = await db
    .prepare("SELECT min_aqi, announcements FROM chat_settings WHERE chat_id = ?")
    .bind(chatId)
    .first<{ min_aqi: number; announcements: number }>();
  return { min_aqi: row?.min_aqi ?? DEFAULT_MIN_AQI, announcements: (row?.announcements ?? 1) === 1 };
}

export function setChatMinAqi(db: D1Database, chatId: number, minAqi: number) {
  return db
    .prepare(
      `INSERT INTO chat_settings (chat_id, min_aqi) VALUES (?, ?)
       ON CONFLICT(chat_id) DO UPDATE SET min_aqi = excluded.min_aqi, updated_at = datetime('now')`,
    )
    .bind(chatId, minAqi)
    .run();
}

export function setChatAnnouncements(db: D1Database, chatId: number, on: boolean) {
  return db
    .prepare(
      `INSERT INTO chat_settings (chat_id, announcements) VALUES (?, ?)
       ON CONFLICT(chat_id) DO UPDATE SET announcements = excluded.announcements, updated_at = datetime('now')`,
    )
    .bind(chatId, on ? 1 : 0)
    .run();
}

// A subscriber's locations with their cached last reading - no PurpleAir call.
export function listSubscriptionDetailsForChat(db: D1Database, chatId: number) {
  return db
    .prepare(
      `SELECT l.slug, l.name, l.last_aqi, l.last_level FROM subscriptions s
       JOIN locations l ON l.id = s.location_id
       WHERE s.chat_id = ? ORDER BY l.name`,
    )
    .bind(chatId)
    .all<{ slug: string; name: string; last_aqi: number | null; last_level: number | null }>();
}

// Chats that should receive announcements: anyone subscribed to at least one
// location who hasn't opted out. Ordered by chat_id so a send can resume from
// a cursor (Workers cap subrequests per invocation, so big sends are batched).
const ANNOUNCE_RECIPIENTS = `
  FROM (SELECT DISTINCT chat_id FROM subscriptions) s
  LEFT JOIN chat_settings c ON c.chat_id = s.chat_id
  WHERE COALESCE(c.announcements, 1) = 1`;

export async function countAnnouncementChats(db: D1Database): Promise<number> {
  const row = await db.prepare(`SELECT COUNT(*) AS n ${ANNOUNCE_RECIPIENTS}`).first<{ n: number }>();
  return row?.n ?? 0;
}

export async function listAnnouncementChats(db: D1Database, afterChatId: number, limit: number): Promise<number[]> {
  const { results } = await db
    .prepare(`SELECT s.chat_id ${ANNOUNCE_RECIPIENTS} AND s.chat_id > ? ORDER BY s.chat_id LIMIT ?`)
    .bind(afterChatId, limit)
    .all<{ chat_id: number }>();
  return results.map((r) => r.chat_id);
}

export function deleteAppState(db: D1Database, key: string) {
  return db.prepare("DELETE FROM app_state WHERE key = ?").bind(key).run();
}
