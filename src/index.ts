import { countryForSlug, handleTelegramUpdate, notifyAdmin } from "./commands";
import {
  addLocation,
  countAllSubscriptions,
  countDistinctSubscribers,
  countLocations,
  getAppState,
  getPointsSnapshots,
  getRecentSensorSwaps,
  getPollingSignals,
  listLocations,
  listLocationSlugs,
  listSubscriptionsForLocation,
  purgeOldPointsSnapshots,
  purgeOldReadings,
  recordPointsSnapshot,
  setAppState,
} from "./db";
import { alertWanted } from "./settings";
import { burnPerDay, formatRunway, runwayDays } from "./points";
import { shouldPollNow, VOLATILITY_WINDOW_MIN } from "./polling";
import {
  checkAndHealErratic,
  checkAndHealFlatline,
  fetchRemainingPoints,
  fetchSensorReadingsBatch,
  PURPLEAIR_OUT_OF_POINTS_STATUS,
  PurpleAirApiError,
  refreshLocationReading,
  SensorUnusableError,
  type PrefetchedReading,
} from "./purpleair";
import { formatAlert, sendTelegramMessage, type TelegramUpdate } from "./telegram";
import type { Env } from "./types";

// Must match wrangler.jsonc's second cron entry exactly - used to tell the
// two scheduled triggers apart in a single scheduled() handler. Exported so
// a test can assert it actually matches wrangler.jsonc, since nothing else
// catches the two silently drifting apart.
export const WEEKLY_DIGEST_CRON = "0 15 * * 3";

async function parseJsonBody<T>(request: Request): Promise<T | null> {
  try {
    return (await request.json()) as T;
  } catch {
    return null;
  }
}

async function handleWebhook(request: Request, env: Env): Promise<Response> {
  const secret = request.headers.get("X-Telegram-Bot-Api-Secret-Token");
  if (secret !== env.TELEGRAM_WEBHOOK_SECRET) {
    return new Response("Forbidden", { status: 403 });
  }
  const update = await parseJsonBody<TelegramUpdate>(request);
  if (!update) {
    return new Response("Invalid JSON body", { status: 400 });
  }
  await handleTelegramUpdate(update, env);
  return new Response("ok");
}

async function handleAddLocation(request: Request, env: Env): Promise<Response> {
  const auth = request.headers.get("Authorization");
  if (auth !== `Bearer ${env.ADMIN_TOKEN}`) {
    return new Response("Forbidden", { status: 403 });
  }
  const body = await parseJsonBody<{
    slug: string;
    name: string;
    sensorIndex: number;
    lat?: number;
    lon?: number;
  }>(request);
  if (!body?.slug || !body.name || !body.sensorIndex) {
    return new Response("Invalid JSON body - slug, name, and sensorIndex are required", { status: 400 });
  }
  await addLocation(env.DB, {
    slug: body.slug.toLowerCase(), // keep consistent with the self-service /addlocation path
    name: body.name,
    sensorIndex: body.sensorIndex,
    lat: body.lat ?? null,
    lon: body.lon ?? null,
    addedByChatId: null,
  });
  return new Response("created", { status: 201 });
}

// Don't re-page the operator about the same exhausted balance every poll.
const OUT_OF_POINTS_ALERT_KEY = "purpleair_out_of_points_alert";
const OUT_OF_POINTS_ALERT_COOLDOWN_MIN = 24 * 60;

// Early warning, before the 402s start: PurpleAir's balance endpoint is free,
// so check it each poll and DM the admin (at most daily) when the balance is
// low in absolute terms or - using our own observed burn between snapshots -
// projected to run out within LOW_POINTS_RUNWAY_DAYS.
export const LOW_POINTS_THRESHOLD = 100_000;
export const LOW_POINTS_RUNWAY_DAYS = 7;
const LOW_POINTS_ALERT_KEY = "purpleair_low_points_alert";
const POINTS_SNAPSHOT_MIN_AGE_MIN = 6 * 60; // don't write a snapshot row every poll
const BURN_WINDOW_DAYS = 7;

