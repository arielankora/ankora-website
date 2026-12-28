import { describe, expect, it } from "vitest";
import { localDateKey } from "@/lib/timezone";
// Needs overview-trend.ts, which transitively imports lib/prisma.ts - this
// sandbox has no network route to Prisma's engine CDN, so this file (like
// every other test that touches a Prisma-importing domain module -
// billing.test.ts, hour-banks.test.ts, reports.test.ts, etc.) fails at
// import time here with "@prisma/client did not initialize yet." Verified
// by direct calculation instead and will run for real in any environment
// with network access to generate the Prisma client.
import { allNames, buildCells, buildSeries, computeTrendWindows, OTHER_KEY, topLegend, type EntryRow } from "@/lib/app-domain/overview-trend";

describe("computeTrendWindows() - Overview hours-trend chart date math", () => {
  it("builds 14 day windows ending today, chronologically ordered, with today labeled", () => {
    // App redesign (design_handoff_ankora_app_redesign/README.md, screen 1):
    // widened from 7 to 14 days. 2026-03-04T10:00:00Z is 2026-03-04,
    // Wednesday, Israel local (winter+DST n/a in March, +2).
    const now = new Date("2026-03-04T10:00:00Z");
    const { dayWindows } = computeTrendWindows(now);

    expect(dayWindows).toHaveLength(14);
    expect(localDateKey(dayWindows[0].from)).toBe("2026-02-19");
    expect(localDateKey(dayWindows[13].from)).toBe("2026-03-04");
    // Each window is exactly one calendar day, contiguous with the next.
    for (let i = 0; i < 14; i++) {
      expect(localDateKey(dayWindows[i].to)).toBe(localDateKey(new Date(dayWindows[i].from.getTime() + 24 * 3600_000)));
      if (i > 0) expect(dayWindows[i].from.getTime()).toBe(dayWindows[i - 1].to.getTime());
    }
    // The label is data, said in the reader's language by the chart.
    expect(dayWindows[13].label).toEqual({ kind: "day", weekday: 3, current: true }); // Wednesday, today
    expect(dayWindows[0].label).toMatchObject({ kind: "day", current: false });
    expect(dayWindows[13].firstDay).toBe("2026-03-04");
    expect(dayWindows[13].lastDay).toBe("2026-03-04");
  });

  it("builds 6 complete Sun-Sat weeks and the current week, marked partial", () => {
    // 2026-03-04 is a Wednesday: "this week" (Sun 2026-03-01 to Sat
    // 2026-03-07) is in progress and is the last bucket.
    const now = new Date("2026-03-04T10:00:00Z");
    const { weekWindows } = computeTrendWindows(now);

    expect(weekWindows).toHaveLength(7);
    expect(localDateKey(weekWindows[6].from)).toBe("2026-03-01");
    expect(weekWindows[6].label).toEqual({ kind: "week", weeksAgo: 0 });
    expect(weekWindows[6].partial).toBe(true);
    expect(weekWindows[6].firstDay).toBe("2026-03-01");
    expect(weekWindows[6].lastDay).toBe("2026-03-04");
    expect(weekWindows[6].range).toBe("1.3 - 4.3");
    // Last complete week = Sun 2026-02-22 to Sun 2026-03-01 (exclusive end).
    expect(localDateKey(weekWindows[5].from)).toBe("2026-02-22");
    expect(localDateKey(weekWindows[5].to)).toBe("2026-03-01");
    expect(weekWindows[5].label).toEqual({ kind: "week", weeksAgo: 1 });
    expect(weekWindows[5].partial).toBe(false);
    // Oldest bucket = 6 weeks back.
    expect(localDateKey(weekWindows[0].from)).toBe("2026-01-18");
    expect(weekWindows[0].label).toEqual({ kind: "week", weeksAgo: 6 });
    // Every window is exactly 7 days and contiguous with the next.
    for (let i = 0; i < 7; i++) {
      expect(weekWindows[i].to.getTime() - weekWindows[i].from.getTime()).toBe(7 * 24 * 3600_000);
      if (i > 0) expect(weekWindows[i].from.getTime()).toBe(weekWindows[i - 1].to.getTime());
    }
    expect(weekWindows.filter((w) => w.partial)).toHaveLength(1);
  });

  it("computes correct week windows when `now` falls exactly on a Sunday (Israel local)", () => {
    // 2026-03-01T05:00:00Z is 2026-03-01 07:00 Israel - a Sunday, so "this
    // week" just started and the most recent complete week is the 7 days
    // immediately before it.
    const now = new Date("2026-03-01T05:00:00Z");
    const { weekWindows } = computeTrendWindows(now);
    expect(localDateKey(weekWindows[5].to)).toBe("2026-03-01");
    expect(localDateKey(weekWindows[5].from)).toBe("2026-02-22");
    // On a Sunday this week is one day long.
    expect(localDateKey(weekWindows[6].from)).toBe("2026-03-01");
    expect(weekWindows[6].range).toBe("1.3");
  });

  it("handles a UTC/local calendar-day disagreement correctly (late-night UTC, next day in Israel)", () => {
    // 2026-03-03T22:30:00Z is 2026-03-04 00:30 in Israel (already Wednesday
    // locally, UTC still Tuesday) - day windows must use the Israel date.
    const now = new Date("2026-03-03T22:30:00Z");
    const { dayWindows } = computeTrendWindows(now);
    expect(localDateKey(dayWindows[13].from)).toBe("2026-03-04");
  });
});

