// Extraction quality (12.12.2026): how often the extraction's proposals are
// right as they come, measured where it can decide something: per kind of
// item, per action and per review level. The manager screen "איכות החילוץ"
// (app/(product)/app/(authenticated)/extraction-quality) and
// get_proposal_stats read the same rules from here.
//
// The unit is a cell: a kind (proposalKindKey: a fact by its own kind,
// anything else by what it is), an action group (CREATE, or CHANGE for
// SUPERSEDE and CONTRADICT) and the review level (HIGH, MEDIUM, LOW). The
// data showed why: HIGH was approved as it came 90% of the time, MEDIUM
// and LOW 74%, so one average over everything hides the cells that could
// enter on their own.
//
// What counts:
//   good         approved, not edited, not "already in the file"
//   denominator  decided by a person, one at a time: not auto-applied
//                (no person decided), not in bulk (a click on many is not
//                a look at each). Rejected and "became a task" count as
//                not good.
//   bar          the bar for entering on its own: a 95% Wilson lower
//                bound of at least 85% (13.12.2026: no minimum number of
//                decisions). "Below" only when the upper bound is under it
//                too; in between there is not enough to say
//                (lib/auto-cells.ts has the rule that moves cells).
//
// Task proposals are not in the cells or the overall share: a task is
// something to do, not to know, and is approved for other reasons (66% as
// is against 90% for HIGH facts). They are reported in a block of their
// own (taskBlock), which stage 2 extends with expiry and follow-through.
//
// An expired task proposal (EXPIRED, lib/proposal-expiry.ts) was decided
// by nobody: it is in no measure here, only counted in the tasks block.
//
// Pure: no database, so the screen, the connector and the tests agree.

import { approvalTier, CONFIDENCE_LEVELS, proposalReviewLevel, type ApprovalTier, type ConfidenceLike, type ProposalActionLike, type ProposalFlag, type ProposalTargetLike } from "@/lib/knowledge-proposals";
import { LIFT_LOWER_BOUND, wilsonLower } from "@/lib/auto-apply";
import { wilsonUpper } from "@/lib/auto-cells";

export { wilsonLower };

export type ActionGroup = "CREATE" | "CHANGE";
export const ACTION_GROUPS: readonly ActionGroup[] = ["CREATE", "CHANGE"] as const;

/// The lower bound a cell needs to pass. 13.12.2026 (Ariel, stage 5): no
/// minimum number of decisions; the bound itself says when there are too
/// few (22 clean decisions give 0.851).
export const QUALITY_BAR = LIFT_LOWER_BOUND;
/// From here to the bar a cell is "near": worth watching.
export const QUALITY_NEAR = 0.8;

export function actionGroup(action: string): ActionGroup {
  return action === "CREATE" ? "CREATE" : "CHANGE";
}

/// A stored level, or null when it is not one.
export function asLevel(v: unknown): ConfidenceLike | null {
  return CONFIDENCE_LEVELS.includes(v as ConfidenceLike) ? (v as ConfidenceLike) : null;
}

/// The review level a proposal arrived with, or, before the snapshot
/// (12.12.2026), the level today's rules give it (`computed`). The quality
/// screen counts a proposal in its cell by this level, and the review
/// queue's level filter (lib/knowledge-review-filters.ts) reads the same
/// one, so a cell's pending count and the queue it links to agree.
export function resolveLevel(
  p: { reviewLevel: string | null; confidence: string | null; flags: unknown; payload: unknown },
  source: { kind: string | null; restriction: string | null } | null | undefined
): { level: ConfidenceLike; computed: boolean } {
  const stored = asLevel(p.reviewLevel);
  if (stored) return { level: stored, computed: false };
  const flags = (Array.isArray(p.flags) ? p.flags : []) as ProposalFlag[];
  const payload = (p.payload ?? {}) as Record<string, unknown>;
  return { level: proposalReviewLevel({ confidence: p.confidence, flags, payload }, source ?? null), computed: true };
}

export function cellKey(c: { kind: string; action: string; level: ConfidenceLike }): string {
  return `${c.kind}|${actionGroup(c.action)}|${c.level}`;
}