// Current balance, plus burn rate and runway averaged over the last week of
// snapshots (null until there's enough history). Records a snapshot.
async function pointsStatus(env: Env, minSnapshotAgeMin: number) {
  const remaining = await fetchRemainingPoints(env.PURPLEAIR_API_KEY);
  await recordPointsSnapshot(env.DB, remaining, minSnapshotAgeMin);
  const burn = burnPerDay(await getPointsSnapshots(env.DB, BURN_WINDOW_DAYS));
  return { remaining, burn, runway: runwayDays(remaining, burn) };
}

export async function checkPointsBalance(env: Env): Promise<void> {
  try {
    const { remaining, runway: runwayLeft } = await pointsStatus(env, POINTS_SNAPSHOT_MIN_AGE_MIN);

    const low = remaining < LOW_POINTS_THRESHOLD || (runwayLeft !== null && runwayLeft < LOW_POINTS_RUNWAY_DAYS);
    if (!low) return;

    const last = await getAppState(env.DB, LOW_POINTS_ALERT_KEY);
    if (last && last.ageMinutes < OUT_OF_POINTS_ALERT_COOLDOWN_MIN) return;
    await setAppState(env.DB, LOW_POINTS_ALERT_KEY, String(remaining));
    await notifyAdmin(
      env,
      null,
      `⚠️ PurpleAir API points are running low: ${remaining.toLocaleString("en-US")} left` +
        (runwayLeft !== null ? ` (~${runwayLeft.toFixed(1)} days at the current rate)` : "") +
        `. Add points at develop.purpleair.com before polling stops. (This alert repeats at most once a day.)`,
    );
  } catch (err) {
    // Purely advisory - never let it break the poll.
    console.error("Failed to check PurpleAir points balance:", err);
  }
}

async function alertOutOfPoints(env: Env, err: PurpleAirApiError): Promise<void> {
  console.error("PurpleAir API is out of points - skipping this poll:", err);
  try {
    const last = await getAppState(env.DB, OUT_OF_POINTS_ALERT_KEY);
    if (last && last.ageMinutes < OUT_OF_POINTS_ALERT_COOLDOWN_MIN) return;
    // Record first: if the Telegram send fails we'd rather miss one page than
    // spam every 10 minutes.
    await setAppState(env.DB, OUT_OF_POINTS_ALERT_KEY, new Date().toISOString());
    await notifyAdmin(
      env,
      null,
      `🚨 PurpleAir API is out of points (${err.message}). Polling is paused until you add points at develop.purpleair.com - ` +
        `no AQI updates or alerts will go out until then. (This alert repeats at most once a day.)`,
    );
  } catch (alertErr) {
    console.error("Failed to send out-of-points alert:", alertErr);
  }
}

// Entry point for the 10-minute cron. The cron itself is cheap; PurpleAir
// API points are not, so this decides whether the fleet is due for a poll
// given how volatile conditions currently are (see src/polling.ts).
export async function pollIfDue(env: Env): Promise<void> {
  const signals = await getPollingSignals(env.DB, VOLATILITY_WINDOW_MIN);
  const { poll, intervalMin } = shouldPollNow(signals);
  if (!poll) {
    console.log(
      `Skipping poll: ${signals.minutesSincePoll?.toFixed(1)} min since last poll, interval is ${intervalMin} min ` +
        `(max AQI range ${signals.maxAqiRange}, elevated=${signals.anyElevated}, levelChange=${signals.anyLevelChange})`,
    );
    return;
  }
  await pollLocations(env);
}

