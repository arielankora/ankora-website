// "אישור אוטומטי" (13.12.2026, stage 5 of extraction quality, approved by
// Ariel): one rule, from the data, for whether a cell's clean proposals
// enter a client file on their own. A cell is a kind of proposal
// (proposalKindKey) x new or update (CREATE, or CHANGE for SUPERSEDE and
// CONTRADICT) x review level (HIGH, MEDIUM, LOW): lib/proposal-quality.ts.
//
// The evidence of a cell, over the last EVIDENCE_DAYS:
//   good  a person decided it on its own and approved it as it came (not
//         edited, not "כבר בתיק"); or it entered on its own and a person
//         marked it "תקין".
//   bad   a person decided it on its own and rejected it, edited it, made
//         it a task or found it "כבר בתיק"; or it entered on its own and
//         was taken out again or fixed in the file within 30 days
//         (lib/auto-apply.ts, autoOutcome).
//   Decisions taken together with others are not evidence.
// Each is dated: a person's decision by when it was taken, "תקין" by when
// it was marked, an error by when it happened.
//
// The rule, with Wilson 95% bounds on good / (good + bad):
//   up    a manual cell that may be automatic (cellEligible) whose lower
//         bound is at least AUTO_BAR becomes automatic ("עלה לבד"): every
//         item of it that enters on its own is looked at for 14 days, then
//         the usual 20% sample (lib/auto-apply.ts).
//   down  an automatic cell whose upper bound is below AUTO_BAR (it is
//         below the bar, and enough is known to say so) goes back to a
//         person, with the numbers that sent it.
//   Between the two bounds a cell keeps its state, so it does not flap.
// A kind's pause (3 errors in its last 30 items that entered on their own)
// sends its automatic cells back at once, and those count only evidence
// from then (`evidenceFrom`). A manager may hold a cell either way
// (`override`), and that wins.
//
// Pure: no database. The reads and writes are in lib/app-domain/auto-cells.ts.

import { AUTO_REVIEW_ALL_DAYS, wilsonLower } from "@/lib/auto-apply";
import { NEVER_AUTO_TARGETS, revertibleKind, STATIC_AUTO_CELLS, type ConfidenceLike, type ProposalTargetLike } from "@/lib/knowledge-proposals";

export { STATIC_AUTO_CELLS };

/// The setting stage 3 kept its moved cells in (12.12.2026). Read once by
/// the migration of 13.12.2026, and by a database with no cell rows yet.
export const AUTO_CELLS_KEY = "knowledge.auto_cells";

/// The bar: the Wilson lower bound a cell needs to go up, and the upper
/// bound under which it goes down. 22 clean decisions in a row give 0.851.
export const AUTO_BAR = 0.85;
/// How far back a cell's evidence counts.
export const EVIDENCE_DAYS = 90;
/// "עלו וירדו": the moves of the last days shown on the screen.
export const RECENT_CHANGE_DAYS = 7;

const DAY = 86_400_000;

// ---------------------------------------------------------------------------
// Cells
// ---------------------------------------------------------------------------

/// A cell key read back, or null when it is not one.
export function splitCellKey(key: string): { kind: string; action: "CREATE" | "CHANGE"; level: ConfidenceLike } | null {
  const [kind, action, level, extra] = key.split("|");
  if (!kind || extra !== undefined || (action !== "CREATE" && action !== "CHANGE") || (level !== "HIGH" && level !== "MEDIUM" && level !== "LOW")) return null;
  return { kind, action, level };
}

/// When a cell's trial ends: until then every item of it that entered on
/// its own is looked at.
export function reviewWindowEnd(from: Date): Date {
  return new Date(from.getTime() + AUTO_REVIEW_ALL_DAYS * DAY);
}

/// Whether "ביטול" can take back an approved proposal of this cell's kind
/// and action (a change is read as an update: a contradiction never
/// enters on its own).
export function cellRevertible(kind: string, action: "CREATE" | "CHANGE"): boolean {
  const target = (kind.startsWith("FACT.") ? "FACT" : kind) as ProposalTargetLike;
  if (NEVER_AUTO_TARGETS.includes(target)) return false;
  return revertibleKind(target, action === "CREATE" ? "CREATE" : "SUPERSEDE");
}

