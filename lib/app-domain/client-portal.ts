import "server-only";
import { cookies } from "next/headers";
import { prisma } from "@/lib/prisma";
import { TOP_LEVEL_ONLY } from "@/lib/app-domain/tasks";
import { assertCan, can, ForbiddenError } from "@/lib/app-auth/permissions";
import { getCurrentHourBank, getPrepaidForecast, listHourBanksForClient, type PrepaidForecast } from "@/lib/app-domain/hour-banks";
import { getClient } from "@/lib/app-domain/clients";
import { normalizeEmails } from "@/lib/app-domain/report-schedules";
import { ACTIVITY_NAME_SELECT, portalActivityName } from "@/lib/app-domain/portal-activity-name";
import { localDateKey, localDateTimeToUtc } from "@/lib/timezone";
import type { User, Client, ClientUserRole, PortalGender } from "@prisma/client";

// Phase 6 domain service: spec section 13 ("Client Portal"). Every function
// here is deliberately client-isolated by construction rather than by
// caller discipline: resolvePortalClient() is the ONLY way in, it derives
// the caller's own clientId from their ClientUser membership (never from a
// caller-supplied parameter), and every other function in this file takes
// that resolved clientId as an internal implementation detail - there is
// no "pass any clientId you like" entry point a compromised/buggy caller
// could misuse to read another client's data (spec 21.2's "Client user של
// לקוח X לא יכול לשנות URL/ID ולקבל נתוני Y").
//
// Spec 13's own exclusion list is enforced structurally, not just by
// omission: these functions never select TimeEntry.note (internal
// free-text - spec 13: "אין גישה ל... internal notes"), never select
// actualSeconds (spec 25: "Client report basis: Billable time" - only
// billableSeconds ever reaches a portal screen), never join
// TimeEntryRevision/AuditEvent, and the activity/description shown per
// entry is always the linked Task's title (or the category name if there
// is no task) - never the entry's own note field. This is a deliberate,
// documented interpretation of an otherwise-silent point: spec 6.1 lets a
// TimeEntry's "note" hold free text a client should never see, while Task
// titles are the client-facing description spec 13's "Weekly activity:
// משימות שבוצעו" / "Monthly detailed report: date, task, category..."
// literally asks for.

export interface PortalMembership {
  clientId: string;
  clientName: string;
}

export interface PortalClientContext {
  client: Client;
  /// Null in a staff preview: nobody's membership is being used, so there
  /// is no ClientUser row to attribute a write to. Every write path in
  /// this file refuses when this is null (see assertPortalWritable).
  clientUserId: string | null;
  clientUserRole: ClientUserRole;
  /// Portal phase 0: an Ankora manager looking at what a client sees.
  /// Read-only by construction, never a client's own session.
  isStaffPreview: boolean;
  /// Every client this portal user belongs to, for the switcher. One entry
  /// for the common case, empty in a staff preview.
  memberships: PortalMembership[];
}

/// Portal phase 0. Which client the portal should resolve to is a
/// per-request choice that lives in a cookie rather than in the URL: the
/// portal is four screens plus an export route, and threading a query
/// parameter through all of them (and through every internal link) would
/// give five more places to forget it - and one forgotten place is a
/// client looking at the wrong client's hours.
///
/// The cookie is a REQUEST, never an authorisation: both values below are
/// re-checked against the caller's own memberships (or their staff
/// permission) on every single call, so a hand-edited cookie can only
/// ever fail closed.
export const PORTAL_CLIENT_COOKIE = "ank_portal_client";
export const PORTAL_PREVIEW_COOKIE = "ank_portal_preview";

/// Shared options for both portal cookies, and the path is the point.
///
/// They were scoped to "/app", which reads as tidy and is wrong: the
/// portal's exports and document downloads are served from /api/portal/*,
/// and a cookie scoped to /app is never sent there. So every one of those
/// routes ran without knowing which client the person was looking at.
///
/// What that cost: a staff preview could not download a document or an
/// export at all - resolvePortalClient found no membership for an Ankora
/// user and refused - and a portal user who belongs to more than one
/// client got their FIRST client's data rather than the one they had
/// selected, silently. The screens were right and the files were not.
///
/// "/" because these cookies answer one question, "which client is this
/// person looking at", and every part of the product that serves that
/// person needs the answer. Both stay httpOnly and sameSite lax, and
/// neither is an authorisation: resolvePortalClient re-checks the value
/// against the caller's own memberships on every call, so the widest a
/// hand-edited cookie can get you is your own data.
export const PORTAL_COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: "lax",
  path: "/",
} as const;

/// Reading cookies needs a request scope. The integration tests call the
/// domain functions directly, with no request around them, and they
/// should keep passing without a fake one - so a missing scope simply
/// means "no selection", which is the pre-phase-0 behaviour.
async function portalSelection(): Promise<{ selected?: string; preview?: string }> {
  try {
    const jar = await cookies();
    return {
      selected: jar.get(PORTAL_CLIENT_COOKIE)?.value || undefined,
      preview: jar.get(PORTAL_PREVIEW_COOKIE)?.value || undefined,
    };
  } catch {
    return {};
  }
}

/// The one guard every portal write must pass. A staff preview may read
/// everything the client reads and change nothing, which is the whole
/// point of it: a manager checking what a client sees must never be able
/// to act as that client, and the audit trail must never show a write
/// that no client actually made.
export function assertPortalWritable(ctx: PortalClientContext) {
  if (ctx.isStaffPreview || !ctx.clientUserId) {
    throw new ForbiddenError("Portal preview is read-only");
  }
}

