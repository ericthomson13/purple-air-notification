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

// Category names (and common shorthands) -> the boundary where that category
// begins, i.e. "tell me when air quality reaches X or worse". Level k begins
// at the boundary AQI_LEVELS[k-1].threshold: Moderate 50, USG 100, Unhealthy
// 150, Very Unhealthy 200, Hazardous 300.
const NAMED_THRESHOLDS: Record<string, number> = {
  all: 50,
  everything: 50,
  moderate: 50,
  "unhealthy for sensitive groups": 100,
  "unhealthy for sensitive": 100,
  "sensitive groups": 100,
  sensitive: 100,
  usg: 100,
  unhealthy: 150,
  "very unhealthy": 200,
  hazardous: 300,
};

// Parses /threshold's argument: a category name ("unhealthy", "very
// unhealthy", "sensitive", "all", ...) or one of the boundary numbers.
// Tolerates case, extra spaces, punctuation and "or worse"/"and above"/"+".
export function parseThreshold(input: string | undefined): number | null {
  if (!input) return null;
  const a = input
    .toLowerCase()
    .replace(/\+/g, " ")
    .replace(/\b(and|or)\s+(worse|above|higher|up)\b/g, " ")
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (a in NAMED_THRESHOLDS) return NAMED_THRESHOLDS[a];
  const n = Number(a);
  return a !== "" && ALERT_THRESHOLDS.includes(n) ? n : null;
}

// "Unhealthy or worse (AQI 150+)" / "every level change (50/100/150/200/300)"
export function describeThreshold(minAqi: number): string {
  if (minAqi <= ALERT_THRESHOLDS[0]) return `every level change (${thresholdSummary(ALERT_THRESHOLDS[0])})`;
  const idx = AQI_LEVELS.findIndex((l) => l.threshold === minAqi);
  return `${AQI_LEVELS[idx + 1].name} or worse (AQI ${minAqi}+)`;
}
