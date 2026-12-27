// One screen for everything waiting on a person's approval, "אישורים"
// (Ariel, 20.10.2026). Until then there were eight kinds of manual
// approval in six places: proposals to the client file on their own
// screen, rules and exceptions and procedures inside each client's page,
// tasks behind a filter on the tasks screen, a task's plan inside the
// task, the monthly summary inside the client, the extraction guide on its
// own page. Finding out what was waiting meant opening every client.
//
// Pure: the page that lists, the nav that counts and the morning email
// all read one definition of what a tab is, what it holds and in what
// order. The rows are read in lib/app-domain/approvals.ts.

import type { MessageKeys, NestedKeyOf } from "next-intl";
import type he from "@/messages/he.json";
import type { ApprovalPreview, PreviewCheck } from "@/lib/approvals-preview";
import type { BlockDiff } from "@/lib/agents/diff";
import type { VersionProblem } from "@/lib/agents/model";
import type { NextStepText, StepOp } from "@/lib/next-steps";
import type { ProcessStep } from "@/lib/process-rules";

/// 22.10.2026: "process" holds a process's decisions (a date to link,
/// duplicate tasks to close, a review), and "check" what an
/// admin checks (a signed PDF). What used to be "לבדיקה", items not yet
/// confirmed, is no longer a decision of the manager's: it is the file
/// owner's "שאלות ללקוח" (lib/client-questions.ts), which since 1.11.2026
/// live on the client's page, not here.
///
/// "internal" (22.10.2026): items of Ankora's own file, uncertain only
/// because Ankora wrote them. There Ankora is the client, so they are a
/// manager's decision, not a question to a client.
export type ApprovalKind = "task" | "exception" | "rule" | "procedure" | "process" | "internal" | "knowledge" | "plan" | "summary" | "guide" | "agent" | "check";

export type ApprovalTab = "all" | ApprovalKind;

/// The order of the tabs, most urgent first: somebody is stopped on a
/// signature, then an exception has a date, then the file itself.
export const APPROVAL_TABS: { key: ApprovalTab; label: string }[] = [
  { key: "all", label: "הכול" },
  { key: "task", label: "משימות לחתימה" },
  { key: "exception", label: "חריגות" },
  { key: "rule", label: "כללים" },
  { key: "procedure", label: "נהלים" },
  { key: "process", label: "תהליכים" },
  { key: "internal", label: "תיק פנימי" },
  { key: "knowledge", label: "ידע מהחילוץ" },
  { key: "plan", label: "תוכניות משימה" },
  { key: "summary", label: "סיכומים ללקוח" },
  { key: "guide", label: "מדריך חילוץ" },
  { key: "agent", label: "סוכנים" },
  { key: "check", label: "לבדיקה" },
];

/// The label beside each row in "הכול", and its colour.
export const KIND_LABELS: Record<ApprovalKind, string> = {
  task: "משימה",
  exception: "חריגה",
  rule: "כלל",
  procedure: "נוהל",
  process: "תהליך",
  internal: "תיק פנימי",
  knowledge: "ידע",
  plan: "תוכנית",
  summary: "סיכום",
  guide: "מדריך",
  agent: "סוכן",
  check: "לבדיקה",
};

export type KindTone = "error" | "warning" | "accent" | "info" | "success" | "neutral";

export const KIND_TONES: Record<ApprovalKind, KindTone> = {
  task: "error",
  exception: "warning",
  rule: "accent",
  procedure: "info",
  process: "warning",
  internal: "neutral",
  knowledge: "success",
  plan: "info",
  summary: "success",
  guide: "neutral",
  agent: "neutral",
  check: "neutral",
};

/// What a row lets the person do in place. `note` means the reject needs a
/// line of why (an exception, the guide), as on the screens they came from.
export type RowActions = {
  approve: string | null;
  reject: { label: string; note: boolean } | null;
};