/// The one and only way any Phase 6 function learns which client a
/// CLIENT_USER belongs to. A CLIENT_USER is modeled (schema.prisma) as
/// potentially holding multiple ClientUser memberships, but nothing in
/// spec section 13 describes a multi-client portal switcher - the MVP
/// assumption (documented in the ADR addendum) is one portal user -> one
/// client, so this takes the first membership. If Ankora ever actually
/// needs a single login spanning multiple clients, that is a deliberate
/// future change, not an oversight.
export async function resolvePortalClient(actor: User): Promise<PortalClientContext> {
  const { selected, preview } = await portalSelection();

  // Staff preview first: an Ankora manager has no ClientUser row at all,
  // so without this branch they would always be rejected below. Gated on
  // report.internal.view, the permission that already lets Super Admin and
  // Ankora Admin read any client's hours on the internal reports screens -
  // so the preview never widens what anyone can see, it only changes how
  // it is presented. An ANKORA_EMPLOYEE has neither that permission nor a
  // membership, and is refused exactly as before.
  if (preview && can(actor.role, "report.internal.view")) {
    const client = await prisma.client.findFirst({ where: { id: preview, deletedAt: null } });
    if (!client) throw new ForbiddenError("Unknown client for portal preview");
    return {
      client,
      clientUserId: null,
      // VIEWER on purpose: Client-Admin-only surfaces (the scheduled-report
      // recipients panel) stay hidden in a preview rather than rendering a
      // form that would refuse on submit.
      clientUserRole: "VIEWER",
      isStaffPreview: true,
      memberships: [],
    };
  }

  assertCan(actor.role, "report.client.view");

  const memberships = await prisma.clientUser.findMany({
    where: { userId: actor.id },
    include: { client: true },
    orderBy: { createdAt: "asc" },
  });
  const usable = memberships.filter((m) => !m.client.deletedAt);

  if (usable.length === 0) {
    throw new ForbiddenError("No active client membership for this portal user");
  }

  // Portal phase 0: a portal user may hold several memberships (a founder
  // who is also a private client, a family with two entities). Before
  // this, the first membership won permanently and the others were
  // unreachable. The cookie only ever picks FROM this list, so it cannot
  // reach a client the user does not belong to.
  const chosen = usable.find((m) => m.clientId === selected) ?? usable[0];

  return {
    client: chosen.client,
    clientUserId: chosen.id,
    clientUserRole: chosen.role,
    isStaffPreview: false,
    memberships: usable.map((m) => ({ clientId: m.clientId, clientName: m.client.name })),
  };
}

// Phase 8 fix (docs/adr/0001, Phase 8 addendum section 15.3): these four
// used to compute week/month boundaries from `d`'s UTC calendar fields
// (getUTCDay()/getUTCDate()/getUTCFullYear()/getUTCMonth()) - wrong for a
// portal whose default timezone is Asia/Jerusalem (spec section 0/25):
// near a week/month boundary, Israel's calendar and UTC's can disagree on
// what day it is (Israel is ahead by +2/+3 hours), so "today" as seen by
// an Ankora/client user opening the portal could silently fall in the
// PREVIOUS UTC week/month, showing last week's data under "this week."
// Same root cause and fix as report-schedules.ts's computeReportingPeriod
// (that function's own comment has the full explanation) - both now go
// through localDateKey/localDateTimeToUtc.

function startOfWeek(d: Date): Date {
  // Spec default timezone Asia/Jerusalem's week starts Sunday (spec 15's
  // own weekly-report example: "יום א׳ בבוקר עבור השבוע הקודם").
  const [y, m, day] = localDateKey(d).split("-").map(Number);
  const weekday = new Date(Date.UTC(y, m - 1, day)).getUTCDay(); // weekday of a calendar date is tz-independent
  const startLocal = new Date(Date.UTC(y, m - 1, day - weekday));
  return localDateTimeToUtc(startLocal.toISOString().slice(0, 10), "00:00");
}

function endOfWeek(start: Date): Date {
  const [y, m, day] = localDateKey(start).split("-").map(Number);
  const endLocal = new Date(Date.UTC(y, m - 1, day + 7));
  return localDateTimeToUtc(endLocal.toISOString().slice(0, 10), "00:00");
}

function startOfMonth(d: Date): Date {
  const [y, m] = localDateKey(d).split("-").map(Number);
  const startLocal = new Date(Date.UTC(y, m - 1, 1));
  return localDateTimeToUtc(startLocal.toISOString().slice(0, 10), "00:00");
}

function endOfMonth(start: Date): Date {
  const [y, m] = localDateKey(start).split("-").map(Number);
  const endLocal = new Date(Date.UTC(y, m, 1));
  return localDateTimeToUtc(endLocal.toISOString().slice(0, 10), "00:00");
}

function round(n: number): number {
  return Math.round(n);
}

function toMinutes(seconds: number | null | undefined): number {
  return round((seconds ?? 0) / 60);
}

/// 11.11.2026 (Hadas's portal review): every total the portal shows is
/// summed in seconds and rounded to minutes once, the way the hour bank
/// counts consumption (consumedMinutesFromEntries). Summing minutes that
/// were already rounded per entry drifted from the bank: 12:53 on the week
/// beside 12.87 (772 minutes) on the bank, for the same entries.
function sumMinutes(rows: Array<{ billableSeconds: number }>): number {
  return toMinutes(rows.reduce((s, r) => s + r.billableSeconds, 0));
}

