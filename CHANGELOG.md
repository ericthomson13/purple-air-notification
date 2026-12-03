# Changelog

All notable changes to this project are documented here, most recent first.
Format loosely follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
Versions correspond to `package.json`'s version, bumped via `npm version`
(see "Versioning & deploy notifications" in the README).

## [1.2.2] - 2026-12-03

### Fixed

- Runaway PurpleAir points use (~100,000/day): a location with a flat AQI (a
  calm, clean day) re-ran the nearby-sensor comparison on every poll. The
  flatline and erratic comparisons now run at most once per 24 hours per
  location and sensor (`/reportissue` still checks immediately).
- Repeat sensor swaps: the flatline/erratic checks counted readings from the
  previous sensor, which could condemn its replacement. They now only look at
  readings since the last swap.

## [1.2.1] - 2026-11-30

### Changed

- `/threshold` now accepts plain-text category names as well as AQI numbers:
  `all`, `sensitive` (Unhealthy for Sensitive Groups), `unhealthy`,
  `very unhealthy`, `hazardous` - case-insensitive, tolerant of "or worse" /
  "and above" / "+" - or `100`/`150`/`200`/`300`. Replies and `/settings` now
  describe the setting by name ("Unhealthy or worse (AQI 150+)"), and the help
  text explains it as a way to cut alert noise.
- `/subscribe` and `/addlocation` now mention `/threshold` for people on the
  default setting.
- `/announce` with no text re-shows a pending draft (preview + recipient count).

### Fixed

- The `/threshold` help text described `150` as "Unhealthy for Sensitive
  Groups and worse". 150 is the boundary into *Unhealthy*; Sensitive Groups
  begins at 100. (Behavior was always correct - only the wording was wrong.)

## [1.2.0] - 2026-11-30

### Added

- **Per-user alert thresholds.** `/threshold <all|100|150|200|300>` sets the
  smallest AQI boundary a chat wants alerts for. They're told when air quality
  crosses that boundary or any higher one, in either direction (including a
  multi-level jump that crosses a wanted boundary). Default is every boundary,
  so existing subscribers see no change. `/subscribe` and `/addlocation`
  confirmations reflect each user's own setting.
- **`/settings`**: instant readout of a chat's subscriptions (cached AQI, no
  PurpleAir call), threshold and announcement preference.
- **Announcements.** `/updates <on|off>` lets subscribers opt out of operator
  announcements (default on). Admin-only `/announce <message>` drafts one with
  a preview and recipient count, `/announce confirm` sends it (batches of 40,
  resumable, with an opt-out footer), `/announce cancel` discards it. Never
  fires automatically.
- `chat_settings` table (run `npm run db:migrate:remote`); new commands added
  to the bot's command menu (`npm run bot:profile`).

## [1.1.2] - 2026-11-30

### Added

- **PurpleAir budget in the weekly digest.** Besides the raw balance, the
  Wednesday DM now shows the average daily burn over the last 7 days and an
  estimated runway ("~12 months (about Dec 2027)"). Until there's enough
  history it says so instead of guessing.
- `points_snapshots` table (run `npm run db:migrate:remote`): a balance
  snapshot at most every 6 hours, kept 60 days. Burn only counts *drops*
  between snapshots, so a top-up doesn't distort it.

### Changed