export type ApprovalItem = {
  kind: ApprovalKind;
  /// The id the decision acts on: a task, an exception, a rule, a process,
  /// a summary, a guide version. A knowledge row is a batch. A process
  /// decision is "<processId>:<step>".
  id: string;
  /// A procedure and a plan are decided by version.
  version?: number;
  /// A procedure: the lessons still open on its process. Approving asks
  /// which of them went into this version (19.11.2026).
  openLessons?: { id: string; body: string; version: number | null }[];
  clientId: string | null;
  clientName: string | null;
  title: string;
  detail?: string | null;
  /// Since when it has waited.
  since: Date;
  /// Who asked, when that is known.
  by?: string | null;
  /// The item where it lives, for the context.
  href: string;
  actions: RowActions;
  /// Why there is no approve button, when there is none on purpose: a rule
  /// that is not yet confirmed with the client.
  blocked?: string | null;
  /// A procedure held back by its checks: each check it fails, in the words
  /// the client's file shows (3.11.2026: the row said only that it fails).
  failing?: string[];
  /// How many it stands for: a knowledge batch counts its proposals.
  weight?: number;
  /// What it says in full, to read before deciding: a procedure's steps
  /// and checks, a rule's whole text, a plan.
  preview?: ApprovalPreview | null;
  /// 22.10.2026: what to do, and why, on every row.
  recommend?: { text: string; why: string | null } | null;
  /// A process decision carried out in one click (lib/next-steps.ts).
  op?: StepOp | null;
  /// A decision whose fix is somewhere else: the button leads there.
  go?: { label: string; href: string } | null;
  /// Stops work until decided: a procedure waiting, a scheduled process
  /// without a date. First in "היום".
  blocking?: boolean;
  /// A date it is tied to: the task's due date, the process's next run.
  deadline?: Date | null;
  /// The row's own words for the screen, as dictionary keys under
  /// approvals.items (ADR 0006). The Hebrew fields above stay as they
  /// were: Claude reads them through list_approvals and decide_approval.
  /// A field without a key here (a process decision's words, which come
  /// from lib/next-steps.ts) is shown as it is.
  screen?: ApprovalScreenText;
  /// A process decision's lines as keys (lib/next-steps.ts), for the
  /// screen to word in the reader's language. `detail`, `recommend`, the
  /// approve label and `go` above keep the Hebrew of the same lines.
  stepText?: NextStepText;
  /// A procedure: what its preview and failing checks are made of, for
  /// the screen to word (approvals/procedure-words.ts). `preview` and
  /// `failing` keep the Hebrew.
  procedureWords?: { steps: ProcessStep[]; systemName: Record<string, string>; checks: PreviewCheck[] };
  /// A client addition: its change and checks, for the screen to word
  /// (ADR 0006). `preview` keeps the Hebrew.
  additionWords?: { changes: BlockDiff[]; problems: VersionProblem[] };
  /// A knowledge batch: false when it waits on someone else (whoever sent
  /// it, the account manager). Out of the count and "היום", on screen
  /// under "של כולם" and with a client chosen (22.10.2026).
  mine?: boolean;
};

// ---------------------------------------------------------------------------
// The screen's words (ADR 0006)
// ---------------------------------------------------------------------------

type ItemMessages = (typeof he)["approvals"]["items"];
/// A key under approvals.items, checked against he.json by tsc.
export type ApprovalItemKey = MessageKeys<ItemMessages, NestedKeyOf<ItemMessages>>;
/// A date in a row's words: "day" is a calendar date stored at UTC
/// midnight (an exception's last day), "month" a summary's month, which
/// begins at Israel's midnight on the 1st. Both decide which day or month
/// it is, so they keep these zones whatever the reader's.
export type ApprovalDate = { date: Date; as: keyof typeof APPROVAL_DATE_FORMATS };
export type ApprovalTextValue = string | number | ApprovalDate | ApprovalText;
export type ApprovalText = { key: ApprovalItemKey; values?: Record<string, ApprovalTextValue> };
export type ApprovalScreenText = {
  title?: ApprovalText;
  detail?: ApprovalText;
  approve?: ApprovalText;
  reject?: ApprovalText;
  recommend?: { text: ApprovalText; why: ApprovalText | null };
  blocked?: ApprovalText;
  go?: ApprovalText;
};

export const APPROVAL_DATE_FORMATS = {
  day: { day: "numeric", month: "numeric", year: "numeric", timeZone: "UTC" },
  month: { month: "long", year: "numeric", timeZone: "Asia/Jerusalem" },
} as const satisfies Record<string, Intl.DateTimeFormatOptions>;

/// Whole days a row has waited, for the screen's "waited" words.
export function waitedDays(since: Date, now: Date): number {
  return Math.floor((now.getTime() - since.getTime()) / 86_400_000);
}

/// What waits on the person: everything but other people's meetings.
export function onlyMine<T extends { mine?: boolean }>(items: T[]): T[] {
  return items.filter((i) => i.mine !== false);
}

/// Oldest first: what has waited longest is what to do first.
export function sortByWaiting<T extends { since: Date; title: string }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => a.since.getTime() - b.since.getTime() || a.title.localeCompare(b.title, "he"));
}

export function forClient<T extends { clientId: string | null }>(rows: T[], clientId: string | null): T[] {
  return clientId ? rows.filter((r) => r.clientId === clientId) : rows;
}