describe("computeTrendWindows() - date ranges under each bar", () => {
  it("gives each week its Sunday-to-Saturday dates", () => {
    // Friday 9.10.2026, Israel. Last week is Sun 27.9 to Sat 3.10.
    const { weekWindows } = computeTrendWindows(new Date("2026-10-09T09:00:00Z"));
    expect(weekWindows[5].label).toEqual({ kind: "week", weeksAgo: 1 });
    expect(weekWindows[5].range).toBe("27.9 - 3.10");
    expect(weekWindows[5].firstDay).toBe("2026-09-27");
    expect(weekWindows[5].lastDay).toBe("2026-10-03");
    expect(weekWindows[6].range).toBe("4.10 - 9.10");
    expect(weekWindows[0].range).toBe("23.8 - 29.8");
  });

  it("gives each day its date", () => {
    const { dayWindows } = computeTrendWindows(new Date("2026-10-09T09:00:00Z"));
    expect(dayWindows[13].range).toBe("9.10");
    expect(dayWindows[0].range).toBe("26.9");
  });
});

describe("computeTrendWindows() - month windows", () => {
  it("builds 6 complete calendar months and this month so far, marked partial", () => {
    // Friday 6.11.2026, Israel.
    const { monthWindows } = computeTrendWindows(new Date("2026-11-06T09:00:00Z"));
    expect(monthWindows).toHaveLength(7);
    // May to November; months are 0-based (January is 0).
    expect(monthWindows.map((w) => w.label)).toEqual([
      { kind: "month", month: 4, current: false },
      { kind: "month", month: 5, current: false },
      { kind: "month", month: 6, current: false },
      { kind: "month", month: 7, current: false },
      { kind: "month", month: 8, current: false },
      { kind: "month", month: 9, current: false },
      { kind: "month", month: 10, current: true },
    ]);
    expect(localDateKey(monthWindows[0].from)).toBe("2026-05-01");
    expect(localDateKey(monthWindows[6].from)).toBe("2026-11-01");
    expect(localDateKey(monthWindows[6].to)).toBe("2026-12-01");
    expect(monthWindows[6].range).toBe("1.11 - 6.11");
    expect(monthWindows[5].range).toBe("1.10 - 31.10");
    expect(monthWindows[1].range).toBe("1.6 - 30.6");
    expect(monthWindows.filter((w) => w.partial)).toHaveLength(1);
    expect(monthWindows[6].partial).toBe(true);
    // Contiguous: each month starts where the one before it ends.
    for (let i = 1; i < 7; i++) expect(monthWindows[i].from.getTime()).toBe(monthWindows[i - 1].to.getTime());
  });

  it("crosses the year boundary", () => {
    // 15.2.2027: the oldest month is August 2026.
    const { monthWindows } = computeTrendWindows(new Date("2027-02-15T09:00:00Z"));
    expect(localDateKey(monthWindows[0].from)).toBe("2026-08-01");
    expect(monthWindows[4].label).toEqual({ kind: "month", month: 11, current: false }); // December
    expect(monthWindows[5].label).toEqual({ kind: "month", month: 0, current: false }); // January
    expect(localDateKey(monthWindows[5].from)).toBe("2027-01-01");
    expect(monthWindows[5].range).toBe("1.1 - 31.1");
    expect(monthWindows[6].range).toBe("1.2 - 15.2");
  });

  it("shows a single date on the first of the month", () => {
    const { monthWindows } = computeTrendWindows(new Date("2026-12-01T08:00:00Z"));
    expect(monthWindows[6].range).toBe("1.12");
    expect(monthWindows[5].range).toBe("1.11 - 30.11");
  });

  it("starts further back than the week windows, so one fetch covers both", () => {
    const { weekWindows, monthWindows } = computeTrendWindows(new Date("2026-11-06T09:00:00Z"));
    expect(monthWindows[0].from.getTime()).toBeLessThan(weekWindows[0].from.getTime());
  });
});

