// Client portal (Hadas's review of the client screen, 3.11.2026): one way to
// write a date on every portal screen. The headings said "1 בנוב׳ 2026", the
// promise rows "1 בנוב׳", the tables "2026-11-01" and the history "1 בנוב׳ 2026"
// again, four spellings of the same day on one visit.
//
// The one form is day, short month name, and the year only when it is not the
// current year: "1 בנוב׳", or "28 בדצמ׳ 2025". The words come from the reader's
// language (ADR 0006), through the same formatter the screens already use.

/// What next-intl's formatter gives the screens (getFormatter / useFormatter).
export type DateFormatter = { dateTime(value: Date, options?: Intl.DateTimeFormatOptions): string };

function yearIn(date: Date, timeZone: string | undefined): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric" }).format(date);
}

/// A calendar-day key ("2026-11-01", the form the portal's rows carry) as an
/// instant at noon UTC, which is the same calendar day in Israel all year
/// round (UTC+2 or +3) and in UTC, so the formatter cannot drift a day.
export function dayKeyToDate(key: string): Date {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12));
}

/// A date as every portal screen writes it. Accepts a Date or a "YYYY-MM-DD"
/// day key. `timeZone` is the zone the day belongs to: an Israeli day passes
/// TIMEZONE, and an instant the reader sees in their own time passes nothing
/// (ADR 0006). A day key has no zone of its own. `now` is for tests.
export function portalDate(
  format: DateFormatter,
  value: Date | string,
  opts: { timeZone?: string; now?: Date } = {},
): string {
  const now = opts.now ?? new Date();
  const date = typeof value === "string" ? dayKeyToDate(value) : value;
  const timeZone = typeof value === "string" ? "UTC" : opts.timeZone;
  const withYear = yearIn(date, timeZone) !== yearIn(now, timeZone);
  return format.dateTime(date, { day: "numeric", month: "short", ...(withYear ? { year: "numeric" } : {}), ...(timeZone ? { timeZone } : {}) });
}
