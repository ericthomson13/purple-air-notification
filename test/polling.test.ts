import { describe, expect, it } from "vitest";
import { chooseIntervalMinutes, shouldPollNow } from "../src/polling";

const calm = { anyElevated: false, maxAqiRange: 0, anyLevelChange: false };

describe("chooseIntervalMinutes", () => {
  it("is 30 min when everything is calm and Good", () => {
    expect(chooseIntervalMinutes(calm)).toBe(30);
  });
  it("is 20 min when any location is above Good or moderately active", () => {
    expect(chooseIntervalMinutes({ ...calm, anyElevated: true })).toBe(20);
    expect(chooseIntervalMinutes({ ...calm, maxAqiRange: 5 })).toBe(20);
  });
  it("is 10 min on a large swing or a recent level change", () => {
    expect(chooseIntervalMinutes({ ...calm, maxAqiRange: 15 })).toBe(10);
    expect(chooseIntervalMinutes({ ...calm, anyLevelChange: true })).toBe(10);
    expect(chooseIntervalMinutes({ anyElevated: true, maxAqiRange: 40, anyLevelChange: false })).toBe(10);
  });
});

describe("shouldPollNow", () => {
  it("polls when never polled before", () => {
    expect(shouldPollNow({ ...calm, minutesSincePoll: null }).poll).toBe(true);
  });
  it("tolerates cron jitter (9.97 min since last poll counts as 10)", () => {
    expect(shouldPollNow({ ...calm, maxAqiRange: 20, minutesSincePoll: 9.97 }).poll).toBe(true);
  });
  it("skips while inside the interval", () => {
    expect(shouldPollNow({ ...calm, minutesSincePoll: 10 }).poll).toBe(false);
    expect(shouldPollNow({ ...calm, minutesSincePoll: 28.6 }).poll).toBe(true);
  });
});