/// Groups rows by a key and totals each group with sumMinutes.
function minutesBy<T extends { billableSeconds: number }>(rows: T[], key: (r: T) => string): Map<string, number> {
  const seconds = new Map<string, number>();
  for (const r of rows) seconds.set(key(r), (seconds.get(key(r)) ?? 0) + r.billableSeconds);
  return new Map([...seconds.entries()].map(([k, s]) => [k, toMinutes(s)]));
}

/// The row as callers see it: the per-entry minutes, without the seconds
/// the totals above are built from.
function publicRow({ billableSeconds: _seconds, ...row }: PortalEntryRow): PublicPortalEntryRow {
  return row;
}

/// Spec 13's Dashboard: "בנק שעות נוכחי, נוצל, נותר, % ניצול, ימים עד סוף
/// cycle." Reuses the exact same live snapshot the internal Hour Banks /
/// Reports screens trust (lib/app-domain/hour-banks.ts) - a client must
/// never see a number that doesn't match what Ankora itself sees for the
/// same cycle.
export async function getPortalDashboard(actor: User) {
  const { client } = await resolvePortalClient(actor);
  const snapshot = await getCurrentHourBank(client.id);

  const daysUntilCycleEnd = daysLeftToShow(snapshot);

  return {
    client: { name: client.name, timezone: client.timezone },
    snapshot,
    daysUntilCycleEnd,
    /// Prepaid packages only (12.10.2026): when the hours are expected to
    /// run out at the pace of the last four weeks. The client sees it
    /// (Ariel, 12.10.2026).
    forecast: await getPrepaidForecast(snapshot),
  };
}

/// Days to the end of the cycle, for the "X ימים לסיום" line. A prepaid
/// package's end is its expiry, a year out: counting down 300 days would
/// say the wrong thing, so it is shown only in the last 30 days.
function daysLeftToShow(snapshot: { bank: { cycleEnd: Date; kind: string } } | null): number | null {
  if (!snapshot) return null;
  const days = Math.max(0, Math.ceil((snapshot.bank.cycleEnd.getTime() - Date.now()) / 86_400_000));
  if (snapshot.bank.kind === "PREPAID" && days > 30) return null;
  return days;
}

interface PublicPortalEntryRow {
  date: string;
  activity: string;
  category: string;
  billableMinutes: number;
  employee?: string;
}

interface PortalEntryRow extends PublicPortalEntryRow {
  /// For totals only (sumMinutes); stripped by publicRow before a row leaves this file.
  billableSeconds: number;
}

/// `forAi` (28.10.2026): for the portal's MCP connector. An entry on a task
/// marked "בלי AI" is named by its category, never by the task's title.
/// A task the client does not see names no row either (portal-activity-name.ts).
async function fetchPortalEntries(clientId: string, from: Date, to: Date, showEmployeeNames: boolean, forAi = false) {
  const entries = await prisma.timeEntry.findMany({
    where: { clientId, deletedAt: null, endAt: { not: null }, startAt: { gte: from, lt: to } },
    orderBy: { startAt: "asc" },
    include: {
      category: true,
      task: {
        select: {
          ...ACTIVITY_NAME_SELECT,
          aiExcluded: true,
          parent: { select: { ...ACTIVITY_NAME_SELECT, aiExcluded: true } },
        },
      },
      user: true,
    },
  });

  return entries.map((e): PortalEntryRow => {
    const hidden = forAi && !!e.task && (e.task.aiExcluded || !!e.task.parent?.aiExcluded);
    const row: PortalEntryRow = {
      date: localDateKey(e.startAt), // Phase 8 fix: was UTC-date via toISOString(), wrong near Israel midnight
      activity: portalActivityName(e.task, hidden) ?? e.category.name,
      category: e.category.name,
      billableMinutes: toMinutes(e.billableSeconds),
      billableSeconds: e.billableSeconds ?? 0,
    };
    if (showEmployeeNames) row.employee = e.user.name;
    return row;
  });
}

/// App redesign (handoff README, screen 16 "פעילות שבועית"): the
/// prototype's weekly tab is a 7-bar chart (Sun-Sat) plus a "מה נעשה
/// השבוע" list. Both are real aggregates of the same rows fetchPortalEntries
/// already returns - no new query, just grouped two ways: dailyTotals by
/// calendar day (for the bars) and topActivities by activity title (for
/// the list). The prototype's list shows invented per-line narrative
/// ("הושלם מול הסוכן", "ממתין לאישור תאריכים") - there is no such status
/// detail on a TimeEntry or its linked Task in this schema, so that's
/// deliberately not reproduced; the real substitute is each activity's
/// total billable time, sorted by size, which is honest to what the data
/// actually holds.
function dailyTotals(rows: PortalEntryRow[], from: Date) {
  const [y, m, day] = localDateKey(from).split("-").map(Number);
  const dayKeys = Array.from({ length: 7 }, (_, i) => new Date(Date.UTC(y, m - 1, day + i)).toISOString().slice(0, 10));
  return dayKeys.map((date) => ({
    date,
    minutes: sumMinutes(rows.filter((r) => r.date === date)),
  }));
}

