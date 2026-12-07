/// Display helpers for a `YYYY-MM-DD` date key, the value a native
/// <input type="date"> holds and the form the time-entries filter keeps in
/// the address.
///
/// Hadas, 7.12.2026: "הסינון לא עובד" on the time-entries screen. The
/// filter worked; two things made it look broken. A native date field
/// shows its value in the browser's own order, so in a browser set to
/// English (United States) "03/11/2026" is 11 March, not 3 November, and
/// nothing on the screen said which one the app understood. And the screen
/// gave no sign that a filter had been applied at all, so a range that
/// happened to cover every entry of the chosen person looked like no
/// filter. These helpers spell the date out in a way that cannot be read
/// two ways, under each field and in the summary line above the table.

const KEY = /^(\d{4})-(\d{2})-(\d{2})$/;

function parseKey(key: string | null | undefined): { y: number; m: number; d: number } | null {
  if (!key) return null;
  const match = KEY.exec(key);
  if (!match) return null;
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  // Reject keys like 2026-02-31 instead of letting Date roll them over.
  const probe = new Date(Date.UTC(y, m - 1, d));
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== m - 1 || probe.getUTCDate() !== d) return null;
  return { y, m, d };
}

/// "3.11.2026": day first, the order used everywhere else in the app.
export function formatDateKeyShort(key: string | null | undefined): string | null {
  const parsed = parseKey(key);
  return parsed ? `${parsed.d}.${parsed.m}.${parsed.y}` : null;
}

/// "3 בנובמבר 2026" (or "3 November 2026"): the month as a word, so the
/// date cannot be mistaken for another one whatever order the browser
/// shows in the field above it. Formatted in UTC from a UTC midnight, so
/// the viewer's time zone cannot move it to the day before.
export function formatDateKeyLong(key: string | null | undefined, locale: string): string | null {
  const parsed = parseKey(key);
  if (!parsed) return null;
  const date = new Date(Date.UTC(parsed.y, parsed.m - 1, parsed.d));
  return new Intl.DateTimeFormat(locale === "en" ? "en-GB" : "he-IL", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(date);
}