- The low-balance warning now uses the same 7-day average for its "runs out
  within 7 days" projection instead of a single pair of snapshots, so one
  busy day (or the balance's reporting lag) is less likely to cause a false
  alarm.

## [1.1.1] - 2026-11-30

### Added

- **Swap audit log + weekly digest line.** Automatic sensor swaps are still
  silent when they happen, but are now recorded (`sensor_swaps` table - run
  `npm run db:migrate:remote`) and summarized in the weekly admin digest
  (`sensor swaps (7d): N` plus the from -> to sensor and reason for each), so a
  location that keeps churning through sensors is visible.

### Changed

- **Replacement and peer searches are outdoor-only** (`location_type=0`).
  Previously an indoor sensor could be chosen as a stand-in, or counted as a
  "peer" in flatline/erratic checks, despite reading indoor air.
- **Replacement sensors are cross-checked.** Instead of blindly taking the
  closest healthy sensor, the nearest candidates' AQIs are compared and a
  candidate that disagrees with the group's median (more than 30% / 10 AQI)
  is skipped; if none agree, no swap happens (and the admin is alerted as
  before). With fewer than 3 comparable sensors nearby it falls back to the
  nearest, rather than leave a dead location stuck.

## [1.1.0] - 2026-11-30

### Added

- **Dead-sensor self-heal.** A sensor that has been offline for 3+ hours, or
  that doesn't report a field we need (e.g. no humidity probe), is now
  swapped for the nearest healthy sensor automatically - the same way
  diverging A/B channels already were. Previously these just logged an error
  every poll, indefinitely (four of six locations had silently stopped
  updating, some for months). Shorter blips (1-3h stale) are left alone.
- If no healthy replacement exists, the admin is DM'd at most once a day
  **per location** (previously a diverging sensor could page every poll).

### Changed

- **Cheaper polls.** PurpleAir bills per field per sensor, so polling now
  requests only the five fields an AQI needs (dropped `name`, `latitude`,
  `longitude`). Coordinates are fetched on demand, only when a self-heal
  actually needs to search around a sensor.
- Replacement-sensor search now also skips candidates with no
  humidity/temperature, since they can't produce an AQI.

## [1.0.0] - 2026-11-30

First stable release. Prompted by an incident where the PurpleAir API key ran
out of prepaid points (balance hit -152) and every poll silently failed for
hours with only truncated errors in the Cloudflare logs.

### Added

- **Out-of-points alert.** A 402 from PurpleAir now stops the poll and DMs
  `ADMIN_CHAT_ID` (at most once per 24h) instead of logging one failure per
  location every cycle.
- **Low-balance warning.** Each poll checks PurpleAir's free
  `/v1/organization` endpoint and DMs the admin (at most daily) when the
  balance is under 100k points or projected, from observed burn, to run out
  within 7 days.
- **Adaptive polling.** The 10-minute cron now only polls when due: every 30
  min when everything is calm and Good, 20 min if any location is above Good
  or moving, 10 min on a large AQI swing or recent level change.
- `npm run key:rotate` to validate and swap in a new `PURPLEAIR_API_KEY`
  (`secrets:sync` only fills in missing secrets).
- `app_state` table (run `npm run db:migrate:remote`).

### Changed

- **Batched polling.** All locations' sensors are fetched in one PurpleAir
  call (`show_only=`) instead of one call each; sensors missing from the
  batch fall back to an individual fetch.
- PurpleAir API errors are now one readable line (`PurpleAir API error 402:
  PaymentRequiredError - ...`) instead of a multi-line JSON body that the
  logs dashboard truncated.
- Poll cadence is no longer a fixed 10 minutes, so the flatline/erratic
  checks' history windows (last 12-18 readings) now span longer wall-clock
  time on calm days.

## [0.2.1] - 2026-07-29

### Changed

- Successful automatic sensor self-heals (from the scheduled poll or from
  `/reportissue`) no longer DM `ADMIN_CHAT_ID` - routine swapping, especially
  between nearby/co-located sensors (e.g. Leadville's cluster, all a few
  meters apart), doesn't need a human's attention. `ADMIN_CHAT_ID` now only
  gets DM'd when a sensor is confirmed bad and nothing nearby can replace it
  - previously this exact case (a diverging sensor with no healthy
  replacement found during the scheduled poll) was silently logged
  server-side only and never reached the operator at all.

## [0.2.0] - 2026-07-29

### Added

- Automatic detection of a "flatlined" sensor: a sensor can keep reporting on
  schedule (so it never looks stale) while its AQI value has effectively
  stopped moving for hours - a real incident that motivated this release.
  The scheduled poll now checks recent history for this and, if nearby
  healthy sensors confirm it's not just a genuinely calm/stable day, swaps
  the location to a healthy one automatically - the same way it already
  self-heals sensors with disagreeing A/B channels.
- Automatic detection of the inverse failure mode: a sensor whose own AQI
  swings wildly while sensors a few meters away stay calm - a second real
  incident with the same Leadville, CO sensor, found by pulling its actual
  PurpleAir history. Confirmation pulls nearby sensors' own history over the
  same window (not just a live snapshot, which an erratic sensor could pass
  or fail depending on the exact moment it's checked) before swapping.
- `/reportissue <slug>` - any subscriber can flag a location's sensor
  themselves. The bot re-checks it immediately (all of the above) and either
  fixes it on the spot (and says so) or logs it for the operator to look
  into - no code or database changes needed per report.

## [0.1.0]

Initial release: threshold-crossing AQI alerts via Telegram, self-service
`/subscribe`/`/addlocation`/`/unsubscribe`, automatic nearest-sensor
discovery, and self-healing for sensors with disagreeing A/B channels.