function topActivities(rows: PortalEntryRow[], limit = 5) {
  return [...minutesBy(rows, (r) => r.activity).entries()]
    .map(([activity, minutes]) => ({ activity, minutes }))
    .sort((a, b) => b.minutes - a.minutes)
    .slice(0, limit);
}

/// Spec 13's Weekly Activity: "משימות שבוצעו, שעות לפי משימה/קטגוריה,
/// עובדים לפי הגדרת privacy." weekStart defaults to the current week;
/// callers (the portal screen) can page backward via the same param.
export async function getWeeklyActivity(actor: User, weekStart?: Date, opts: { forAi?: boolean } = {}) {
  const { client } = await resolvePortalClient(actor);
  const from = startOfWeek(weekStart ?? new Date());
  const to = endOfWeek(from);

  const rows = await fetchPortalEntries(client.id, from, to, client.portalShowEmployeeNames, opts.forAi);
  const days = dailyTotals(rows, from);

  return {
    from,
    to,
    rows: rows.map(publicRow),
    totalMinutes: sumMinutes(rows),
    byCategory: [...minutesBy(rows, (r) => r.category).entries()].map(([category, minutes]) => ({ category, minutes })),
    dailyTotals: days,
    topActivities: topActivities(rows),
    /// 11.11.2026: the same list for each day on its own, for the screen's
    /// day filter (a click on a bar). Every activity of the day, not a top five.
    activitiesByDay: Object.fromEntries(
      days.map((d) => [d.date, topActivities(rows.filter((r) => r.date === d.date), Infinity)])
    ) as Record<string, Array<{ activity: string; minutes: number }>>,
    showEmployeeNames: client.portalShowEmployeeNames,
  };
}

/// App redesign (handoff README, screen 16 "דוח חודשי"): the prototype
/// shows three KPI tiles (hours, tasks completed, "suppliers coordinated")
/// plus a prose "case manager summary" and an auto-send date. This schema
/// has no supplier concept and no free-text per-cycle manager summary
/// field anywhere (Client/HourBankCycle/ReportSchedule all checked) - both
/// are decorative flourishes from the prototype's fictional example
/// client, not real capabilities, so neither is reproduced (same judgment
/// call as Phase 5's alerts panel dropping "snooze"/the long-timer card).
/// tasksCompletedCount is real: Task.status=DONE has existed since Phase
/// 10, updatedAt inside the period is the closest real proxy for "done
/// this month" this schema offers (there's no separate completedAt
/// column). nextAutoSendLabel is also real: the client's own enabled
/// MONTHLY_DETAILED ReportSchedule, if one exists.
///
/// 3.11.2026 (Hadas's review, ops/client-screen-hadas, #456): the count used
/// to include every finished task, visible to the client or not, and to date
/// it by updatedAt. The report said "5 משימות שהושלמו" while the home screen
/// and the tasks tab, which list only visible tasks, showed fewer. Both now
/// read the same tasks (doneInPeriodWhere), so the number in the report is
/// the number of rows the client can open in the portal.
function doneInPeriodWhere(clientId: string, from: Date, to: Date) {
  return {
    clientId,
    status: "DONE" as const,
    deletedAt: null,
    ...TOP_LEVEL_ONLY,
    // The same visible set as listVisibleTasks, which every other portal
    // screen counts from.
    clientVisible: true,
    // completedAt since team adoption; updatedAt only for rows closed
    // before the column existed, the same fallback as toPromise's movedAt.
    OR: [
      { completedAt: { gte: from, lt: to } },
      { completedAt: null, updatedAt: { gte: from, lt: to } },
    ],
  };
}

async function tasksCompletedCount(clientId: string, from: Date, to: Date) {
  // TOP_LEVEL_ONLY is already inside doneInPeriodWhere; spelled out here
  // too so the subtask guard (subtask-isolation.test.ts) can read it.
  return prisma.task.count({ where: { ...doneInPeriodWhere(clientId, from, to), ...TOP_LEVEL_ONLY } });
}

const WEEKDAY_LABELS = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];

/// ADR 0006: when the monthly report goes out by itself, as data, so the
/// portal can word it in the reader's language. `autoSendLabel` below is
/// the same answer in Hebrew.
export type PortalAutoSend = { frequency: "WEEKLY"; dayOfWeek: number } | { frequency: "MONTHLY"; dayOfMonth: number };

async function nextAutoSend(clientId: string): Promise<PortalAutoSend | null> {
  const schedule = await prisma.reportSchedule.findFirst({
    where: { clientId, reportType: "MONTHLY_DETAILED", enabled: true },
    orderBy: { createdAt: "asc" },
  });
  if (!schedule) return null;
  if (schedule.frequency === "WEEKLY") return { frequency: "WEEKLY", dayOfWeek: schedule.dayOfWeek ?? 0 };
  return { frequency: "MONTHLY", dayOfMonth: schedule.dayOfMonth ?? 1 };
}

function autoSendLabelOf(autoSend: PortalAutoSend | null): string | null {
  if (!autoSend) return null;
  if (autoSend.frequency === "WEEKLY") return `נשלח אוטומטית כל שבוע ביום ${WEEKDAY_LABELS[autoSend.dayOfWeek]}`;
  return `נשלח אוטומטית ב-${autoSend.dayOfMonth} לכל חודש`;
}

