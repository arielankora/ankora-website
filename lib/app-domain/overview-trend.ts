import "server-only";
import { prisma } from "@/lib/prisma";
import { localDateKey, localDateTimeToUtc, TIMEZONE } from "@/lib/timezone";
import { OTHER_KEY } from "@/lib/overview-trend-key";

// Overview home-page chart (Ariel's request, redesign direction A
// follow-up): "כמות השעות המדווחות לפי עובד/לקוח ל-7 ימים/שבועות
// האחרונים". Deliberately its own file rather than another report type in
// reports.ts - the nine ReportType rows in reports.ts are spec 14.2's
// fixed table-shaped exports (CSV/XLSX/PDF); this is a small always-on
// home-page widget with a fundamentally different shape (a short,
// fixed-length time series, both units precomputed together so the client
// toggle never needs a network round trip) and no export/filter surface.

/// "month" (6.11.2026, Ariel): the six complete calendar months before
/// this one and this month so far, for the longer view that 7 weeks
/// cannot give.
export type TrendUnit = "day" | "week" | "month";
// App redesign (design_handoff_ankora_app_redesign/README.md, screen 1
// "בית"): "מתג פילוח: לפי עובד / לפי לקוח / לפי קטגוריה... זו יכולת
// מחייבת - לא להחליף בגרף חד־צבעי." Added "category" alongside the
// existing employee/client dimensions from the direction-A follow-up this
// chart first shipped with.
export type TrendDimension = "employee" | "client" | "category";
/// The views the chart offers. "category" left the chart on 28.12.2026
/// (Ariel: not useful today); in its place a bar colored by one of these
/// can be narrowed to one item of the other, via `cells`.
export type ChartDimension = Exclude<TrendDimension, "category">;

/// Which seconds a bar counts. "actual" is the time that was worked;
/// "billable" is what the client is charged for, after the billing
/// policy's minimum per entry (a 3-minute call bills as 15). The two
/// answer different questions, "how busy were we" and "how much did we
/// sell", and the chart used to show only the first without saying so.
export type TrendBasis = "actual" | "billable";

// Was 5 until 7.12.2026: with six or more active employees the sixth one
// disappeared into "אחר" (Ariel asked to widen it). Must not exceed the
// number of SERIES_COLORS in HoursTrendChart.tsx, or colors repeat.
const TOP_N = 8;
/// The folded "everyone else" slot. Its name is left empty here: the
/// chart names it in the reader's language (ADR 0006).
export { OTHER_KEY };
const OTHER_LABEL = "";

/// What a bar is called, as data rather than words, so the chart can say
/// it in the reader's language (ADR 0006). `weekday` is 0 for Sunday,
/// `month` is 0 for January.
export type TrendLabel =
  | { kind: "day"; weekday: number; current: boolean }
  | { kind: "week"; weeksAgo: number }
  | { kind: "month"; month: number; current: boolean };

export interface TrendSegment {
  /// Stable key so the client can assign the same color/legend slot to the
  /// same person across every bucket and across both units - lets someone
  /// toggle "ימים"/"שבועות" without the bars visually reshuffling colors.
  key: string;
  name: string;
  hours: number;
}

export interface TrendBucket {
  label: TrendLabel;
  /// Calendar dates the bucket covers, "27.9 - 3.10" for a week and
  /// "9.10" for a day. A relative label alone ("לפני 4 שבועות") made
  /// people stop and count backwards to know which week they were
  /// looking at.
  range: string;
  /// The bucket is still running (today, or this week so far). Drawn
  /// lighter so a half-finished week does not read as a slow one.
  partial: boolean;
  /// First and last calendar day of the bucket as date keys, so the chart
  /// can write `range` in the reader's date format.
  firstDay: string;
  lastDay: string;
  segments: TrendSegment[];
}

export interface TrendSeries {
  /// Legend order (also the stacking order), computed once from the
  /// widest window (7 weeks) so it's identical across day/week toggles.
  legend: { key: string; name: string }[];
  buckets: TrendBucket[];
}

/// Hours of one employee for one client in one bucket, as
/// [index in `people`, index in `clients`, hours]. Indexes rather than ids
/// keep the payload small: there is one list per bucket for every basis
/// and unit.
export type TrendCell = [number, number, number];

export interface HoursTrendData {
  series: Record<TrendBasis, Record<TrendUnit, Record<ChartDimension, TrendSeries>>>;
  /// Every employee and every client with hours in the fetched window, by
  /// name, for the chart's filter: "only this client" or "only this person".
  people: { key: string; name: string }[];
  clients: { key: string; name: string }[];
  cells: Record<TrendBasis, Record<TrendUnit, TrendCell[][]>>;
}

