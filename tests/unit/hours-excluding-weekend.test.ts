import { describe, expect, it } from "vitest";
import { hoursExcludingWeekend } from "@/lib/timezone";

// "48 שעות בלי הודעות" counts working hours only (29.11.2026, Ariel): Friday
// and Saturday in Israel are left out. Times below are UTC; Israel is UTC+2
// in November.

describe("hoursExcludingWeekend", () => {
  it("counts every hour from Sunday to Thursday", () => {
    // Sun 22.11 08:00 to Tue 24.11 08:00, Israel time.
    expect(hoursExcludingWeekend(new Date("2026-11-22T06:00:00Z"), new Date("2026-11-24T06:00:00Z"))).toBe(48);
  });

  it("leaves out Friday and Saturday: Thursday afternoon to Sunday morning is 16 hours", () => {
    // The case of 29.11.2026: last message Thu 26.11 14:33, checked Sun 29.11 06:30 (Israel).
    const hours = hoursExcludingWeekend(new Date("2026-11-26T12:33:00Z"), new Date("2026-11-29T04:30:00Z"));
    expect(hours).toBeGreaterThan(15.5);
    expect(hours).toBeLessThan(16.5);
  });

  it("follows Israel's midnight, not UTC's", () => {
    // Thu 23:00 to Fri 01:00 Israel time is Thu 21:00 to Thu 23:00 UTC: only Thursday's hour counts.
    expect(hoursExcludingWeekend(new Date("2026-11-26T21:00:00Z"), new Date("2026-11-26T23:00:00Z"))).toBe(1);
  });

  it("is zero for an empty or backwards span, and whole for a very long one", () => {
    const t = new Date("2026-11-26T12:00:00Z");
    expect(hoursExcludingWeekend(t, t)).toBe(0);
    expect(hoursExcludingWeekend(t, new Date("2026-11-25T12:00:00Z"))).toBe(0);
    expect(hoursExcludingWeekend(new Date("2026-09-01T00:00:00Z"), new Date("2026-11-01T00:00:00Z"))).toBeGreaterThan(48);
  });
});
