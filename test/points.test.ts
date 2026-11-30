import { describe, expect, it } from "vitest";
import { burnPerDay, formatRunway, runwayDays } from "../src/points";

const snap = (remaining: number, day: number) => ({ remaining, day });

describe("burnPerDay", () => {
  it("averages usage over the span", () => {
    expect(burnPerDay([snap(1000, 0), snap(700, 1), snap(400, 2)])).toBe(300);
  });
  it("returns null without enough history", () => {
    expect(burnPerDay([])).toBeNull();
    expect(burnPerDay([snap(1000, 0)])).toBeNull();
    expect(burnPerDay([snap(1000, 0), snap(990, 0.1)])).toBeNull(); // under 6h
  });
  it("ignores a top-up instead of netting it against usage", () => {
    // spends 200, tops up +1000, spends 100 over 2 days -> 300 used / 2d = 150/day
    expect(burnPerDay([snap(1000, 0), snap(800, 1), snap(1800, 1.5), snap(1700, 2)])).toBe(150);
  });
  it("returns null when nothing was spent", () => {
    expect(burnPerDay([snap(1000, 0), snap(1000, 2)])).toBeNull();
  });
});

describe("runwayDays / formatRunway", () => {
  it("divides balance by burn, null when burn unknown", () => {
    expect(runwayDays(1000, 100)).toBe(10);
    expect(runwayDays(1000, null)).toBeNull();
    expect(runwayDays(-5, 100)).toBe(0);
  });
  const now = new Date("2026-12-01T00:00:00Z");
  it("uses days and a date when it's close", () => {
    expect(formatRunway(12, now)).toBe("~12 days (about Dec 13)");
  });
  it("uses months and month/year when it's far off", () => {
    expect(formatRunway(365, now)).toBe("~12 months (about Dec 2027)");
  });
});