describe("topLegend() / buildSeries() - every hour is on the chart", () => {
  const window = {
    from: new Date("2026-09-27T00:00:00Z"),
    to: new Date("2026-10-04T00:00:00Z"),
    label: { kind: "week" as const, weeksAgo: 1 },
    range: "27.9 - 3.10",
    partial: false,
    firstDay: "2026-09-27",
    lastDay: "2026-10-03",
  };
  // Ten categories, the largest first: 10h, 9h, ... 1h.
  const entries: EntryRow[] = Array.from({ length: 10 }, (_, i) => ({
    startAt: new Date("2026-09-28T08:00:00Z"),
    actualSeconds: (10 - i) * 3600,
    userId: "u1",
    clientId: "c1",
    categoryId: `cat${i}`,
    userName: "Hadas",
    clientName: "Grantor",
    categoryName: `קטגוריה ${i}`,
  }));

  it("keeps the top eight and folds the rest into a ninth 'אחר' slot", () => {
    const legend = topLegend(entries, "category");
    expect(legend).toHaveLength(9);
    // Named by the chart in the reader's language, found here by its key.
    expect(legend[8].key).toBe(OTHER_KEY);
  });

  it("does not add 'אחר' when there are eight or fewer series", () => {
    expect(topLegend(entries.slice(0, 8), "category")).toHaveLength(8);
  });

  it("adds up to the same total as the entries themselves", () => {
    // Regression: the remainder (2h + 1h here) was summed but never
    // emitted, so the category view showed 76.7 of 130.1 hours.
    const series = buildSeries(entries, "category", [window], topLegend(entries, "category"));
    const total = series.buckets[0].segments.reduce((sum, s) => sum + s.hours, 0);
    expect(total).toBe(55);
    expect(series.buckets[0].segments.find((s) => s.key === OTHER_KEY)?.hours).toBe(3);
  });
});

describe("buildSeries() - the total does not depend on how the bar is split", () => {
  it("gives the same total by employee, by client and by category", () => {
    const window = {
      from: new Date("2026-09-27T00:00:00Z"),
      to: new Date("2026-10-04T00:00:00Z"),
      label: { kind: "week" as const, weeksAgo: 1 },
      range: "27.9 - 3.10",
      partial: false,
      firstDay: "2026-09-27",
      lastDay: "2026-10-03",
    };
    // Five entries of 1h 3m each (1.05h). Rounded per segment to 0.1 and
    // then summed: one segment gives 5.3, five segments give 5 x 1.1 = 5.5.
    const entries: EntryRow[] = Array.from({ length: 5 }, (_, i) => ({
      startAt: new Date("2026-09-28T08:00:00Z"),
      actualSeconds: 63 * 60,
      userId: "u1",
      clientId: `c${i}`,
      categoryId: `cat${i}`,
      userName: "Hadas",
      clientName: `לקוח ${i}`,
      categoryName: `קטגוריה ${i}`,
    }));
    const totalFor = (dimension: "employee" | "client" | "category") =>
      buildSeries(entries, dimension, [window], topLegend(entries, dimension))
        .buckets[0].segments.reduce((sum, s) => sum + s.hours, 0);

    expect(totalFor("employee")).toBeCloseTo(5.25, 9);
    expect(totalFor("client")).toBeCloseTo(5.25, 9);
    expect(totalFor("category")).toBeCloseTo(5.25, 9);
  });
});