/// One proposal as the measure reads it. `kind` is proposalKindKey.
/// `bulk` is whether it was decided together with others (the stored
/// column, or for older ones the audit row); `level` is the stored
/// snapshot, or computed when the proposal predates it.
export type QualityRow = {
  id: string;
  target: string;
  kind: string;
  action: string;
  level: ConfidenceLike;
  /// The level was computed now, not stored when it arrived.
  levelComputed?: boolean;
  state: string;
  edited: boolean;
  attached: boolean;
  resultId?: string | null;
  autoApplied: boolean;
  bulk: boolean;
  /// For an auto-applied proposal: whether it counted as an error
  /// (lib/auto-apply.ts, autoOutcome).
  autoError?: boolean;
};

export const isTaskRow = (r: { target: string }) => r.target === "TASK";
/// Decided by someone or by the server: not pending, and not expired
/// (closed with no decision).
export const isDecided = (r: { state: string }) => r.state !== "PENDING" && r.state !== "EXPIRED";

/// Decided by a person, one at a time: the measure's denominator.
export function decidedIndividually(r: Pick<QualityRow, "state" | "autoApplied" | "bulk">): boolean {
  return isDecided(r) && !r.autoApplied && !r.bulk;
}

/// Right as it came: approved, not edited, not already in the file.
export function isGood(r: Pick<QualityRow, "state" | "edited" | "attached">): boolean {
  return r.state === "APPROVED" && !r.edited && !r.attached;
}

export type CellStatus = "auto" | "passes" | "near" | "below" | "notEnough";

/// Where a cell stands. AUTO today wins: it already enters on its own, and
/// its auto-applied error rate is what to watch. Passes: the lower bound
/// is at the bar. Below: the upper bound is under it. Between the two:
/// near when the lower bound is at QUALITY_NEAR, else not enough data.
export function cellStatus(c: { decided: number; good: number; tier: ApprovalTier }): CellStatus {
  if (c.tier === "AUTO") return "auto";
  if (c.decided === 0) return "notEnough";
  const lb = wilsonLower(c.good, c.decided);
  if (lb >= QUALITY_BAR) return "passes";
  if (wilsonUpper(c.good, c.decided) < QUALITY_BAR) return "below";
  if (lb >= QUALITY_NEAR) return "near";
  return "notEnough";
}

/// The tier a clean proposal of the cell gets today: no flags, nothing
/// sensitive, nothing not to tell, not client-visible. A change is read
/// as an update (SUPERSEDE): a contradiction is always a person's call.
/// `autoCells`: the cells automatic now (lib/auto-cells.ts); absent, the
/// static rule's.
export function cellTier(kind: string, group: ActionGroup, level: ConfidenceLike, autoCells?: ReadonlySet<string>): ApprovalTier {
  const fact = kind.startsWith("FACT.");
  const target = (fact ? "FACT" : kind) as ProposalTargetLike;
  const payload: Record<string, unknown> = fact ? { kind: kind.slice(5) } : {};
  const action: ProposalActionLike = group === "CREATE" ? "CREATE" : "SUPERSEDE";
  return approvalTier({ target, action, flags: [], payload, level, autoCells }).tier;
}

export type QualityCell = {
  key: string;
  kind: string;
  action: ActionGroup;
  level: ConfidenceLike;
  /// Decided by a person, one at a time.
  decided: number;
  good: number;
  /// good / decided, 0 to 1; null with nothing decided.
  share: number | null;
  lowerBound: number | null;
  status: CellStatus;
  tier: ApprovalTier;
  /// Everything in the cell: decided in any way, and pending.
  volume: number;
  pending: number;
  inBulk: number;
  autoApplied: number;
  autoErrors: number;
  /// autoErrors / autoApplied; null with none auto-applied.
  autoErrorRate: number | null;
  /// How many of its proposals have a level computed now, not stored.
  levelComputed: number;
};

const STATUS_ORDER: Record<CellStatus, number> = { passes: 0, near: 1, below: 2, notEnough: 3, auto: 4 };