/// Whether a cell may be automatic at all: its kind is not one that never
/// is (a task, a domain, a process, a rule), and "ביטול" can take it back.
/// Every review level may be: the level is part of the cell.
export function cellEligible(key: string): boolean {
  const c = splitCellKey(key);
  return !!c && cellRevertible(c.kind, c.action);
}

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

/// STATIC: automatic from the start (the rule of before 13.12.2026).
/// MOVED: a manager moved it on 12.12.2026 (stage 3). RULE: the nightly
/// rule moved it, up or down.
export type CellSource = "STATIC" | "MOVED" | "RULE";
export const CELL_SOURCES: readonly CellSource[] = ["STATIC", "MOVED", "RULE"];

/// FORCE_AUTO: "אוטומטי גם מתחת לרף". FORCE_MANUAL: "להשאיר ידני תמיד".
export type CellOverride = "FORCE_AUTO" | "FORCE_MANUAL";
export const CELL_OVERRIDES: readonly CellOverride[] = ["FORCE_AUTO", "FORCE_MANUAL"];

/// Why a cell went back to a person, with its numbers.
///   belowBar   `bad` of its last `total` were rejected or fixed: its
///              upper bound was below the bar.
///   kindPause  its kind's pause: `errors` of the last `counted` items of
///              the kind that entered on their own were taken out or fixed.
///   notEligible "ביטול" cannot take its kind back.
///   manager    a manager sent it back (stage 3, before the rule).
export type ManualReason =
  | { code: "belowBar"; bad: number; total: number }
  | { code: "kindPause"; errors: number; counted: number }
  | { code: "notEligible" }
  | { code: "manager" };

export function readManualReason(v: unknown): ManualReason | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const r = v as Record<string, unknown>;
  const n = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x : 0);
  if (r.code === "belowBar") return { code: "belowBar", bad: n(r.bad), total: n(r.total) };
  if (r.code === "kindPause") return { code: "kindPause", errors: n(r.errors), counted: n(r.counted) };
  if (r.code === "notEligible") return { code: "notEligible" };
  if (r.code === "manager") return { code: "manager" };
  return null;
}

/// A ManualReason in Hebrew, for the audit row and for Claude.
export function manualReasonText(r: ManualReason): string {
  switch (r.code) {
    case "belowBar":
      return `${r.bad} מתוך ${r.total} נדחו או נערכו`;
    case "kindPause":
      return `${r.errors} טעויות מתוך ${r.counted} הפריטים האחרונים מהסוג שנכנסו לבד`;
    case "notEligible":
      return "אין דרך לבטל, לכן תמיד אדם";
    case "manager":
      return "מנהל החזיר לאישור ידני";
  }
}

export type CellState = {
  key: string;
  auto: boolean;
  source: CellSource;
  since: Date;
  trialFrom: Date | null;
  reason: ManualReason | null;
  evidenceFrom: Date | null;
  override: CellOverride | null;
  overrideById: string | null;
  overrideAt: Date | null;
};

/// A manual cell with no row yet.
export function manualCell(key: string): CellState {
  return { key, auto: false, source: "RULE", since: new Date(0), trialFrom: null, reason: null, evidenceFrom: null, override: null, overrideById: null, overrideAt: null };
}

/// The starting state, when nothing is stored: the static rule's cells,
/// and the cells stage 3 moved and kept in force.
export function defaultCells(moved: { key: string; promotedAt: Date }[], now: Date): CellState[] {
  const out = new Map<string, CellState>();
  for (const key of STATIC_AUTO_CELLS) out.set(key, { ...manualCell(key), auto: true, source: "STATIC", since: now });
  for (const m of moved) if (!out.has(m.key) && splitCellKey(m.key)) out.set(m.key, { ...manualCell(m.key), auto: true, source: "MOVED", since: m.promotedAt, trialFrom: m.promotedAt });
  return [...out.values()];
}

