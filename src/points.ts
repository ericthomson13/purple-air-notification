// Turning raw PurpleAir points snapshots into "how long will this last".

export interface PointsSnapshot {
  remaining: number;
  day: number; // fractional days (julianday)
}

// Need at least this much history before trusting a burn estimate - a couple
// of polls' worth of difference is mostly noise from the balance's lag.
export const MIN_BURN_SPAN_DAYS = 0.25;

// Average points burned per day across the snapshots. Only *drops* between
// consecutive snapshots count, so a mid-window top-up (balance jumping up)
// doesn't cancel out real usage or produce a negative burn. Null when there
// isn't enough history yet or nothing was spent.
export function burnPerDay(snapshots: PointsSnapshot[]): number | null {
  if (snapshots.length < 2) return null;
  const span = snapshots[snapshots.length - 1].day - snapshots[0].day;
  if (span < MIN_BURN_SPAN_DAYS) return null;

  let spent = 0;
  for (let i = 1; i < snapshots.length; i++) {
    const drop = snapshots[i - 1].remaining - snapshots[i].remaining;
    if (drop > 0) spent += drop;
  }
  return spent > 0 ? spent / span : null;
}

export function runwayDays(remaining: number, burn: number | null): number | null {
  if (burn === null || burn <= 0) return null;
  return Math.max(0, remaining / burn);
}

// "~14 months (about Jan 2028)" / "~12 days (about Dec 12)" - months once it's
// a long way off, since "430 days" is hard to feel.
export function formatRunway(days: number, now = new Date()): string {
  const end = new Date(now.getTime() + days * 86_400_000);
  if (days >= 90) {
    const months = Math.round(days / 30.4);
    const when = end.toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
    return `~${months} months (about ${when})`;
  }
  const when = end.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  return `~${Math.round(days)} days (about ${when})`;
}