/// Cells first that could change something: passing but not AUTO, then
/// near, then the rest; within each, the biggest first.
export function sortCells(cells: QualityCell[]): QualityCell[] {
  return [...cells].sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || b.volume - a.volume || a.key.localeCompare(b.key));
}

/// The cells of `rows`, tasks left out. `tierOf` is the tier of a cell
/// today (cellTier unless a test says otherwise).
export function qualityCells(rows: QualityRow[], tierOf: (kind: string, group: ActionGroup, level: ConfidenceLike) => ApprovalTier = cellTier): QualityCell[] {
  const cells = new Map<string, QualityCell>();
  for (const r of rows) {
    if (isTaskRow(r) || r.state === "EXPIRED") continue;
    const key = cellKey(r);
    let c = cells.get(key);
    if (!c) {
      const group = actionGroup(r.action);
      c = {
        key,
        kind: r.kind,
        action: group,
        level: r.level,
        decided: 0,
        good: 0,
        share: null,
        lowerBound: null,
        status: "notEnough",
        tier: tierOf(r.kind, group, r.level),
        volume: 0,
        pending: 0,
        inBulk: 0,
        autoApplied: 0,
        autoErrors: 0,
        autoErrorRate: null,
        levelComputed: 0,
      };
      cells.set(key, c);
    }
    c.volume++;
    if (r.levelComputed) c.levelComputed++;
    if (!isDecided(r)) c.pending++;
    else if (r.autoApplied) {
      c.autoApplied++;
      if (r.autoError) c.autoErrors++;
    } else if (r.bulk) c.inBulk++;
    else {
      c.decided++;
      if (isGood(r)) c.good++;
    }
  }
  for (const c of cells.values()) {
    c.share = c.decided ? c.good / c.decided : null;
    c.lowerBound = c.decided ? wilsonLower(c.good, c.decided) : null;
    c.status = cellStatus(c);
    c.autoErrorRate = c.autoApplied ? c.autoErrors / c.autoApplied : null;
  }
  return sortCells([...cells.values()]);
}

export type ShareCount = { decided: number; good: number; share: number | null; lowerBound: number | null };

function shareOf(rows: QualityRow[]): ShareCount {
  const decided = rows.filter(decidedIndividually);
  const good = decided.filter(isGood).length;
  return { decided: decided.length, good, share: decided.length ? good / decided.length : null, lowerBound: decided.length ? wilsonLower(good, decided.length) : null };
}

/// The overall share, tasks left out, and split: HIGH against the rest.
export function overallQuality(rows: QualityRow[]): { all: ShareCount; high: ShareCount; rest: ShareCount } {
  const kept = rows.filter((r) => !isTaskRow(r));
  return { all: shareOf(kept), high: shareOf(kept.filter((r) => r.level === "HIGH")), rest: shareOf(kept.filter((r) => r.level !== "HIGH")) };
}

// ---------------------------------------------------------------------------
// Outcome of a decision, as the approvers table and the tasks block count it
// ---------------------------------------------------------------------------

export type Outcome = "pending" | "asIs" | "edited" | "alreadyInFile" | "alreadyDone" | "rejected" | "toTask" | "expired";

/// "כבר טופלה" (closeTaskProposalAsHandled) is a task proposal closed as
/// attached with nothing to point at; "כבר בתיק" points at the item.
export function outcomeOf(r: { target: string; state: string; edited: boolean; attached: boolean; resultId?: string | null }): Outcome {
  if (r.state === "PENDING") return "pending";
  if (r.state === "EXPIRED") return "expired";
  if (r.state === "REJECTED") return "rejected";
  if (r.state === "TASK") return "toTask";
  if (r.attached) return r.target === "TASK" && !r.resultId ? "alreadyDone" : "alreadyInFile";
  return r.edited ? "edited" : "asIs";
}

export type OutcomeCounts = Record<Exclude<Outcome, "pending">, number>;
const emptyOutcomes = (): OutcomeCounts => ({ asIs: 0, edited: 0, alreadyInFile: 0, alreadyDone: 0, rejected: 0, toTask: 0, expired: 0 });

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

const HOUR = 3_600_000;
const DAY = 86_400_000;
const round1 = (n: number | null) => (n === null ? null : Math.round(n * 10) / 10);

