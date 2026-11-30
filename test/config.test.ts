import { describe, expect, it } from "vitest";
import { WEEKLY_DIGEST_CRON } from "../src/index";
// @ts-expect-error - raw text import, not a real module
import wranglerConfigRaw from "../wrangler.jsonc?raw";
import schemaRaw from "../schema.sql?raw";

describe("wrangler.jsonc / index.ts cron consistency", () => {
  // Nothing else catches these two silently drifting apart - the
  // scheduled() handler falls back to the AQI poll for any cron string
  // that isn't an exact match, so a typo here would just make the daily
  // digest silently never fire instead of erroring.
  it("wrangler.jsonc's cron list includes the exact string index.ts checks for", () => {
    expect(wranglerConfigRaw).toContain(`"${WEEKLY_DIGEST_CRON}"`);
  });
});

describe("schema.sql", () => {
  // test/apply-schema.ts splits schema.sql on ";" to run it statement by
  // statement, so a semicolon inside a comment silently corrupts the split
  // and breaks every test (and would be a surprise for any other loader).
  it("has no semicolons inside comment lines", () => {
    const offenders = (schemaRaw as string).split("\n").filter((l) => l.trim().startsWith("--") && l.includes(";"));
    expect(offenders).toEqual([]);
  });
});
