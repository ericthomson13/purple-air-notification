import { AQI_LEVELS } from "./aqi";

// The AQI boundaries alerts are about, matching the numbers in alert text.
export const ALERT_THRESHOLDS = [50, 100, 150, 200, 300];

// The highest boundary crossed when moving between two levels (a jump can
// cross several, e.g. Good -> Unhealthy crosses 50, 100 and 150). Level k is
// bounded above by AQI_LEVELS[k].threshold, so the boundary between level k-1
// and k is AQI_LEVELS[k-1].threshold.
export function highestCrossedThreshold(previousLevelIdx: number, newLevelIdx: number): number {
  return AQI_LEVELS[Math.max(previousLevelIdx, newLevelIdx) - 1].threshold;
}

// Should this subscriber hear about a move from previousLevelIdx to
// newLevelIdx? Yes if it crossed a boundary at or above their minimum - in
// either direction, so someone who asked for "100 and up" is also told when
// the air drops back below 100.
export function alertWanted(minAqi: number, previousLevelIdx: number, newLevelIdx: number): boolean {
  if (previousLevelIdx === newLevelIdx) return false;
  return highestCrossedThreshold(previousLevelIdx, newLevelIdx) >= minAqi;
}

// "100/150/200/300"
export function thresholdSummary(minAqi: number): string {
  return ALERT_THRESHOLDS.filter((t) => t >= minAqi).join("/");
}

// Parses /threshold's argument: one of the boundary numbers, or "all".
export function parseThreshold(arg: string | undefined): number | null {
  if (!arg) return null;
  const a = arg.trim().toLowerCase();
  if (a === "all") return ALERT_THRESHOLDS[0];
  const n = Number(a);
  return ALERT_THRESHOLDS.includes(n) ? n : null;
}