// ---------------------------------------------------------------------------
// Approvers
// ---------------------------------------------------------------------------

export type ApproverInput = {
  target: string;
  state: string;
  edited: boolean;
  attached: boolean;
  resultId?: string | null;
  autoApplied: boolean;
  bulk: boolean;
  decidedById: string | null;
  createdAt: Date;
  decidedAt: Date | null;
};

export type ApproverStats = {
  /// The person's id (the screen names them; the connector gives a key).
  person: string;
  decisions: number;
  outcomes: OutcomeCounts;
  individually: number;
  inBulk: number;
  medianHoursToDecision: number | null;
  /// "תקין" on an auto-applied item, and "ביטול" of an approved one.
  reviewedOk: number;
  reverts: number;
};

/// Each person's decisions. An auto-applied proposal is left out: its
/// decidedById is whoever sent it, not a person who looked. Their after the
/// fact work on auto-applied items (`reviews`) is counted apart.
export function approverStats(rows: ApproverInput[], reviews: { reviewedOkBy: string[]; revertedBy: string[] } = { reviewedOkBy: [], revertedBy: [] }): ApproverStats[] {
  const by = new Map<string, { s: ApproverStats; hours: number[] }>();
  const of = (person: string) => {
    let e = by.get(person);
    if (!e) {
      e = { s: { person, decisions: 0, outcomes: emptyOutcomes(), individually: 0, inBulk: 0, medianHoursToDecision: null, reviewedOk: 0, reverts: 0 }, hours: [] };
      by.set(person, e);
    }
    return e;
  };
  for (const r of rows) {
    if (r.autoApplied || !r.decidedById || !isDecided(r)) continue;
    const e = of(r.decidedById);
    e.s.decisions++;
    e.s.outcomes[outcomeOf(r) as keyof OutcomeCounts]++;
    if (r.bulk) e.s.inBulk++;
    else e.s.individually++;
    if (r.decidedAt) e.hours.push((r.decidedAt.getTime() - r.createdAt.getTime()) / HOUR);
  }
  for (const p of reviews.reviewedOkBy) of(p).s.reviewedOk++;
  for (const p of reviews.revertedBy) of(p).s.reverts++;
  return [...by.values()]
    .map(({ s, hours }) => ({ ...s, medianHoursToDecision: round1(median(hours)) }))
    .sort((a, b) => b.decisions - a.decisions || b.reviewedOk + b.reverts - (a.reviewedOk + a.reverts) || a.person.localeCompare(b.person));
}

// ---------------------------------------------------------------------------
// Queue
// ---------------------------------------------------------------------------

export type AgeBucket = "d0_7" | "d8_14" | "d15_21" | "over21";
export const AGE_BUCKETS: readonly AgeBucket[] = ["d0_7", "d8_14", "d15_21", "over21"] as const;

export function ageBucket(createdAt: Date, now: Date): AgeBucket {
  const days = Math.floor((now.getTime() - createdAt.getTime()) / DAY);
  if (days <= 7) return "d0_7";
  if (days <= 14) return "d8_14";
  if (days <= 21) return "d15_21";
  return "over21";
}

export const QUEUE_WEEKS = 8;

export type WeekRow = { weekStart: Date; intake: number; humanDecisions: number; autoApplied: number };

/// The last QUEUE_WEEKS weeks, oldest first, each 7 days ending at `now`:
/// what arrived, what a person decided, what entered on its own.
export function weeklyFlow(rows: { createdAt: Date; decidedAt: Date | null; autoApplied: boolean; state: string }[], now: Date, weeks = QUEUE_WEEKS): WeekRow[] {
  const end = now.getTime();
  const out: WeekRow[] = Array.from({ length: weeks }, (_, i) => ({ weekStart: new Date(end - (weeks - i) * 7 * DAY), intake: 0, humanDecisions: 0, autoApplied: 0 }));
  const idx = (d: Date) => {
    const back = Math.floor((end - d.getTime()) / (7 * DAY));
    return back >= 0 && back < weeks ? weeks - 1 - back : -1;
  };
  for (const r of rows) {
    const c = idx(r.createdAt);
    if (c >= 0) out[c].intake++;
    if (r.decidedAt && isDecided(r)) {
      const d = idx(r.decidedAt);
      if (d >= 0) {
        if (r.autoApplied) out[d].autoApplied++;
        else out[d].humanDecisions++;
      }
    }
  }
  return out;
}