/// How many each tab holds. "הכול" is every decision. A knowledge batch
/// counts as its proposals, the way the review screen always counted.
export function tabCounts(items: ApprovalItem[], knowledgeTotal?: number): Record<ApprovalTab, number> {
  const out = Object.fromEntries(APPROVAL_TABS.map((t) => [t.key, 0])) as Record<ApprovalTab, number>;
  for (const i of items) out[i.kind] += i.weight ?? 1;
  if (knowledgeTotal !== undefined) out.knowledge = knowledgeTotal;
  out.all = (Object.keys(KIND_LABELS) as ApprovalKind[]).reduce((n, k) => n + out[k], 0);
  return out;
}

/// The tabs a person sees: "הכול" always, the rest only while they hold
/// something, plus the one asked for. A person who approves no rules never
/// sees a "כללים" tab with a zero in it. `keep` names tabs shown even at
/// zero: "ידע מהחילוץ" for a manager while a kind or a client is paused
/// from auto-apply, since the lift button is there (17.11.2026).
export function visibleTabs(counts: Record<ApprovalTab, number>, active: ApprovalTab, keep: readonly ApprovalTab[] = []): { key: ApprovalTab; label: string; count: number }[] {
  return APPROVAL_TABS.filter((t) => t.key === "all" || t.key === active || counts[t.key] > 0 || keep.includes(t.key)).map((t) => ({ ...t, count: counts[t.key] }));
}

type Params = Record<string, string | string[] | undefined>;

function one(v: string | string[] | undefined): string | null {
  const s = Array.isArray(v) ? v[0] : v;
  return s && s.trim() ? s.trim() : null;
}

/// `clientId`, the name the review screen always used, and `client` as an
/// alias, so a hand-typed link works too.
export function parseApprovalsParams(params: Params): { tab: ApprovalTab; clientId: string | null } {
  const tab = one(params.tab);
  return {
    tab: APPROVAL_TABS.some((t) => t.key === tab) ? (tab as ApprovalTab) : "all",
    clientId: one(params.clientId) ?? one(params.client),
  };
}

/// Where an old address of the questions goes now: "review" (until
/// 22.10.2026) and "questions" (until 1.11.2026) open the client's page at
/// its questions, or "אישורים" itself when no client is named.
export function questionsRedirect(params: Params): string | null {
  const tab = one(params.tab);
  if (tab !== "review" && tab !== "questions") return null;
  const clientId = one(params.clientId) ?? one(params.client);
  return clientId ? `/app/clients/${encodeURIComponent(clientId)}?tab=file#client-questions` : "/app/approvals";
}

export function approvalsHref(tab: ApprovalTab, clientId: string | null): string {
  const q = new URLSearchParams();
  if (tab !== "all") q.set("tab", tab);
  if (clientId) q.set("clientId", clientId);
  const s = q.toString();
  return s ? `/app/approvals?${s}` : "/app/approvals";
}

/// "לפני 3 ימים", for a row's waiting time.
export function waitedLabel(since: Date, now: Date): string {
  const days = waitedDays(since, now);
  if (days <= 0) return "מהיום";
  if (days === 1) return "מאתמול";
  return `כבר ${days} ימים`;
}

/// The morning email's line, or nothing.
export function approvalsLine(count: number): string | null {
  if (count <= 0) return null;
  return count === 1 ? "דבר אחד מחכה לאישור שלך." : `${count} דברים מחכים לאישור שלך.`;
}

// ---------------------------------------------------------------------------
// The way back to "אישורים" (Ariel, 22.10.2026)
// ---------------------------------------------------------------------------
//
// A row leads to where its item lives: a client's page, a task. Until
// then the way back there was the list that page belongs to ("לקוחות"),
// and the person lost their place in the approvals. The link now carries
// the approvals screen as it was, tab and client, in its own parameter:
// `from` already means the list a client or a task was opened from.

export const APPROVALS_BACK_PARAM = "fromApprovals";
const BACK_KEYS = ["tab", "clientId"] as const;
const MAX_VALUE = 200;

/// The approvals screen's state, as the parameter carries it. "all" for
/// the default view, so the parameter is never empty.
function backValue(tab: ApprovalTab, clientId: string | null): string {
  const q = new URLSearchParams();
  if (tab !== "all") q.set("tab", tab);
  if (clientId) q.set("clientId", clientId);
  return q.toString() || "all";
}

/// `href` with the way back to this approvals view. The hash stays last.
export function withApprovalsBack(href: string, tab: ApprovalTab, clientId: string | null): string {
  if (!href.startsWith("/app/") || href.startsWith("/app/approvals")) return href;
  const hashAt = href.indexOf("#");
  const base = hashAt >= 0 ? href.slice(0, hashAt) : href;
  const hash = hashAt >= 0 ? href.slice(hashAt) : "";
  const sep = base.includes("?") ? "&" : "?";
  return `${base}${sep}${APPROVALS_BACK_PARAM}=${encodeURIComponent(backValue(tab, clientId))}${hash}`;
}