export async function pollLocations(env: Env): Promise<void> {
  const { results: locations } = await listLocations(env.DB);

  // One batched PurpleAir call for every location's sensor. If the account
  // is out of points there's no point trying anything else this run.
  let prefetched = new Map<number, PrefetchedReading>();
  try {
    prefetched = await fetchSensorReadingsBatch(
      locations.map((l) => l.sensor_index),
      env.PURPLEAIR_API_KEY,
    );
  } catch (err) {
    if (err instanceof PurpleAirApiError && err.status === PURPLEAIR_OUT_OF_POINTS_STATUS) {
      await alertOutOfPoints(env, err);
      return;
    }
    // Anything else (5xx, network): fall back to per-location fetches below.
    console.error("Batched PurpleAir fetch failed, falling back to per-location fetches:", err);
  }

  await checkPointsBalance(env);

  for (const location of locations) {
    try {
      const previousLevelIdx = location.last_level;
      const {
        reading,
        levelIdx: newLevelIdx,
        past,
        swappedTo,
      } = await refreshLocationReading(env.DB, location, env.PURPLEAIR_API_KEY, prefetched.get(location.sensor_index));

      if (previousLevelIdx !== null && previousLevelIdx !== newLevelIdx) {
        const { results: subs } = await listSubscriptionsForLocation(env.DB, location.id);
        const text = formatAlert(location, reading.aqi, previousLevelIdx, newLevelIdx, past);
        // Per-subscriber threshold: skip people who only want bigger changes.
        const wanted = subs.filter((sub) => alertWanted(sub.min_aqi, previousLevelIdx, newLevelIdx));
        await Promise.all(wanted.map((sub) => sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, sub.chat_id, text)));
      }

      // Skip in any cycle where divergence self-heal already swapped this
      // location's sensor - readings_history would mix old/new-sensor rows,
      // making the range check meaningless (and it'd harmlessly read as
      // "not flat"/"not erratic" anyway).
      if (!swappedTo) {
        try {
          // Successful auto-heals are deliberately NOT DM'd - swapping
          // between nearby/co-located sensors (e.g. Leadville's cluster, all
          // a few meters apart at the same site) is routine self-maintenance,
          // not something the operator needs to be paged for. Only genuine
          // "couldn't fix this automatically" failures reach notifyAdmin -
          // see the SensorUnusableError handling below.
          const flatline = await checkAndHealFlatline(env.DB, location, env.PURPLEAIR_API_KEY, reading);
          if (flatline.outcome === "confirmed") {
            console.warn(
              `Location ${location.slug}: sensor ${location.sensor_index} looked flatlined ` +
                `(AQI ~${reading.aqi} essentially unchanged) while ${flatline.peerCount} nearby sensors ` +
                `averaged ${flatline.peerMedianAqi} - auto-switched to sensor ${flatline.swappedTo.sensorIndex} (${flatline.swappedTo.name})`,
            );
          } else if (flatline.outcome === "insufficient_peers") {
            console.warn(
              `Location ${location.slug}: sensor looks flatlined but only ${flatline.peerCount} healthy peer(s) nearby — not enough to confirm.`,
            );
          } else {
            // Range thresholds make flatline/erratic mutually exclusive in
            // one poll (flatline needs a near-zero range, erratic needs a
            // large one), so this only ever runs when flatline found nothing
            // to act on.
            const erratic = await checkAndHealErratic(env.DB, location, env.PURPLEAIR_API_KEY, reading);
            if (erratic.outcome === "confirmed") {
              console.warn(
                `Location ${location.slug}: sensor ${location.sensor_index} looked erratic ` +
                  `(AQI swung by ${erratic.ownRange} recently) while ${erratic.stablePeerCount} nearby sensors ` +
                  `stayed stable - auto-switched to sensor ${erratic.swappedTo.sensorIndex} (${erratic.swappedTo.name})`,
              );
            } else if (erratic.outcome === "insufficient_stable_peers") {
              console.warn(
                `Location ${location.slug}: sensor looks erratic but only ${erratic.stablePeerCount}/${erratic.checkedPeerCount} ` +
                  `nearby peer(s) were confirmed stable — not enough to confirm.`,
              );
            }
          }
        } catch (err) {
          console.error(`Flatline/erratic check failed for ${location.slug}:`, err);
        }
      }
    } catch (err) {
      // A confirmed-bad sensor with no healthy replacement anywhere nearby is
      // the one case worth paging the operator for - everything else here
      // (transient PurpleAir hiccups, a single missing field, self-heals that
      // succeeded) resolves itself or gets retried on the next poll.
      if (err instanceof SensorUnusableError) {
        console.error(`Location ${location.slug}: sensor ${location.sensor_index} is unusable and no healthy replacement was found nearby:`, err);
        // Per-location daily cooldown: this persists poll after poll until a
        // human fixes it, and must not page every 10-30 minutes.
        const key = `sensor_unusable_alert:${location.slug}`;
        const last = await getAppState(env.DB, key);
        if (!last || last.ageMinutes >= OUT_OF_POINTS_ALERT_COOLDOWN_MIN) {
          await setAppState(env.DB, key, location.sensor_index.toString());
          await notifyAdmin(
            env,
            location.added_by_chat_id,
            `🚨 ${location.name} (${location.slug})'s sensor ${location.sensor_index} is unusable (${err.message}) ` +
              `and no healthy sensor was found nearby to switch to automatically. This needs a manual look. (Repeats at most once a day.)`,
          );
        }
      } else if (err instanceof PurpleAirApiError && err.status === PURPLEAIR_OUT_OF_POINTS_STATUS) {
        // Ran out mid-run (e.g. a self-heal search or fallback fetch) - stop
        // rather than burning through the remaining locations.
        await alertOutOfPoints(env, err);
        break;
      } else {
        console.error(`Failed to poll location ${location.slug}:`, err);
      }
    }
  }

  try {
    await purgeOldReadings(env.DB);
    await purgeOldPointsSnapshots(env.DB);
  } catch (err) {
    console.error("Failed to purge old readings:", err);
  }
}