export type QueueStats = {
  pending: number;
  byAge: Record<AgeBucket, number>;
  byClient: { clientId: string; pending: number; oldestDays: number }[];
  byLevel: Record<ConfidenceLike, number>;
  weeks: WeekRow[];
};

/// What waits now, and the flow of the last weeks. `pending` are the
/// proposals pending now, tasks included (they wait in the same queue).
export function queueStats(
  pending: { clientId: string; createdAt: Date; level: ConfidenceLike }[],
  flow: Parameters<typeof weeklyFlow>[0],
  now: Date
): QueueStats {
  const byAge: Record<AgeBucket, number> = { d0_7: 0, d8_14: 0, d15_21: 0, over21: 0 };
  const byLevel: Record<ConfidenceLike, number> = { HIGH: 0, MEDIUM: 0, LOW: 0 };
  const clients = new Map<string, { clientId: string; pending: number; oldestDays: number }>();
  for (const p of pending) {
    byAge[ageBucket(p.createdAt, now)]++;
    byLevel[p.level]++;
    const days = Math.floor((now.getTime() - p.createdAt.getTime()) / DAY);
    const c = clients.get(p.clientId) ?? { clientId: p.clientId, pending: 0, oldestDays: 0 };
    c.pending++;
    c.oldestDays = Math.max(c.oldestDays, days);
    clients.set(p.clientId, c);
  }
  return { pending: pending.length, byAge, byClient: [...clients.values()].sort((a, b) => b.pending - a.pending || b.oldestDays - a.oldestDays), byLevel, weeks: weeklyFlow(flow, now) };
}

// ---------------------------------------------------------------------------
// Tasks
// ---------------------------------------------------------------------------

export type TaskBlockBase = {
  total: number;
  pending: number;
  /// Decided, each way. `asIs` and `edited` opened a task as approved;
  /// `toTask` opened one from "make it a task"; `alreadyDone` is "כבר
  /// טופלה" (done already, or part of another task), not a rejection;
  /// `expired` closed with no decision (counted, but not in `decided`).
  outcomes: OutcomeCounts;
  decided: number;
  /// rejected / decided; null with nothing decided. Expired ones are not
  /// decided, so they are in neither side.
  rejectRate: number | null;
  /// How long the pending ones wait.
  pendingByAge: Record<AgeBucket, number>;
  oldestPendingDays: number | null;
  medianPendingDays: number | null;
};

/// The task proposals, apart from the cells. `extra` is merged in as it
/// is: stage 2 adds its expiry and follow-through fields here without
/// changing what is above.
export function taskBlock<E extends Record<string, unknown> = Record<never, never>>(
  rows: { target: string; state: string; edited: boolean; attached: boolean; resultId?: string | null; createdAt: Date }[],
  now: Date,
  extra?: E
): TaskBlockBase & E {
  const tasks = rows.filter(isTaskRow);
  const outcomes = emptyOutcomes();
  const pendingByAge: Record<AgeBucket, number> = { d0_7: 0, d8_14: 0, d15_21: 0, over21: 0 };
  const waiting: number[] = [];
  for (const r of tasks) {
    const o = outcomeOf(r);
    if (o === "pending") {
      pendingByAge[ageBucket(r.createdAt, now)]++;
      waiting.push((now.getTime() - r.createdAt.getTime()) / DAY);
    } else outcomes[o]++;
  }
  const decided = Object.values(outcomes).reduce((a, b) => a + b, 0) - outcomes.expired;
  return {
    total: tasks.length,
    pending: waiting.length,
    outcomes,
    decided,
    rejectRate: decided ? outcomes.rejected / decided : null,
    pendingByAge,
    oldestPendingDays: waiting.length ? Math.floor(Math.max(...waiting)) : null,
    medianPendingDays: round1(median(waiting)),
    ...(extra ?? ({} as E)),
  };
}
