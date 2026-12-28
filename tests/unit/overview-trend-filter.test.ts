import { describe, expect, it } from "vitest";
import { filterSeries } from "@/lib/overview-trend-filter";
import { OTHER_KEY } from "@/lib/overview-trend-key";
import type { TrendCell, TrendSeries } from "@/lib/app-domain/overview-trend";

describe("filterSeries() - one client's bars by employee, or one employee's by client", () => {
  const people = [{ key: "u1" }, { key: "u2" }, { key: "u3" }];
  const clients = [{ key: "c1" }, { key: "c2" }];
  const bucket = {
    label: { kind: "day" as const, weekday: 1, current: false },
    range: "22.12",
    partial: false,
    firstDay: "2026-12-22",
    lastDay: "2026-12-22",
    segments: [],
  };
  // u3 is outside the employee legend, which has an "אחר" slot.
  const byEmployee: TrendSeries = {
    legend: [
      { key: "u1", name: "Anna" },
      { key: "u2", name: "Maor" },
      { key: OTHER_KEY, name: "" },
    ],
    buckets: [bucket, { ...bucket, range: "23.12" }],
  };
  const byClient: TrendSeries = {
    legend: [
      { key: "c1", name: "Grantor" },
      { key: "c2", name: "Aloha" },
    ],
    buckets: [bucket, { ...bucket, range: "23.12" }],
  };
  const cells: TrendCell[][] = [
    [
      [0, 0, 1],
      [1, 0, 2],
      [2, 0, 0.5],
      [0, 1, 4],
    ],
    [],
  ];
  const hoursOf = (s: TrendSeries, i: number) => Object.fromEntries(s.buckets[i].segments.map((x) => [x.key, x.hours]));

  it("colored by employee, keeps only the chosen client and folds others into 'אחר'", () => {
    const s = filterSeries(byEmployee, cells, "employee", 0, people, clients);
    expect(hoursOf(s, 0)).toEqual({ u1: 1, u2: 2, [OTHER_KEY]: 0.5 });
    expect(hoursOf(s, 1)).toEqual({ u1: 0, u2: 0, [OTHER_KEY]: 0 });
    expect(s.legend).toBe(byEmployee.legend);
    expect(s.buckets[0].range).toBe("22.12");
  });

  it("colored by client, keeps only the chosen employee", () => {
    const s = filterSeries(byClient, cells, "client", 0, people, clients);
    expect(hoursOf(s, 0)).toEqual({ c1: 1, c2: 4 });
  });
});