/// The words of the way back come from the dictionary, under "approvals":
/// `title` and tabs.*. A caller passes its translator for "approvals"; one
/// that does not (the unit tests, a screen not yet translated) gets the
/// Hebrew, the same text he.json holds for these keys.
export type ApprovalsBackKey = "title" | `tabs.${ApprovalTab}`;
export type ApprovalsBackWords = (key: ApprovalsBackKey) => string;

const hebrewBack: ApprovalsBackWords = (key) => (key === "title" ? "אישורים" : (APPROVAL_TABS.find((t) => `tabs.${t.key}` === key)?.label ?? ""));

/// The way back, from the parameter: the screen's address and its name,
/// "אישורים · כללים". Null when the page was not opened from there. The
/// value is input: only the screen's own keys survive, and the address is
/// always /app/approvals.
export function approvalsBack(value: string | string[] | null | undefined, t: ApprovalsBackWords = hebrewBack): { href: string; label: string; param: string } | null {
  const raw = Array.isArray(value) ? value[0] : value;
  if (typeof raw !== "string" || !raw || raw.length > MAX_VALUE * 2) return null;
  const input = raw === "all" ? new URLSearchParams() : new URLSearchParams(raw);
  const params: Record<string, string> = {};
  for (const key of BACK_KEYS) {
    const v = input.get(key);
    if (v && v.length <= MAX_VALUE) params[key] = v;
  }
  const { tab, clientId } = parseApprovalsParams(params);
  const screen = t("title");
  return {
    href: approvalsHref(tab, clientId),
    label: tab === "all" ? screen : `${screen} · ${t(`tabs.${tab}`)}`,
    param: `${APPROVALS_BACK_PARAM}=${encodeURIComponent(backValue(tab, clientId))}`,
  };
}

/// The parameter to keep on a link inside the page (a tab change), or "".
export function approvalsBackParam(value: string | string[] | null | undefined): string {
  return approvalsBack(value)?.param ?? "";
}

/// 22.10.2026: the rules of one client that can be approved together, two
/// or more of them, each one confirmed with the client. A rule still to
/// confirm is never in it.
export function bulkRuleGroups(items: ApprovalItem[]): { clientId: string; clientName: string; ids: string[] }[] {
  const by = new Map<string, { clientId: string; clientName: string; ids: string[] }>();
  for (const i of items) {
    if (i.kind !== "rule" || !i.actions.approve || !i.clientId) continue;
    const g = by.get(i.clientId) ?? { clientId: i.clientId, clientName: i.clientName ?? "", ids: [] };
    g.ids.push(i.id);
    by.set(i.clientId, g);
  }
  return [...by.values()].filter((g) => g.ids.length >= 2).sort((a, b) => b.ids.length - a.ids.length || a.clientName.localeCompare(b.clientName, "he"));
}

/// 22.10.2026: whose a meeting's proposals are. They wait on whoever sent
/// them for extraction and on the client's account manager, not on every
/// manager: Grantor's 59 proposals Hadas sent filled Ariel's count. A
/// batch nobody sent, of a client with no account manager, waits on the
/// managers. Anyone on the client may still approve; this decides only
/// whose count and "היום" they are in.
///
/// 27.12.2026: the daily extraction runs as the system account (Ankora
/// Ops, lib/comms/extraction-account.ts), which created almost every
/// batch, so the old rule showed them to nobody but the account manager.
/// Now a batch the system account created has no sender (`bySystem`),
/// and it also waits on whoever is assigned to the client (`assigned`:
/// a user_client_access row of this person on the batch's client). A
/// manager sees every client without such a row, so a manager is not
/// "assigned" unless the row exists, and keeps sender, account manager,
/// or a batch nobody owns.
export type KnowledgeBatchOwner = { createdById: string | null; accountManagerId: string | null; bySystem?: boolean };
export type KnowledgeBatchViewer = { id: string; manager: boolean; assigned?: boolean };

/// The batch's human sender: none when the system account sent it.
export function knowledgeBatchSender(batch: { createdById: string | null; bySystem?: boolean }): string | null {
  return batch.bySystem ? null : batch.createdById;
}

export function knowledgeBatchIsMine(batch: KnowledgeBatchOwner, viewer: KnowledgeBatchViewer): boolean {
  const sender = knowledgeBatchSender(batch);
  if (sender === viewer.id || batch.accountManagerId === viewer.id) return true;
  if (viewer.assigned) return true;
  return viewer.manager && !sender && !batch.accountManagerId;
}