/// Whether the cell's clean proposals enter on their own now: a manager's
/// hold wins, and a cell that may not be automatic never is.
export function effectiveAuto(s: Pick<CellState, "key" | "auto" | "override">): boolean {
  if (!cellEligible(s.key)) return false;
  if (s.override === "FORCE_AUTO") return true;
  if (s.override === "FORCE_MANUAL") return false;
  return s.auto;
}

/// The keys of the cells automatic now (TierInput.autoCells).
export function automaticKeys(cells: CellState[]): Set<string> {
  return new Set(cells.filter(effectiveAuto).map((c) => c.key));
}

/// Until when a cell that is automatic now is in its trial (every item
/// looked at), or null: the static cells have none.
export function trialUntil(s: Pick<CellState, "key" | "auto" | "override" | "trialFrom">, now: Date): Date | null {
  if (!effectiveAuto(s) || !s.trialFrom) return null;
  const end = reviewWindowEnd(s.trialFrom);
  return end.getTime() > now.getTime() ? end : null;
}

// ---------------------------------------------------------------------------
// Evidence
// ---------------------------------------------------------------------------

/// One proposal as the evidence reads it. `kind` is proposalKindKey;
/// `autoErrorAt` when an auto-applied one counted as an error.
export type EvidenceRow = {
  target: string;
  kind: string;
  action: string;
  level: ConfidenceLike;
  state: string;
  edited: boolean;
  attached: boolean;
  autoApplied: boolean;
  bulk: boolean;
  decidedAt: Date | null;
  autoReviewedAt: Date | null;
  autoErrorAt: Date | null;
};

export type EvidenceEvent = { cell: string; good: boolean; at: Date };

const cellOf = (r: { kind: string; action: string; level: ConfidenceLike }) => `${r.kind}|${r.action === "CREATE" ? "CREATE" : "CHANGE"}|${r.level}`;

/// The evidence of each proposal, if any, dated. A task is in no cell.
export function evidenceEvents(rows: EvidenceRow[]): EvidenceEvent[] {
  const out: EvidenceEvent[] = [];
  for (const r of rows) {
    if (r.target === "TASK") continue;
    const cell = cellOf(r);
    if (r.autoApplied) {
      if (r.autoErrorAt) out.push({ cell, good: false, at: r.autoErrorAt });
      else if (r.autoReviewedAt) out.push({ cell, good: true, at: r.autoReviewedAt });
      continue;
    }
    if (r.state === "PENDING" || r.state === "EXPIRED" || !r.decidedAt || r.bulk) continue;
    out.push({ cell, good: r.state === "APPROVED" && !r.edited && !r.attached, at: r.decidedAt });
  }
  return out;
}

/// The Wilson upper bound (95%): the most the share can be, by what is
/// known. With nothing known, 1.
export function wilsonUpper(good: number, total: number): number {
  if (total <= 0) return 1;
  const z = 1.96;
  const p = good / total;
  const d = 1 + (z * z) / total;
  const centre = p + (z * z) / (2 * total);
  const margin = z * Math.sqrt((p * (1 - p)) / total + (z * z) / (4 * total * total));
  return Math.min(1, (centre + margin) / d);
}

export type CellEvidence = { good: number; bad: number; lowerBound: number; upperBound: number };

export function evidenceOf(good: number, bad: number): CellEvidence {
  return { good, bad, lowerBound: wilsonLower(good, good + bad), upperBound: wilsonUpper(good, good + bad) };
}

/// A cell's evidence at `now`: the last EVIDENCE_DAYS, and from `from` on
/// when given (after a kind's pause).
export function cellEvidence(events: EvidenceEvent[], cell: string, now: Date, from: Date | null = null): CellEvidence {
  const start = Math.max(now.getTime() - EVIDENCE_DAYS * DAY, from ? from.getTime() : -Infinity);
  let good = 0;
  let bad = 0;
  for (const e of events) {
    if (e.cell !== cell) continue;
    const t = e.at.getTime();
    if (t < start || t > now.getTime()) continue;
    if (e.good) good++;
    else bad++;
  }
  return evidenceOf(good, bad);
}

/// The fewest clean decisions more that would take the cell's lower
/// bound to the bar; 0 when it is there. Null past `cap`.
export function cleanNeeded(good: number, bad: number, cap = 1000): number | null {
  for (let k = 0; k <= cap; k++) if (wilsonLower(good + k, good + bad + k) >= AUTO_BAR) return k;
  return null;
}

