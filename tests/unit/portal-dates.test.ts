import { describe, expect, it } from "vitest";
import { portalDate, dayKeyToDate, type DateFormatter } from "@/lib/portal-dates";

// 3.11.2026 (Hadas's review): one spelling of a date on every portal screen.
// A formatter in the shape of next-intl's, over Intl, in Hebrew.
const format: DateFormatter = { dateTime: (value, options) => new Intl.DateTimeFormat("he-IL", options).format(value) };
const now = new Date("2026-12-12T08:00:00Z");

describe("portalDate", () => {
  it("writes a day key and the instant on that day the same way", () => {
    expect(portalDate(format, new Date("2026-11-01T08:00:00Z"), { now, timeZone: "Asia/Jerusalem" })).toBe(portalDate(format, "2026-11-01", { now }));
  });

  it("never prints the ISO form of a day key", () => {
    expect(portalDate(format, "2026-11-01", { now })).not.toContain("2026-11-01");
    expect(portalDate(format, "2026-11-01", { now })).toContain("1");
  });

  it("leaves the year out in the current year and puts it in otherwise", () => {
    expect(portalDate(format, "2026-11-01", { now })).not.toContain("2026");
    expect(portalDate(format, "2025-12-28", { now })).toContain("2025");
  });

  it("reads an Israeli day in Israel's calendar, whatever the server's zone", () => {
    expect(portalDate(format, new Date("2026-10-31T22:30:00Z"), { now, timeZone: "Asia/Jerusalem" })).toBe(portalDate(format, "2026-11-01", { now }));
  });

  it("decides the year in Israel too, around New Year", () => {
    const lateDecember = new Date("2026-12-31T22:30:00Z");
    expect(portalDate(format, lateDecember, { now: lateDecember, timeZone: "Asia/Jerusalem" })).not.toContain("2026");
  });

  it("turns a day key into noon UTC, a day that cannot drift", () => {
    expect(dayKeyToDate("2026-03-27").toISOString()).toBe("2026-03-27T12:00:00.000Z");
  });
});