describe("buildSeries() - actual vs billable", () => {
  const window = {
    from: new Date("2026-09-27T00:00:00Z"),
    to: new Date("2026-10-04T00:00:00Z"),
    label: { kind: "week" as const, weeksAgo: 1 },
    range: "27.9 - 3.10",
    partial: false,
    firstDay: "2026-09-27",
    lastDay: "2026-10-03",
  };
  const base = {
    startAt: new Date("2026-09-28T08:00:00Z"),
    userId: "u1",
    clientId: "c1",
    categoryId: "cat1",
    userName: "Hadas",
    clientName: "Grantor",
    categoryName: "גבייה",
  };
  // A 3-minute call billed as 15, and an older entry with no billable value.
  const entries: EntryRow[] = [
    { ...base, actualSeconds: 3 * 60, billableSeconds: 15 * 60 },
    { ...base, actualSeconds: 45 * 60, billableSeconds: null },
  ];
  const total = (basis: "actual" | "billable") =>
    buildSeries(entries, "employee", [window], topLegend(entries, "employee"), basis)
      .buckets[0].segments.reduce((sum, s) => sum + s.hours, 0);

  it("counts worked time for 'actual'", () => {
    expect(total("actual")).toBeCloseTo(48 / 60, 9);
  });

  it("counts billed time for 'billable', falling back to actual when billable is missing", () => {
    expect(total("billable")).toBeCloseTo(60 / 60, 9);
  });
});

describe("allNames() / buildCells() - the data the chart's filter uses", () => {
  const window = {
    from: new Date("2026-12-20T00:00:00Z"),
    to: new Date("2026-12-27T00:00:00Z"),
    label: { kind: "week" as const, weeksAgo: 1 },
    range: "20.12 - 26.12",
    partial: false,
    firstDay: "2026-12-20",
    lastDay: "2026-12-26",
  };
  const entry = (userId: string, userName: string, clientId: string, clientName: string, hours: number): EntryRow => ({
    startAt: new Date("2026-12-22T08:00:00Z"),
    actualSeconds: hours * 3600,
    billableSeconds: hours * 3600 + 900,
    userId,
    clientId,
    categoryId: "cat",
    userName,
    clientName,
    categoryName: "כללי",
  });
  const entries = [
    entry("u2", "Maor", "c1", "Grantor", 2),
    entry("u1", "Anna", "c1", "Grantor", 1),
    entry("u1", "Anna", "c2", "Aloha", 3),
    entry("u1", "Anna", "c2", "Aloha", 0.5),
  ];

  it("lists every employee and client once, by name", () => {
    expect(allNames(entries, "employee")).toEqual([
      { key: "u1", name: "Anna" },
      { key: "u2", name: "Maor" },
    ]);
    expect(allNames(entries, "client").map((c) => c.name)).toEqual(["Aloha", "Grantor"]);
  });

  it("sums each employee x client pair, and the cells add up to the bar", () => {
    const people = allNames(entries, "employee");
    const clients = allNames(entries, "client");
    const [cells] = buildCells(entries, [window], people, clients);
    // Anna (0) x Aloha (0) is two entries, 3h + 0.5h.
    expect(cells).toContainEqual([0, 0, 3.5]);
    expect(cells).toContainEqual([0, 1, 1]);
    expect(cells).toContainEqual([1, 1, 2]);
    expect(cells.reduce((sum, [, , h]) => sum + h, 0)).toBe(6.5);
    const [billable] = buildCells(entries, [window], people, clients, "billable");
    expect(billable.reduce((sum, [, , h]) => sum + h, 0)).toBe(7.5);
  });
});