// ---------------------------------------------------------------------------
// The rule
// ---------------------------------------------------------------------------

export type CellDecision = { change: "PROMOTE" } | { change: "DEMOTE"; reason: ManualReason } | null;

/// What the rule does to a cell now. A manager's hold: nothing. A cell
/// that may not be automatic goes down if it is up. Otherwise up at a
/// lower bound at the bar, down at an upper bound below it, and nothing
/// in between.
export function decideCell(state: Pick<CellState, "key" | "auto" | "override">, ev: CellEvidence): CellDecision {
  if (state.override) return null;
  if (!cellEligible(state.key)) return state.auto ? { change: "DEMOTE", reason: { code: "notEligible" } } : null;
  const total = ev.good + ev.bad;
  if (state.auto) return total > 0 && ev.upperBound < AUTO_BAR ? { change: "DEMOTE", reason: { code: "belowBar", bad: ev.bad, total } } : null;
  return total > 0 && ev.lowerBound >= AUTO_BAR ? { change: "PROMOTE" } : null;
}

// ---------------------------------------------------------------------------
// The screen's three groups
// ---------------------------------------------------------------------------

/// auto: "נכנס לבד". onTheWay: "בדרך לאוטומטי" (may go up, and is not
/// known to be below the bar). manual: "נשאר ידני", with why.
export type CellGroup = "auto" | "onTheWay" | "manual";

export type ManualWhy = ManualReason | { code: "forcedManual" };

export function cellGroup(state: CellState, ev: CellEvidence): { group: CellGroup; why: ManualWhy | null } {
  if (effectiveAuto(state)) return { group: "auto", why: null };
  if (!cellEligible(state.key)) return { group: "manual", why: { code: "notEligible" } };
  if (state.override === "FORCE_MANUAL") return { group: "manual", why: { code: "forcedManual" } };
  if (state.reason?.code === "kindPause") return { group: "manual", why: state.reason };
  if (ev.good + ev.bad > 0 && ev.upperBound < AUTO_BAR) return { group: "manual", why: { code: "belowBar", bad: ev.bad, total: ev.good + ev.bad } };
  return { group: "onTheWay", why: null };
}

// ---------------------------------------------------------------------------
// History
// ---------------------------------------------------------------------------

export type CellChange = { key: string; change: "PROMOTE" | "DEMOTE"; at: Date };

/// Each stretch a cell was automatic by a move (not the static start),
/// from its moves in order: what the 14 days of full review count from
/// (lib/auto-apply.ts, promotedFirstDays).
export function trialStretches(changes: CellChange[]): { key: string; promotedAt: Date; demotedAt: Date | null }[] {
  const out: { key: string; promotedAt: Date; demotedAt: Date | null }[] = [];
  const open = new Map<string, { key: string; promotedAt: Date; demotedAt: Date | null }>();
  for (const c of [...changes].sort((a, b) => a.at.getTime() - b.at.getTime())) {
    if (c.change === "PROMOTE") {
      if (open.has(c.key)) continue;
      const s = { key: c.key, promotedAt: c.at, demotedAt: null };
      open.set(c.key, s);
      out.push(s);
    } else {
      const s = open.get(c.key);
      if (s) {
        s.demotedAt = c.at;
        open.delete(c.key);
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Stage 3's setting, read once
// ---------------------------------------------------------------------------

/// The moved cells in force in stage 3's setting (`{ cells: [...] }`).
export function legacyMovedCells(value: unknown): { key: string; promotedAt: Date }[] {
  const v = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  const cells = Array.isArray(v.cells) ? v.cells : [];
  return cells.flatMap((c) => {
    if (!c || typeof c !== "object") return [];
    const r = c as Record<string, unknown>;
    const at = typeof r.promotedAt === "string" ? new Date(r.promotedAt) : null;
    if (typeof r.key !== "string" || !splitCellKey(r.key) || !at || Number.isNaN(at.getTime()) || r.demotedAt) return [];
    return [{ key: r.key, promotedAt: at }];
  });
}
