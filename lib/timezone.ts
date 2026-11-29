import "server-only";

// Phase 8 addendum (spec 23: "Integration foundation validation +
// production rollout"; spec section 24 checklist item "Timezone tests
// around midnight/month boundary"). Extracted from a private helper that
// already existed correctly as `localDateKey` inside
// lib/app-domain/time-entries.ts, and was duplicated inline in
// lib/app-domain/billing.ts - this file is now the single shared source
// so every "which calendar day does this UTC instant fall on" decision in
// the app uses the same logic, instead of three slightly different
// implementations drifting apart.
//
// Spec section 0/25: all timestamps are stored in UTC; the default
// display/grouping timezone is Asia/Jerusalem. `Date.toISOString()` is
// UTC by definition, so `.slice(0, 10)` on it is only safe for grouping
// when the value already IS a UTC calendar boundary - it is NOT safe for
// "which day did this happen on, from Ankora's point of view", because
// Israel local time is ahead of UTC (+2 in winter, +3 in summer/DST): any
// entry between UTC midnight and Israel midnight (21:00-00:00 UTC in
// winter, 22:00-00:00 UTC in summer) has a UTC calendar date one day
// EARLIER than its correct Israel calendar date. A `startAt` of
// 2025-12-31T22:30:00Z is 2026-01-01 00:30 in Israel - `toISOString()`
// reports "2025-12-31", `localDateKey()` correctly reports "2026-01-01".
// This was a real bug found during this phase's own audit: reports.ts,
// client-portal.ts and report-schedules.ts all grouped/labeled entries by
// `startAt.toISOString().slice(0, 10)` (UTC date), so any entry logged in
// the ~2-3 hour window after UTC midnight but before Israel midnight would
// display under the wrong (previous) day in internal reports, the client
// portal's weekly activity view, and scheduled report emails. billing.ts's
// PER_DAY billing-policy grouping already used the correct
// Intl.DateTimeFormat approach inline, so billed amounts were never
// affected - only display/report date labels were wrong. See
// docs/adr/0001, Phase 8 addendum, for the full audit note.
export const TIMEZONE = "Asia/Jerusalem";

/// Formats a UTC `Date` as its `YYYY-MM-DD` calendar date in `TIMEZONE`
/// (Asia/Jerusalem), NOT in UTC. Use this instead of
/// `date.toISOString().slice(0, 10)` for anything that groups, labels, or
/// compares time entries "by day" from the user's point of view (reports,
/// exports, portal display, backdate detection) - `toISOString()` is only
/// correct for UTC-native concerns (cache keys, filenames, etc.) that have
/// nothing to do with a human's calendar day.
export function localDateKey(date: Date, timeZone: string = TIMEZONE): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone }).format(date); // YYYY-MM-DD
}

/// Combines a `YYYY-MM-DD` date and `HH:mm` time - both wall-clock values
/// in `timeZone` (defaults to Asia/Jerusalem) - into the correct UTC
/// instant. Constructing `new Date(\`${date}T${time}\`)` directly is wrong:
/// it's parsed in whatever timezone the Node process itself runs in (UTC
/// on Vercel), silently shifting the intended local time by the target
/// zone's UTC offset. This computes that offset at the given instant
/// (correctly following DST, and independent of the server process's own
/// timezone - the process-timezone term cancels out algebraically in the
/// subtraction below) and corrects for it. Generalized in Phase 8 from a
/// Phase 2 helper (`combineWallClockTime` in time-entries.ts, hardcoded to
/// Asia/Jerusalem for manual time-entry input) so `computeReportingPeriod`
/// (report-schedules.ts) can convert a schedule's own LOCAL week/month
/// boundary back into the correct UTC instant for its Prisma query range,
/// instead of computing those boundaries in UTC calendar terms - see the
/// Phase 8 ADR addendum for the bug this fixes.
///
/// **The offset is sampled twice (28.9.2026).** The first version sampled
/// it once, at the naive instant (the wall-clock time read as UTC). That
/// instant can sit on the other side of a DST change from the answer: on
/// 25.10.2026 Israel's midnight is 21:00 UTC (still summer time, +3), but
/// the naive instant 00:00 UTC is already 02:00 winter time (+2), so the
/// result came out an hour late and the first hour of the day fell outside
/// every date filter. It only showed on a server running in UTC, which is
/// exactly what Vercel and CI are; a machine set to Israel time got the
/// right answer by accident. Sampling again at the first guess lands on
/// the right side of the change. Found by the weekly docs check; see
/// claude/bug-dst-day-boundary-2026-09-28.
export function localDateTimeToUtc(dateStr: string, timeStr: string, timeZone: string = TIMEZONE): Date {
  const naiveUtc = new Date(`${dateStr}T${timeStr}:00Z`);
  const first = new Date(naiveUtc.getTime() + zoneOffsetMsAt(naiveUtc, timeZone));
  return new Date(naiveUtc.getTime() + zoneOffsetMsAt(first, timeZone));
}