/// Spec 13's Monthly Detailed report / spec 14.1's "Monthly Detailed" row:
/// "שורה לכל Entry/Task: תאריך, משימה, קטגוריה, זמן לחיוב, סיכומים."
/// monthStart defaults to the current calendar month.
export async function getMonthlyDetailed(actor: User, monthStart?: Date, opts: { forAi?: boolean } = {}) {
  const { client } = await resolvePortalClient(actor);
  const from = startOfMonth(monthStart ?? new Date());
  const to = endOfMonth(from);

  const [rows, tasksCompleted, autoSend] = await Promise.all([
    fetchPortalEntries(client.id, from, to, client.portalShowEmployeeNames, opts.forAi),
    tasksCompletedCount(client.id, from, to),
    nextAutoSend(client.id),
  ]);
  return {
    from,
    to,
    rows: rows.map(publicRow),
    totalMinutes: sumMinutes(rows),
    tasksCompleted,
    autoSend,
    autoSendLabel: autoSendLabelOf(autoSend),
    showEmployeeNames: client.portalShowEmployeeNames,
  };
}

/// Spec 13's Category Summary: "hours + % of total."
export async function getCategorySummary(actor: User, from?: Date, to?: Date) {
  const { client } = await resolvePortalClient(actor);
  const rangeFrom = from ?? startOfMonth(new Date());
  const rangeTo = to ?? endOfMonth(rangeFrom);

  const entries = await prisma.timeEntry.findMany({
    where: { clientId: client.id, deletedAt: null, endAt: { not: null }, startAt: { gte: rangeFrom, lt: rangeTo } },
    include: { category: true },
  });

  const seconds = entries.map((e) => ({ category: e.category.name, billableSeconds: e.billableSeconds ?? 0 }));
  const byCategory = minutesBy(seconds, (e) => e.category);
  const total = sumMinutes(seconds);

  const rows = [...byCategory.entries()]
    .map(([category, minutes]) => ({
      category,
      minutes,
      pctOfTotal: total > 0 ? round((minutes / total) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.minutes - a.minutes);

  return { from: rangeFrom, to: rangeTo, rows, totalMinutes: total };
}

/// Spec 13's History: "cycles קודמים ודוחות." Reuses the same
/// listHourBanksForClient the internal Hour Banks screen already trusts
/// (newest first, each with a live-recomputed snapshot) plus the client's
/// own sent ReportRun history, so "cycles" and "דוחות" (reports) both
/// literally appear per the spec's own two nouns.
export async function getPortalHistory(actor: User) {
  const { client, clientUserRole } = await resolvePortalClient(actor);

  const [cycles, runs, schedules] = await Promise.all([
    listHourBanksForClient(client.id),
    prisma.reportRun.findMany({
      where: { schedule: { clientId: client.id } },
      orderBy: { periodStart: "desc" },
      take: 50,
      include: { schedule: true },
    }),
    prisma.reportSchedule.findMany({
      where: { clientId: client.id },
      orderBy: { createdAt: "asc" },
    }),
  ]);

  return {
    cycles: cycles.map((c) => ({
      cycleStart: c.bank.cycleStart,
      cycleEnd: c.bank.cycleEnd,
      kind: c.bank.kind,
      purchasedMinutes: c.bank.purchasedMinutes,
      remainingMinutes: c.utilization.remainingMinutes,
      status: c.bank.status,
      utilizationPct: c.utilization.utilizationPct,
      consumedMinutes: c.utilization.consumedMinutes,
      totalMinutes: c.utilization.totalMinutes,
    })),
    reportRuns: runs.map((r) => ({
      id: r.id,
      reportType: r.schedule.reportType,
      periodStart: r.periodStart,
      periodEnd: r.periodEnd,
      sentAt: r.createdAt,
    })),
    // Spec 13: "Client Admin יכול לנהל recipients... אם Ankora מאפשרת" -
    // surfaced here (rather than a separate function) since History is
    // already the one portal screen that looks at ReportSchedule/ReportRun
    // data; canManageRecipients tells the screen whether to render the
    // editing form at all (see updatePortalScheduleRecipients below for
    // the actual write-path permission check, which is re-verified
    // server-side regardless of what this flag says).
    schedules: schedules.map((s) => ({
      id: s.id,
      reportType: s.reportType,
      frequency: s.frequency,
      recipients: s.recipients,
      enabled: s.enabled,
    })),
    canManageRecipients: clientUserRole === "ADMIN",
  };
}

/// Spec 13: "Client Admin יכול לנהל recipients לדוחות/alerts אם Ankora
/// מאפשרת." Interpreted (see ADR addendum) as: Ankora "allows" this by
/// assigning the portal user ClientUserRole=ADMIN rather than VIEWER (the
/// existing spec-4 distinction) - no separate per-client toggle is
/// invented for what the spec itself already models as two roles. A
/// Client Admin may only edit the recipients array of schedules
/// belonging to their OWN client (never report type/frequency/enabled -
/// those stay an Ankora-only decision via report.internal.view).
export async function updatePortalScheduleRecipients(actor: User, scheduleId: string, recipients: string[]) {
  const ctx = await resolvePortalClient(actor);
  const { client, clientUserRole } = ctx;
  // Portal phase 0: a staff preview reaches this function with a resolved
  // client and no membership. It must never write - see
  // assertPortalWritable. The role check below would already refuse
  // today (a preview resolves as VIEWER), but relying on that would make
  // the read-only guarantee an accident of one constant.
  assertPortalWritable(ctx);
  if (clientUserRole !== "ADMIN") {
    throw new ForbiddenError("Only a Client Admin may edit report recipients");
  }

  const schedule = await prisma.reportSchedule.findUnique({ where: { id: scheduleId } });
  if (!schedule || schedule.clientId !== client.id) {
    throw new ForbiddenError("Schedule does not belong to this client");
  }

  // Overnight bug-hunt (docs/adr/0001 section 19.6): use the same
  // normalizeEmails() the Ankora-side ReportSchedule CRUD already uses
  // (report-schedules.ts) instead of a separate, slightly weaker inline
  // clean here - this path was missing the de-duplication half, so a
  // Client Admin pasting the same address twice (or an address already
  // present plus a re-typed duplicate) would have every scheduled email
  // sent to that address twice going forward.
  const cleaned = normalizeEmails(recipients);
  return prisma.reportSchedule.update({ where: { id: scheduleId }, data: { recipients: cleaned } });
}

// ---------------------------------------------------------------------------
// Portal phase 1: promises.
//
// The portal's unit of content stops being a time entry and becomes a
// commitment. Spec 13's screens answered "how many hours were used"; this
// answers "what is being handled, what is done, and what is waiting on
// me" - the three questions a client actually opens a portal with.
//
// Everything here reads Task, which already carries client, status, due
// date and category. Phase 1 adds only three columns (see schema.prisma's
// comment on clientVisible): what the client may see, what it is called
// in their words, and since when it is waiting on them.
// ---------------------------------------------------------------------------

export type PortalStage = "RECEIVED" | "IN_PROGRESS" | "WAITING_ON_CLIENT" | "DONE";

export const PORTAL_STAGE_LABELS: Record<PortalStage, string> = {
  RECEIVED: "התקבל",
  IN_PROGRESS: "בטיפול",
  WAITING_ON_CLIENT: "מחכה לך",
  DONE: "הושלם",
};

export interface PortalPromise {
  id: string;
  /// What the client reads: clientTitle when Ankora wrote one, the
  /// internal title otherwise. Never blank.
  title: string;
  stage: PortalStage;
  /// Only set while the stage is WAITING_ON_CLIENT.
  waitingSince: Date | null;
  dueDate: Date | null;
  /// Last movement. `completedAt` once a promise is finished, and the
  /// row's last write before that.
  ///
  /// It used to be `updatedAt` in every case, which moves again whenever
  /// anyone touches the row: a client could see work finished three
  /// weeks ago dated today because someone fixed a typo in its title.
  /// Team adoption added the column; the fallback stays for rows closed
  /// before it existed.
  movedAt: Date;
  /// What came of it, in the client's language. Only ever set on a
  /// finished promise - closing a visible one without it is refused.
  outcome: string | null;
  /// What exactly the client has to do, in one line, while the promise is
  /// waiting on them: Task.clientRequest, written for the client. Never
  /// the internal block reason. Null otherwise. Before this the portal showed
  /// only the title and "waiting N days", and a client reading "Approval
  /// Matrix" could not tell in ten seconds what was asked of them (NUX
  /// handover, 3.10.2026).
  waitingFor: string | null;
  /// Open decisions attached to this promise. Above zero, the row offers
  /// a direct way to answer them instead of leaving the client to find
  /// the decisions tab on their own.
  openDecisions: number;
  /// Lines Ankora wrote for the client under this task (TaskPortalNote,
  /// 4.11.2026), oldest first: for example who was booked and when in a
  /// "תיאום פגישות" task. Written by hand, never the messages themselves.
  notes: string[];
  /// The task's category, only to filter the home screen by (24.11.2026).
  /// The row itself still never shows it.
  category: { id: string; name: string } | null;
}

/// Waiting on the client wins over the internal status: a task can be
/// IN_PROGRESS internally and still be blocked on an answer, and the
/// blocked state is the one the client needs to see.
///
/// Tasks phase 5 generalised the field this reads. A task can now be
/// blocked on a supplier or on an internal sign-off as well, and those
/// deliberately do NOT reach this stage: from where the client sits,
/// work we are chasing a supplier about is "בטיפול", which is exactly
/// what it is. Only CLIENT means the ball is theirs.
function stageOf(task: { status: string; blockedOn: string | null }): PortalStage {
  if (task.blockedOn === "CLIENT") return "WAITING_ON_CLIENT";
  if (task.status === "DONE") return "DONE";
  // Tasks phase 2: PENDING_APPROVAL is ours, not theirs. To the client
  // it is still being handled, because from where they sit it is - the
  // work is done and somebody here has to sign it. Showing them a stage
  // called "waiting for approval" would raise a question about our
  // internal process that has nothing to do with their outcome, and
  // "הושלם" would be a lie until it is signed.
  if (task.status === "IN_PROGRESS" || task.status === "PENDING_APPROVAL") return "IN_PROGRESS";
  return "RECEIVED";
}

function toPromise(task: {
  id: string;
  title: string;
  clientTitle: string | null;
  status: string;
  blockedOn: string | null;
  blockedSince: Date | null;
  dueDate: Date | null;
  updatedAt: Date;
  completedAt: Date | null;
  clientOutcome: string | null;
  clientRequest?: string | null;
  _count?: { decisions: number };
  portalNotes?: Array<{ body: string }>;
  category?: { id: string; name: string } | null;
}): PortalPromise {
  return {
    id: task.id,
    title: task.clientTitle?.trim() || task.title,
    stage: stageOf(task),
    waitingSince: task.blockedOn === "CLIENT" ? task.blockedSince : null,
    dueDate: task.dueDate,
    movedAt: task.completedAt ?? task.updatedAt,
    outcome: task.clientOutcome?.trim() || null,
    // clientRequest, never blockedReason: the reason is our internal note
    // and is kept off the portal by design (task-blocking.test.ts).
    waitingFor: task.blockedOn === "CLIENT" ? task.clientRequest?.trim() || null : null,
    openDecisions: task._count?.decisions ?? 0,
    notes: task.portalNotes?.map((n) => n.body) ?? [],
    category: task.category ?? null,
  };
}

/// The one query behind every phase 1 screen. Client-isolated through
/// resolvePortalClient exactly like every other function in this file,
/// and additionally filtered to clientVisible: a task nobody opted in is
/// invisible here even to its own client.
///
/// ARCHIVED is excluded deliberately. It is Ankora's internal
/// housekeeping state ("this stopped being relevant"), and a client
/// reading "בארכיון" about their own request would reasonably hear "we
/// dropped it".
async function listVisibleTasks(clientId: string, opts: { take?: number } = {}) {
  return prisma.task.findMany({
    where: {
      clientId,
      deletedAt: null,
      ...TOP_LEVEL_ONLY,
      clientVisible: true,
      status: { not: "ARCHIVED" },
    },
    select: {
      id: true,
      title: true,
      clientTitle: true,
      status: true,
      blockedOn: true,
      blockedSince: true,
      dueDate: true,
      updatedAt: true,
      completedAt: true,
      clientOutcome: true,
      clientRequest: true,
      // Only OPEN ones: an answered or withdrawn decision asks nothing of
      // the client any more.
      _count: { select: { decisions: { where: { status: "OPEN" } } } },
      // Capped: a month of coordination is tens of lines, not hundreds.
      portalNotes: { where: { deletedAt: null }, select: { body: true }, orderBy: { createdAt: "asc" }, take: 100 },
      category: { select: { id: true, name: true } },
    },
    orderBy: { updatedAt: "desc" },
    take: opts.take,
  });
}

export interface PortalHome {
  client: Client;
  isStaffPreview: boolean;
  /// Portal phase 2. Counted rather than loaded: the home screen says how
  /// many decisions wait and links to them, and the decisions screen is
  /// the one place their options are read.
  openDecisions: number;
  /// Who at Ankora owns this account, and the line the client already
  /// talks to us on. Either may be null - the screen then says so rather
  /// than rendering a name or a button that goes nowhere.
  /// 24.11.2026 (Hadas): the manager as the client reads them, with the
  /// gender the line is conjugated by (null: the old wording).
  contact: { managerName: string | null; managerGender: PortalGender | null; whatsappNumber: string | null };
  /// 24.11.2026 (Hadas): "שלום נדב". The first name of the person reading;
  /// in a staff preview, of the client's first portal user. Null falls back
  /// to the client's name.
  greetingName: string | null;
  waitingOnClient: PortalPromise[];
  inProgress: PortalPromise[];
  recentlyDone: PortalPromise[];
  /// The quiet line at the bottom of the screen, and the only number on
  /// it. Null when no cycle has been set up yet.
  cycle: {
    usedMinutes: number;
    totalMinutes: number;
    pct: number;
    daysLeft: number | null;
    /// 12.10.2026: a prepaid package reads as "X of the Y hours loaded".
    kind: "CYCLE" | "PREPAID";
    purchasedMinutes: number;
    remainingMinutes: number;
    forecast: PrepaidForecast | null;
  } | null;
}

/// 24.11.2026 (Hadas): the home screen lists what closed in the last 30
/// days, inside the same card as the open work.
const RECENTLY_DONE_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/// Open work: בטיפול before התקבל, then by due date, nearest first, and
/// undated last.
function byStageThenDue(a: PortalPromise, b: PortalPromise): number {
  const stageRank = (p: PortalPromise) => (p.stage === "IN_PROGRESS" ? 0 : 1);
  if (stageRank(a) !== stageRank(b)) return stageRank(a) - stageRank(b);
  return (a.dueDate?.getTime() ?? Infinity) - (b.dueDate?.getTime() ?? Infinity);
}

/// The home screen. Answers "is everything handled, or is something
/// waiting for me" before it answers anything else.
export async function getPortalHome(actor: User): Promise<PortalHome> {
  const { client, isStaffPreview } = await resolvePortalClient(actor);
  const [tasks, snapshot, openDecisions, manager, reader] = await Promise.all([
    listVisibleTasks(client.id),
    getCurrentHourBank(client.id),
    // Queried here rather than through lib/app-domain/decisions.ts on
    // purpose: that module already imports this one (for
    // resolvePortalClient), and importing it back would close a cycle.
    prisma.decision.count({ where: { clientId: client.id, status: "OPEN" } }),
    client.accountManagerId
      ? prisma.user.findFirst({
          where: { id: client.accountManagerId, deletedAt: null },
          select: { name: true, portalName: true, portalGender: true },
        })
      : null,
    isStaffPreview
      ? prisma.clientUser
          .findFirst({ where: { clientId: client.id, user: { deletedAt: null } }, orderBy: { createdAt: "asc" }, select: { user: { select: { name: true } } } })
          .then((m) => m?.user ?? null)
      : actor,
  ]);

  const promises = tasks.map(toPromise);
  const doneSince = new Date(Date.now() - RECENTLY_DONE_DAYS * DAY_MS);
  const done = promises
    .filter((p) => p.stage === "DONE" && p.movedAt >= doneSince)
    .sort((a, b) => b.movedAt.getTime() - a.movedAt.getTime());

  const daysUntilCycleEnd = daysLeftToShow(snapshot);
  const forecast = await getPrepaidForecast(snapshot);

  return {
    client,
    isStaffPreview,
    openDecisions,
    contact: {
      managerName: manager ? manager.portalName || manager.name : null,
      managerGender: manager?.portalGender ?? null,
      whatsappNumber: client.whatsappNumber,
    },
    greetingName: reader?.name.trim().split(/\s+/)[0] || null,
    waitingOnClient: promises.filter((p) => p.stage === "WAITING_ON_CLIENT"),
    // "In progress" for a client means "you are not holding it": both
    // RECEIVED and IN_PROGRESS are us, and splitting them on the home
    // screen would ask the client to care about our internal handover.
    inProgress: promises.filter((p) => p.stage === "RECEIVED" || p.stage === "IN_PROGRESS").sort(byStageThenDue),
    recentlyDone: done,
    cycle: snapshot
      ? {
          usedMinutes: snapshot.utilization.consumedMinutes,
          totalMinutes: snapshot.utilization.totalMinutes,
          pct: snapshot.utilization.utilizationPct,
          daysLeft: daysUntilCycleEnd,
          kind: snapshot.bank.kind,
          purchasedMinutes: snapshot.bank.purchasedMinutes,
          remainingMinutes: snapshot.utilization.remainingMinutes,
          forecast,
        }
      : null,
  };
}

/// How many promises the activity stream shows. Was 60, which a single
/// project crossed on its first day (NUX handover, 55 visible tasks on
/// day one, 3.10.2026): past it, the oldest promises silently dropped off
/// the screen. 200 keeps the stream bounded for a long-running client
/// while a project of this size fits whole. Counts never come from this
/// list - see getPortalProgress below.
export const TIMELINE_TAKE = 200;

/// The activity screen: the same promises as a single stream, newest
/// movement first. Replaces the row-per-time-entry table as the client's
/// view of what happened - the hours are still one tab away, and that is
/// the right distance for them.
export async function getPortalTimeline(actor: User): Promise<{ client: Client; promises: PortalPromise[] }> {
  const { client } = await resolvePortalClient(actor);
  const tasks = await listVisibleTasks(client.id, { take: TIMELINE_TAKE });
  return { client, promises: tasks.map(toPromise) };
}

export type PortalStageCounts = Record<PortalStage, number> & { total: number };

/// How many of the client's promises sit at each stage - ALL of them,
/// never a page of them.
///
/// Separate from getPortalTimeline on purpose. A count taken from a
/// capped list is quietly wrong the day the list fills, and "how far along
/// are we" is exactly the number a client quotes back to us. One query on
/// two narrow columns, the same visibility filter as everything else the
/// portal shows (listVisibleTasks), and the same stage rule (stageOf).
export async function getPortalProgress(actor: User): Promise<PortalStageCounts> {
  const { client } = await resolvePortalClient(actor);
  const rows = await prisma.task.findMany({
    where: {
      clientId: client.id,
      deletedAt: null,
      ...TOP_LEVEL_ONLY,
      clientVisible: true,
      status: { not: "ARCHIVED" },
    },
    select: { status: true, blockedOn: true },
  });
  const counts: PortalStageCounts = { total: rows.length, RECEIVED: 0, IN_PROGRESS: 0, WAITING_ON_CLIENT: 0, DONE: 0 };
  for (const row of rows) counts[stageOf(row)] += 1;
  return counts;
}

export interface PortalTaskReport {
  from: Date;
  to: Date;
  /// Everything not finished, as of now: waiting on the client first, then ours.
  open: PortalPromise[];
  /// Finished inside the month on screen, newest first.
  closed: PortalPromise[];
  waitingOnClient: number;
}

/// 11.11.2026 (Hadas's portal review): the "משימות" tab of the hours screen,
/// in place of the monthly report. How many of the client's tasks closed in
/// a month, how many are still open, and the tasks themselves.
///
/// The same visible set and stage rule as every other portal screen
/// (listVisibleTasks, stageOf), so the counts here and on the home screen
/// never disagree. "Closed in the month" is by completedAt, the same date
/// the row shows (PortalPromise.movedAt); "open" is always as of today,
/// whichever month is on screen, because an open task has no month.
export async function getPortalTaskReport(actor: User, monthStart?: Date): Promise<PortalTaskReport> {
  const { client } = await resolvePortalClient(actor);
  const from = startOfMonth(monthStart ?? new Date());
  const to = endOfMonth(from);
  const promises = (await listVisibleTasks(client.id)).map(toPromise);

  const rank = (p: PortalPromise) => (p.stage === "WAITING_ON_CLIENT" ? 0 : 1);
  const open = promises.filter((p) => p.stage !== "DONE").sort((a, b) => rank(a) - rank(b));
  const closed = promises
    .filter((p) => p.stage === "DONE" && p.movedAt >= from && p.movedAt < to)
    .sort((a, b) => b.movedAt.getTime() - a.movedAt.getTime());

  return { from, to, open, closed, waitingOnClient: open.filter((p) => p.stage === "WAITING_ON_CLIENT").length };
}
