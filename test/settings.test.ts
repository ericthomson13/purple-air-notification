import { describe, expect, it } from "vitest";
import { alertWanted, highestCrossedThreshold, parseThreshold, thresholdSummary } from "../src/settings";

// Level indexes: 0 Good, 1 Moderate, 2 USG, 3 Unhealthy, 4 Very Unhealthy, 5 Hazardous
describe("highestCrossedThreshold", () => {
  it("is the boundary between adjacent levels, in either direction", () => {
    expect(highestCrossedThreshold(0, 1)).toBe(50);
    expect(highestCrossedThreshold(1, 0)).toBe(50);
    expect(highestCrossedThreshold(2, 3)).toBe(150);
    expect(highestCrossedThreshold(4, 5)).toBe(300);
  });
  it("is the highest boundary crossed on a multi-level jump", () => {
    expect(highestCrossedThreshold(0, 3)).toBe(150);
    expect(highestCrossedThreshold(5, 1)).toBe(300);
  });
});

describe("alertWanted", () => {
  it("default (50) wants every level change", () => {
    for (const [a, b] of [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [3, 0]]) expect(alertWanted(50, a, b)).toBe(true);
  });
  it("skips changes below the user's minimum boundary", () => {
    expect(alertWanted(150, 0, 1)).toBe(false); // crosses 50
    expect(alertWanted(150, 1, 2)).toBe(false); // crosses 100
    expect(alertWanted(150, 2, 3)).toBe(true); // crosses 150
    expect(alertWanted(150, 3, 2)).toBe(true); // recovery back below 150 is also reported
    expect(alertWanted(150, 3, 4)).toBe(true);
  });
  it("a jump that crosses a wanted boundary alerts even if it also crossed lower ones", () => {
    expect(alertWanted(150, 0, 3)).toBe(true);
    expect(alertWanted(300, 0, 3)).toBe(false);
    expect(alertWanted(300, 0, 5)).toBe(true);
  });
  it("never alerts when the level didn't change", () => {
    expect(alertWanted(50, 2, 2)).toBe(false);
  });
});

describe("parseThreshold / thresholdSummary", () => {
  it("accepts the boundary numbers and 'all'", () => {
    expect(parseThreshold("100")).toBe(100);
    expect(parseThreshold("ALL")).toBe(50);
    expect(parseThreshold("300")).toBe(300);
  });
  it("rejects anything else", () => {
    for (const bad of [undefined, "", "75", "unhealthy", "-1", "500"]) expect(parseThreshold(bad)).toBeNull();
  });
  it("lists the boundaries a threshold covers", () => {
    expect(thresholdSummary(50)).toBe("50/100/150/200/300");
    expect(thresholdSummary(150)).toBe("150/200/300");
    expect(thresholdSummary(300)).toBe("300");
  });
});
