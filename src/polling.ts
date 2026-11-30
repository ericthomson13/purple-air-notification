import type { getPollingSignals } from "./db";

// The cron fires every 10 minutes (cheap - it's just a Worker invocation), but
// every poll spends PurpleAir API points. So the scheduled handler asks
// shouldPollNow() whether enough time has passed for the *current* fleet-wide
// conditions, and skips the run if not.
export const BASE_INTERVAL_MIN = 10; // matches the cron; fastest we ever poll
export const MODERATE_INTERVAL_MIN = 20;
export const CALM_INTERVAL_MIN = 30; // slowest we ever poll - caps alert delay
export const VOLATILITY_WINDOW_MIN = 60;

// AQI swing within the window that counts as "volatile" / "somewhat active".
export const VOLATILE_RANGE = 15;
export const ACTIVE_RANGE = 5;

// Cron timing jitters by seconds; without slack a 10.0-min gap measured as
// 9.97 would wait a whole extra cycle.
const SLACK_MIN = 1.5;

export type PollingSignals = Awaited<ReturnType<typeof getPollingSignals>>;

// Broad, fleet-wide read: the *most* active location sets the pace for all of
// them, since a threshold crossing anywhere is what we can't afford to be slow
// on. Calm everywhere -> 30 min; something moving or above "Good" -> 20 min;
// something swinging hard or just changed level -> 10 min.
export function chooseIntervalMinutes(s: Pick<PollingSignals, "anyElevated" | "maxAqiRange" | "anyLevelChange">): number {
  if (s.anyLevelChange || s.maxAqiRange >= VOLATILE_RANGE) return BASE_INTERVAL_MIN;
  if (s.anyElevated || s.maxAqiRange >= ACTIVE_RANGE) return MODERATE_INTERVAL_MIN;
  return CALM_INTERVAL_MIN;
}

export function shouldPollNow(s: PollingSignals): { poll: boolean; intervalMin: number } {
  const intervalMin = chooseIntervalMinutes(s);
  // Never polled (or no locations yet) -> poll.
  if (s.minutesSincePoll === null) return { poll: true, intervalMin };
  return { poll: s.minutesSincePoll + SLACK_MIN >= intervalMin, intervalMin };
}