export type EntryRow = {
  startAt: Date;
  actualSeconds: number | null;
  /// Null on entries written before the billing policy existed; those
  /// bill as their actual time, the same fallback the reports use.
  billableSeconds?: number | null;
  userId: string;
  clientId: string;
  categoryId: string;
  userName: string;
  clientName: string;
  categoryName: string;
};

function keyAndName(dimension: TrendDimension, e: EntryRow): { key: string; name: string } {
  if (dimension === "employee") return { key: e.userId, name: e.userName };
  if (dimension === "category") return { key: e.categoryId, name: e.categoryName };
  return { key: e.clientId, name: e.clientName };
}

/// UTC-calendar weekday of a `YYYY-MM-DD` key is timezone-free once you
/// already have the local calendar date (same trick as
/// report-schedules.ts's computeReportingPeriod) - no need to re-resolve
/// through `TIMEZONE` a second time.
function weekdayOf(dateKey: string): number {
  const [y, m, d] = dateKey.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

function secondsFor(e: EntryRow, basis: TrendBasis): number {
  if (basis === "billable") return e.billableSeconds ?? e.actualSeconds ?? 0;
  return e.actualSeconds ?? 0;
}

function addDaysToDateKey(dateKey: string, days: number): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

export function buildSeries(
  entries: EntryRow[],
  dimension: TrendDimension,
  windows: TrendWindow[],
  legendKeys: { key: string; name: string }[],
  basis: TrendBasis = "actual"
): TrendSeries {
  const legendKeySet = new Set(legendKeys.map((l) => l.key));

  const buckets = windows.map(({ from, to, label, range, partial, firstDay, lastDay }) => {
    const totals = new Map<string, { name: string; seconds: number }>();
    for (const e of entries) {
      if (e.startAt < from || e.startAt >= to) continue;
      const { key: rawKey, name } = keyAndName(dimension, e);
      const key = legendKeySet.has(rawKey) ? rawKey : OTHER_KEY;
      const row = totals.get(key) ?? { name: key === OTHER_KEY ? OTHER_LABEL : name, seconds: 0 };
      row.seconds += secondsFor(e, basis);
      totals.set(key, row);
    }
    const segments = legendKeys.map(({ key, name }) => ({
      key,
      name,
      // Unrounded on purpose. Rounding each segment to 0.1 here and then
      // summing the rounded segments made the total depend on how many
      // segments a bar was split into: 130.1 hours "by employee" (three
      // segments) but 130.3 "by client" (five) for the same entries
      // (9.10.2026). The chart rounds once, at display time.
      hours: (totals.get(key)?.seconds ?? 0) / 3600,
    }));
    return { label, range, partial, firstDay, lastDay, segments };
  });

  return { legend: legendKeys, buckets };
}

/// Ranks every distinct employee/client by total actual hours across the
/// full fetched window, keeps the top TOP_N, and folds the rest into a single
/// "אחר" bucket - an unbounded per-person legend would both overflow a
/// compact home-page card and defeat the "readable at a glance" point of
/// putting this on the Overview screen at all.
///
/// The "אחר" slot is part of the legend itself. Until 9.10.2026 it was
/// not: buildSeries summed the remainder under OTHER_KEY but only emitted
/// segments for legend keys, so everything outside the top 5 silently
/// vanished. On the category view that was 53 of 130 hours, and in one
/// week the largest category of all was not on the chart. The three
/// views must always add up to the same total.
export function topLegend(entries: EntryRow[], dimension: TrendDimension): { key: string; name: string }[] {
  const totals = new Map<string, { name: string; seconds: number }>();
  for (const e of entries) {
    const { key, name } = keyAndName(dimension, e);
    const row = totals.get(key) ?? { name, seconds: 0 };
    row.seconds += e.actualSeconds ?? 0;
    totals.set(key, row);
  }
  const ranked = [...totals.entries()].sort((a, b) => b[1].seconds - a[1].seconds);
  const legend = ranked.slice(0, TOP_N).map(([key, v]) => ({ key, name: v.name }));
  if (ranked.length > TOP_N) legend.push({ key: OTHER_KEY, name: OTHER_LABEL });
  return legend;
}

/// Every distinct employee or client in `entries`, sorted by name, so the
/// filter lists them the way people look for them.
export function allNames(entries: EntryRow[], dimension: ChartDimension): { key: string; name: string }[] {
  const names = new Map<string, string>();
  for (const e of entries) {
    const { key, name } = keyAndName(dimension, e);
    names.set(key, name);
  }
  return [...names.entries()].map(([key, name]) => ({ key, name })).sort((a, b) => a.name.localeCompare(b.name, "he"));
}

/// Hours per employee x client in each window, the data the chart filters
/// on. Rounded to 1/10000 of an hour only to keep the payload short; the
/// chart rounds to one decimal when it shows a number.
export function buildCells(
  entries: EntryRow[],
  windows: TrendWindow[],
  people: { key: string }[],
  clients: { key: string }[],
  basis: TrendBasis = "actual"
): TrendCell[][] {
  const personIndex = new Map(people.map((p, i) => [p.key, i]));
  const clientIndex = new Map(clients.map((c, i) => [c.key, i]));
  return windows.map(({ from, to }) => {
    const seconds = new Map<string, number>();
    for (const e of entries) {
      if (e.startAt < from || e.startAt >= to) continue;
      const pair = `${personIndex.get(e.userId)}:${clientIndex.get(e.clientId)}`;
      seconds.set(pair, (seconds.get(pair) ?? 0) + secondsFor(e, basis));
    }
    return [...seconds.entries()].map(([pair, s]) => {
      const [p, c] = pair.split(":").map(Number);
      return [p, c, Math.round((s / 3600) * 10000) / 10000] as TrendCell;
    });
  });
}

export interface TrendWindow {
  from: Date;
  to: Date;
  label: TrendLabel;
  range: string;
  partial: boolean;
  firstDay: string;
  lastDay: string;
}

/// "2026-10-03" -> "3.10". Day and month only, the Israeli way, with no
/// leading zeros: the year is never in doubt on a 7-week chart.
function shortDate(dateKey: string): string {
  const [, m, d] = dateKey.split("-").map(Number);
  return `${d}.${m}`;
}

/// Pure date-math core of this module, split out from `getHoursTrend` so
/// it's directly unit-testable without touching Prisma (same rationale,
/// and same "will not run in this sandbox but runs for real in CI/Vercel"
/// caveat, as report-schedules.ts's `computeReportingPeriod` - see
/// tests/unit/overview-trend.test.ts). Takes `now` as a parameter (instead
/// of reading `new Date()` internally) specifically so tests can pin it.
export function computeTrendWindows(now: Date): {
  dayWindows: TrendWindow[];
  weekWindows: TrendWindow[];
  monthWindows: TrendWindow[];
} {
  const todayKey = localDateKey(now);

  // --- Day windows: last 14 calendar days, including today-so-far. ---
  // App redesign (handoff README, screen 1): "גרף מגמה 14 ימים" - widened
  // from the direction-A follow-up's original 7 days. Week windows below
  // are unrelated to this spec (not mentioned there) and are left as-is.
  const DAY_WINDOW_LENGTH = 14;
  const dayKeys = Array.from({ length: DAY_WINDOW_LENGTH }, (_, i) => addDaysToDateKey(todayKey, i - (DAY_WINDOW_LENGTH - 1)));
  const dayWindows = dayKeys.map((dateKey, i) => ({
    from: localDateTimeToUtc(dateKey, "00:00", TIMEZONE),
    to: localDateTimeToUtc(addDaysToDateKey(dateKey, 1), "00:00", TIMEZONE),
    label: { kind: "day" as const, weekday: weekdayOf(dateKey), current: i === DAY_WINDOW_LENGTH - 1 },
    range: shortDate(dateKey),
    partial: i === DAY_WINDOW_LENGTH - 1,
    firstDay: dateKey,
    lastDay: dateKey,
  }));

  // --- Week windows: the 6 complete Sun-Sat weeks before this one, and
  // this week so far. Until 9.10.2026 the current week was left out so a
  // partial total would not look like a slow week. The cost was worse: on
  // a Friday the chart hid five days of work (36 hours, most of a new
  // employee's first week), and "שבוע שעבר" read as the latest number.
  // The running week is now shown, marked `partial` and drawn lighter. ---
  const todayWeekday = weekdayOf(todayKey);
  const startOfThisWeekKey = addDaysToDateKey(todayKey, -todayWeekday);
  const weekWindows = Array.from({ length: 7 }, (_, i) => {
    const weeksAgo = 6 - i; // 6,5,4,3,2,1,0
    const startKey = addDaysToDateKey(startOfThisWeekKey, -7 * weeksAgo);
    const endKey = addDaysToDateKey(startKey, 7);
    const isCurrent = weeksAgo === 0;
    // This week's range ends today, not on Saturday: it says what the
    // bar actually contains.
    const lastDayKey = isCurrent ? todayKey : addDaysToDateKey(endKey, -1);
    return {
      from: localDateTimeToUtc(startKey, "00:00", TIMEZONE),
      to: localDateTimeToUtc(endKey, "00:00", TIMEZONE),
      label: { kind: "week" as const, weeksAgo },
      // Sunday to Saturday (or to today), both inclusive, as people read it.
      range: startKey === lastDayKey ? shortDate(startKey) : `${shortDate(startKey)} - ${shortDate(lastDayKey)}`,
      partial: isCurrent,
      firstDay: startKey,
      lastDay: lastDayKey,
    };
  });

  // --- Month windows: the 6 complete calendar months before this one,
  // and this month so far (marked partial, like this week). Each bar is
  // labeled with the month's name and its dates underneath. ---
  const [thisYear, thisMonth] = todayKey.split("-").map(Number);
  const monthStartKey = (monthsAgo: number) =>
    new Date(Date.UTC(thisYear, thisMonth - 1 - monthsAgo, 1)).toISOString().slice(0, 10);
  const monthWindows = Array.from({ length: 7 }, (_, i) => {
    const monthsAgo = 6 - i; // 6,5,4,3,2,1,0
    const startKey = monthStartKey(monthsAgo);
    const endKey = monthStartKey(monthsAgo - 1);
    const isCurrent = monthsAgo === 0;
    const lastDayKey = isCurrent ? todayKey : addDaysToDateKey(endKey, -1);
    const monthIndex = Number(startKey.slice(5, 7)) - 1;
    return {
      from: localDateTimeToUtc(startKey, "00:00", TIMEZONE),
      to: localDateTimeToUtc(endKey, "00:00", TIMEZONE),
      label: { kind: "month" as const, month: monthIndex, current: isCurrent },
      range: startKey === lastDayKey ? shortDate(startKey) : `${shortDate(startKey)} - ${shortDate(lastDayKey)}`,
      partial: isCurrent,
      firstDay: startKey,
      lastDay: lastDayKey,
    };
  });

  return { dayWindows, weekWindows, monthWindows };
}

export async function getHoursTrend(): Promise<HoursTrendData> {
  const { dayWindows, weekWindows, monthWindows } = computeTrendWindows(new Date());
  // Six months back reaches further than seven weeks back, always.
  const overallFrom = monthWindows[0].from;
  const overallTo = dayWindows[dayWindows.length - 1].to;

  type RawRow = {
    startAt: Date;
    actualSeconds: number | null;
    billableSeconds: number | null;
    userId: string;
    clientId: string;
    categoryId: string;
    user: { name: string };
    client: { name: string };
    category: { name: string };
  };

  const rawEntries: RawRow[] = await prisma.timeEntry.findMany({
    where: {
      deletedAt: null,
      endAt: { not: null },
      startAt: { gte: overallFrom, lt: overallTo },
      // Internal Ankora work is not client work. See Client.isInternal.
      client: { isInternal: false },
    },
    select: {
      startAt: true,
      actualSeconds: true,
      billableSeconds: true,
      userId: true,
      clientId: true,
      categoryId: true,
      user: { select: { name: true } },
      client: { select: { name: true } },
      category: { select: { name: true } },
    },
  });
  const entries: EntryRow[] = rawEntries.map((e: RawRow) => ({
    startAt: e.startAt,
    actualSeconds: e.actualSeconds,
    billableSeconds: e.billableSeconds,
    userId: e.userId,
    clientId: e.clientId,
    categoryId: e.categoryId,
    userName: e.user.name,
    clientName: e.client.name,
    categoryName: e.category.name,
  }));

  // Legend/ranking uses the 7-week window (superset of the day range) so
  // "who's in the top 5" reflects recent activity, not whichever toggle
  // happens to be selected. The month view shares the same legend so a
  // person keeps their color across all three units; anyone outside it
  // in an older month is counted under "אחר". Ranking on all 7 months
  // instead would let someone who stopped working in May push a current
  // person out of the day and week views.
  const recentEntries = entries.filter((e) => e.startAt >= weekWindows[0].from);
  const employeeLegend = topLegend(recentEntries, "employee");
  const clientLegend = topLegend(recentEntries, "client");

  // Legend order comes from actual hours for both bases, so switching
  // between "בפועל" and "לחיוב" never reshuffles colors.
  const forUnit = (windows: TrendWindow[], basis: TrendBasis): Record<ChartDimension, TrendSeries> => ({
    employee: buildSeries(entries, "employee", windows, employeeLegend, basis),
    client: buildSeries(entries, "client", windows, clientLegend, basis),
  });
  const people = allNames(entries, "employee");
  const clients = allNames(entries, "client");
  const units: Record<TrendUnit, TrendWindow[]> = { day: dayWindows, week: weekWindows, month: monthWindows };
  const perBasis = <T,>(build: (windows: TrendWindow[], basis: TrendBasis) => T) =>
    Object.fromEntries(
      (["actual", "billable"] as const).map((basis) => [
        basis,
        Object.fromEntries(Object.entries(units).map(([unit, windows]) => [unit, build(windows, basis)])),
      ])
    ) as Record<TrendBasis, Record<TrendUnit, T>>;

  return {
    series: perBasis(forUnit),
    people,
    clients,
    cells: perBasis((windows, basis) => buildCells(entries, windows, people, clients, basis)),
  };
}