// Lightweight subscriber-count check-in for the operator, since PurpleAir/
// Cloudflare usage barely scales with user count - this is just for
// tracking growth week to week, not a cost/capacity signal. No-ops if
// ADMIN_CHAT_ID isn't configured.
export async function sendWeeklySubscriberDigest(env: Env): Promise<void> {
  if (!env.ADMIN_CHAT_ID) return;

  try {
    const [locations, subscriptions, distinctUsers, slugRows] = await Promise.all([
      countLocations(env.DB),
      countAllSubscriptions(env.DB),
      countDistinctSubscribers(env.DB),
      listLocationSlugs(env.DB),
    ]);
    const countries = new Set(slugRows.results.map((row) => countryForSlug(row.slug))).size;

    // Auto-swaps are silent when they happen; this is where they surface.
    const swaps = await getRecentSensorSwaps(env.DB, 7);
    const swapLines = swaps.slice(0, 10).map((w) => `• ${w.slug}: ${w.from_sensor} → ${w.to_sensor} (${w.reason.split(" (")[0]})`);
    if (swaps.length > swapLines.length) swapLines.push(`• …and ${swaps.length - swapLines.length} more`);

    // PurpleAir API budget: balance, weekly-average burn, and what that
    // means in time rather than a raw number. Never blocks the digest.
    let pointsLines = "";
    try {
      const { remaining, burn, runway } = await pointsStatus(env, 0);
      pointsLines =
        `\n\npurpleair points: ${remaining.toLocaleString("en-US")}\n` +
        (burn !== null && runway !== null
          ? `burn: ~${Math.round(burn).toLocaleString("en-US")}/day (${BURN_WINDOW_DAYS}d avg)\nestimated runway: ${formatRunway(runway)}`
          : "burn: not enough history yet");
    } catch (err) {
      console.error("Failed to read PurpleAir points for digest:", err);
      pointsLines = "\n\npurpleair points: unavailable";
    }

    const text =
      "📊 Weekly update\n\n" +
      `users: ${distinctUsers}\n` +
      `subscriptions: ${subscriptions}\n` +
      `locations: ${locations}\n` +
      `countries: ${countries}\n` +
      `sensor swaps (7d): ${swaps.length}` +
      (swapLines.length ? `\n${swapLines.join("\n")}` : "") +
      pointsLines;
    await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, Number(env.ADMIN_CHAT_ID), text);
  } catch (err) {
    console.error("Failed to send weekly subscriber digest:", err);
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/health") {
      return new Response("ok");
    }
    if (request.method === "POST" && url.pathname === "/webhook/telegram") {
      return handleWebhook(request, env);
    }
    if (request.method === "POST" && url.pathname === "/admin/locations") {
      return handleAddLocation(request, env);
    }
    return new Response("Not found", { status: 404 });
  },

  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    if (controller.cron === WEEKLY_DIGEST_CRON) {
      ctx.waitUntil(sendWeeklySubscriberDigest(env));
    } else {
      ctx.waitUntil(pollIfDue(env));
    }
  },
};