/// UTC minus local wall-clock time at one instant, in milliseconds.
/// Read from formatted parts rather than by re-parsing a locale string,
/// so the process's own zone never enters the calculation.
function zoneOffsetMsAt(instant: Date, timeZone: string): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    })
      .formatToParts(instant)
      .map((p) => [p.type, p.value])
  );
  const wallAsUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second)
  );
  // Whole seconds on both sides: the formatted parts carry no
  // milliseconds, so the instant's are dropped before comparing.
  return Math.floor(instant.getTime() / 1000) * 1000 - wallAsUtc;
}

/// The first instant of a `YYYY-MM-DD` day in Israel, for a date filter.
///
/// Report filters used to parse `new Date(\`${value}T00:00:00\`)`, which
/// is midnight in the SERVER's zone. On Vercel that is UTC, so "today"
/// started at 03:00 Israel time (02:00 in winter) and the last three
/// hours of the chosen end date belonged to the next day. Found on
/// 26.9.2026 when the Home screen's "hours today" card started linking to
/// a report for today, and the two numbers disagreed.
export function dayStartInZone(value: string | null | undefined, timeZone: string = TIMEZONE): Date | undefined {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const d = localDateTimeToUtc(value, "00:00", timeZone);
  return isNaN(d.getTime()) ? undefined : d;
}

/// The last millisecond of that day in Israel. Computed as one
/// millisecond before the NEXT day's start rather than as 23:59:59.999,
/// so a DST change inside the day cannot shift it.
export function dayEndInZone(value: string | null | undefined, timeZone: string = TIMEZONE): Date | undefined {
  const start = dayStartInZone(value, timeZone);
  if (!start) return undefined;
  const noonNextDay = new Date(start.getTime() + 36 * 3600_000);
  const next = dayStartInZone(localDateKey(noonNextDay, timeZone), timeZone);
  return next ? new Date(next.getTime() - 1) : undefined;
}

/// The calendar month `date` falls in, in `timeZone`, as a half-open UTC
/// range [start, end): local midnight on the 1st to local midnight on the
/// next 1st. 7.10.2026: added for the categories screen, which counted
/// "this month" in UTC and so showed last month for the first two or three
/// hours of every Israeli month.
export function monthRangeInZone(date: Date, timeZone: string = TIMEZONE): { start: Date; end: Date } {
  const [y, m] = localDateKey(date, timeZone).split("-").map(Number);
  const key = (year: number, month: number) => `${year}-${String(month).padStart(2, "0")}-01`;
  const next = m === 12 ? key(y + 1, 1) : key(y, m + 1);
  return {
    start: localDateTimeToUtc(key(y, m), "00:00", timeZone),
    end: localDateTimeToUtc(next, "00:00", timeZone),
  };
}

/// A `YYYY-MM-DD` key moved by whole calendar days. Pure date arithmetic
/// on the key itself, so it never passes through an instant and a DST
/// change cannot turn "tomorrow" into "today at 23:00".
export function addDaysToKey(key: string, days: number): string {
  const [y, m, d] = key.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return t.toISOString().slice(0, 10);
}

/// Day of the week of a `YYYY-MM-DD` key, Sunday = 0.
export function weekdayOfKey(key: string): number {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/// Hours from `from` to `to` that are not on a Friday or a Saturday in
/// `timeZone` (29.11.2026, Ariel: a work number that is quiet over the
/// weekend is not an issue). Counted in quarter hours; a span longer than
/// four weeks is returned whole, since it is long past any threshold.
export function hoursExcludingWeekend(from: Date, to: Date, timeZone: string = TIMEZONE): number {
  const span = to.getTime() - from.getTime();
  if (span <= 0) return 0;
  if (span > 28 * 24 * 60 * 60 * 1000) return span / (60 * 60 * 1000);
  const step = 15 * 60 * 1000;
  let counted = 0;
  for (let t = from.getTime(); t < to.getTime(); t += step) {
    const day = weekdayOfKey(localDateKey(new Date(t), timeZone));
    if (day !== 5 && day !== 6) counted += Math.min(step, to.getTime() - t);
  }
  return counted / (60 * 60 * 1000);
}
