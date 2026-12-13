import "server-only";
import type { User } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { canManageClients, ForbiddenError } from "@/lib/app-auth/permissions";
import { recordAudit } from "@/lib/app-auth/audit";
import { DomainError } from "@/lib/domain-error";
import {
  AUTO_BAR,
  cellEligible,
  cellEvidence,
  cellGroup,
  cleanNeeded,
  decideCell,
  effectiveAuto,
  evidenceEvents,
  EVIDENCE_DAYS,
  manualCell,
  manualReasonText,
  RECENT_CHANGE_DAYS,
  readManualReason,
  splitCellKey,
  trialUntil,
  type CellEvidence,
  type CellGroup,
  type CellOverride,
  type CellState,
  type EvidenceEvent,
  type ManualReason,
  type ManualWhy,
} from "@/lib/auto-cells";
import { cellLabel, cellStates, demoteKindCells, ensureCellRows, moveCell, stateOf } from "@/lib/app-domain/auto-cells";
import { loadQualityRows, type LoadedQualityRow } from "@/lib/app-domain/extraction-quality";
import { cellKey } from "@/lib/proposal-quality";
import { ERROR_WINDOW_DAYS, type AutoErrorSummary } from "@/lib/auto-apply";
import { pauseBreakdown } from "@/lib/app-domain/auto-apply";

// "אישור אוטומטי" (13.12.2026, stage 5 of extraction quality): the rule that
// moves cells up and down from their own numbers (lib/auto-cells.ts), run
// every night by /api/cron/auto-cells and again after a manager's hold or
// a change of pauses; the manager's hold itself; and what the screen and
// get_proposal_stats read about every cell.
//
// The evidence leaves out the clients marked "בלי AI": nothing of theirs
// enters on its own, and the numbers Claude reads are the rule's numbers.

const DAY = 86_400_000;

/// The proposals the evidence and the screen read: decided, reviewed or
/// arrived in the last EVIDENCE_DAYS (an auto-applied one up to
/// ERROR_WINDOW_DAYS before, since its error may fall inside), and what
/// waits now. Tasks are in no cell.
async function loadCellRows(now: Date): Promise<LoadedQualityRow[]> {
  const from = new Date(now.getTime() - EVIDENCE_DAYS * DAY);
  const fromAuto = new Date(from.getTime() - ERROR_WINDOW_DAYS * DAY);
  return loadQualityRows(
    {
      target: { not: "TASK" },
      batch: { client: { aiExcluded: false } },
      OR: [{ state: "PENDING" }, { createdAt: { gte: from } }, { decidedAt: { gte: fromAuto } }, { autoReviewedAt: { gte: from } }],
    },
    { autoErrors: true }
  );
}

export type CellView = {
  key: string;
  kind: string;
  action: "CREATE" | "CHANGE";
  level: "HIGH" | "MEDIUM" | "LOW";
  /// Clean proposals of it enter on their own now.
  auto: boolean;
  group: CellGroup;
  /// Why it stays with a person (group "manual"), or null.
  why: ManualWhy | null;
  source: CellState["source"];
  since: Date | null;
  /// Until when every item of it that enters is looked at; null when not
  /// in a trial.
  trialUntil: Date | null;
  override: CellOverride | null;
  eligible: boolean;
  /// The rule's numbers (the last 90 days, from `evidenceFrom` after a
  /// kind's pause).
  evidence: CellEvidence;
  evidenceFrom: Date | null;
  /// Clean decisions more that would take it up; 0 when it is there.
  cleanNeeded: number | null;
  /// In the last 90 days: arrived, entered on their own, and of those
  /// counted as errors.
  arrived: number;
  autoApplied: number;
  autoErrors: number;
  /// Arrived per week, over the last four weeks.
  weekly: number;
  pending: number;
  inQueue: number;
};

export type CellChangeView = { key: string; change: "PROMOTE" | "DEMOTE"; by: string; at: Date; reason: ManualReason | null; detail: Record<string, unknown> };

function viewOf(state: CellState, ev: CellEvidence, rows: LoadedQualityRow[], now: Date): CellView {
  const c = splitCellKey(state.key)!;
  const g = cellGroup(state, ev);
  const from90 = now.getTime() - EVIDENCE_DAYS * DAY;
  const from28 = now.getTime() - 28 * DAY;
  let arrived = 0;
  let recent = 0;
  let autoApplied = 0;
  let autoErrors = 0;
  let pending = 0;
  let inQueue = 0;
  for (const r of rows) {
    if (r.createdAt.getTime() >= from90) arrived++;
    if (r.createdAt.getTime() >= from28) recent++;
    if (r.autoApplied && r.decidedAt && r.decidedAt.getTime() >= from90) {
      autoApplied++;
      if (r.autoErrorAt) autoErrors++;
    }
    if (r.state === "PENDING") {
      pending++;
      if (r.inQueue) inQueue++;
    }
  }
  const total = ev.good + ev.bad;
  return {
    key: state.key,
    kind: c.kind,
    action: c.action,
    level: c.level,
    auto: effectiveAuto(state),
    group: g.group,
    why: g.why,
    source: state.source,
    since: state.since.getTime() > 0 ? state.since : null,
    trialUntil: trialUntil(state, now),
    override: state.override,
    eligible: cellEligible(state.key),
    evidence: ev,
    evidenceFrom: state.evidenceFrom,
    cleanNeeded: g.group === "auto" ? null : total > 0 && ev.lowerBound >= AUTO_BAR ? 0 : cleanNeeded(ev.good, ev.bad),
    arrived,
    autoApplied,
    autoErrors,
    weekly: Math.round((recent / 4) * 10) / 10,
    pending,
    inQueue,
  };
}

/// Every cell with a state or a proposal in the last 90 days, with its
/// numbers, and the moves of the last days. What the screen and
/// get_proposal_stats read.
export async function cellOverview(now = new Date()): Promise<{ cells: CellView[]; changes: CellChangeView[]; rows: LoadedQualityRow[] }> {
  const [states, rows, changes] = await Promise.all([
    cellStates(now),
    loadCellRows(now),
    prisma.autoCellChange.findMany({ where: { at: { gte: new Date(now.getTime() - RECENT_CHANGE_DAYS * DAY) }, by: { not: "MIGRATION" } }, orderBy: { at: "desc" } }),
  ]);
  const events = evidenceEvents(rows);
  const byCell = new Map<string, LoadedQualityRow[]>();
  for (const r of rows) {
    if (r.target === "TASK") continue;
    const k = cellKey(r);
    byCell.set(k, [...(byCell.get(k) ?? []), r]);
  }
  const stateOfKey = new Map(states.map((s) => [s.key, s]));
  const keys = new Set([...states.map((s) => s.key), ...byCell.keys()]);
  const cells: CellView[] = [];
  for (const key of keys) {
    if (!splitCellKey(key)) continue;
    const state = stateOfKey.get(key) ?? manualCell(key);
    cells.push(viewOf(state, cellEvidence(events, key, now, state.evidenceFrom), byCell.get(key) ?? [], now));
  }
  cells.sort((a, b) => a.key.localeCompare(b.key));
  return {
    cells,
    changes: changes.map((c) => {
      const detail = (c.detail && typeof c.detail === "object" && !Array.isArray(c.detail) ? c.detail : {}) as Record<string, unknown>;
      return { key: c.key, change: c.change === "PROMOTE" ? "PROMOTE" : "DEMOTE", by: c.by, at: c.at, reason: readManualReason(detail.reason), detail };
    }),
    rows,
  };
}

export type RecomputeResult = { promoted: string[]; demoted: string[]; kindPauses: number; checked: number };

/// The rule, over every cell: open kind pauses become their cells' moves
/// first, then each cell goes up, down or stays (lib/auto-cells.ts,
/// decideCell), with its history and an audit row for each move.
export async function recomputeAutoCells(now = new Date()): Promise<RecomputeResult> {
  await ensureCellRows(now);
  const openKind = await prisma.autoApplyPause.findMany({ where: { scope: "KIND", liftedAt: null }, orderBy: { createdAt: "asc" } });
  const demoted: string[] = [];
  for (const p of openKind) demoted.push(...(await demoteKindCells(p)));
  const [rows, stored] = await Promise.all([loadCellRows(now), prisma.autoCell.findMany()]);
  const events: EvidenceEvent[] = evidenceEvents(rows);
  const states = new Map(stored.map((r) => [r.key, stateOf(r)]));
  const keys = new Set([...states.keys(), ...events.map((e) => e.cell)]);
  const promoted: string[] = [];
  for (const key of keys) {
    if (!splitCellKey(key)) continue;
    const state = states.get(key) ?? manualCell(key);
    const ev = cellEvidence(events, key, now, state.evidenceFrom);
    const d = decideCell(state, ev);
    if (!d) continue;
    const detail = { good: ev.good, bad: ev.bad, lowerBound: round3(ev.lowerBound), upperBound: round3(ev.upperBound) };
    const moved = await moveCell(key, d.change === "PROMOTE" ? { auto: true, reason: null } : { auto: false, reason: d.reason }, {
      by: "RULE",
      actorId: null,
      at: now,
      wasAuto: states.has(key) ? state.auto : null,
      detail,
    });
    if (moved) (d.change === "PROMOTE" ? promoted : demoted).push(key);
  }
  return { promoted, demoted, kindPauses: openKind.length, checked: keys.size };
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/// A manager holds a cell: "להשאיר ידני תמיד" (FORCE_MANUAL), "אוטומטי גם
/// מתחת לרף" (FORCE_AUTO), or back to the rule (null). Screen only: which
/// proposals enter a client file with no person is a manager's decision,
/// not Claude's. The rule runs again right after.
export async function setCellOverride(actor: User, key: string, override: CellOverride | null): Promise<CellState> {
  if (!canManageClients(actor.role)) throw new ForbiddenError("רק מנהל קובע איך משבצת נכנסת.");
  if (!splitCellKey(key)) throw new DomainError("autoCells.unknownCell", "המשבצת לא מוכרת.");
  if (override === "FORCE_AUTO" && !cellEligible(key)) {
    throw new DomainError("autoCells.notEligible", "אין ביטול לסוג הזה: פריט שנכנס בטעות לא יוצא מהתיק בלחיצה, אז הוא לא נכנס בלי אדם.");
  }
  const now = new Date();
  await ensureCellRows(now);
  const row = await prisma.autoCell.findUnique({ where: { key } });
  const before = row ? stateOf(row) : manualCell(key);
  if (before.override === override) throw new DomainError("autoCells.sameOverride", "המשבצת כבר מוגדרת כך.");
  const after: CellState = { ...before, override };
  const wasAuto = effectiveAuto(before);
  const isAuto = effectiveAuto(after);
  const data = {
    override,
    overrideById: override ? actor.id : null,
    overrideAt: override ? now : null,
    ...(isAuto && !wasAuto ? { trialFrom: now } : {}),
  };
  await prisma.autoCell.upsert({ where: { key }, create: { key, auto: false, source: "RULE", since: now, ...data }, update: data });
  if (wasAuto !== isAuto) {
    await prisma.autoCellChange.create({ data: { key, change: isAuto ? "PROMOTE" : "DEMOTE", by: "MANAGER", actorId: actor.id, at: now, detail: { override } } });
  }
  await recordAudit({
    actorId: actor.id,
    action: "knowledge.auto_cell_override",
    entityType: "AutoCell",
    entityId: key,
    before: { cell: key, override: before.override, auto: wasAuto },
    after: { cell: key, label: cellLabel(key), override, auto: isAuto },
  });
  await recomputeAutoCells(now);
  const saved = await prisma.autoCell.findUniqueOrThrow({ where: { key } });
  return stateOf(saved);
}

/// A ManualWhy in Hebrew, for Claude.
export function manualWhyText(w: ManualWhy): string {
  return w.code === "forcedManual" ? "ידני לפי החלטה של מנהל" : manualReasonText(w);
}

export type KindDemotion = {
  pauseId: string | null;
  /// The pause's kind key (lib/knowledge-review-filters.ts, autoPauseKey).
  pauseKey: string | null;
  at: Date;
  errors: number;
  counted: number;
  cells: CellView[];
  /// The fields fixed most often in the errors that caused it.
  breakdown: AutoErrorSummary | null;
};

/// The cells a kind's pause sent back that are still with a person, by
/// the pause, with what its errors were.
export async function kindDemotions(cells: CellView[]): Promise<KindDemotion[]> {
  const demoted = cells.filter((c) => c.why?.code === "kindPause");
  if (demoted.length === 0) return [];
  const changes = await prisma.autoCellChange.findMany({ where: { key: { in: demoted.map((c) => c.key) }, by: "KIND_PAUSE" }, orderBy: { at: "desc" } });
  const latest = new Map<string, (typeof changes)[number]>();
  for (const c of changes) if (!latest.has(c.key)) latest.set(c.key, c);
  const groups = new Map<string, KindDemotion>();
  for (const cell of demoted) {
    const ch = latest.get(cell.key);
    const detail = (ch?.detail ?? {}) as Record<string, unknown>;
    const pauseId = typeof detail.pauseId === "string" ? detail.pauseId : null;
    const id = pauseId ?? `cell:${cell.key}`;
    const why = cell.why as { code: "kindPause"; errors: number; counted: number };
    const g = groups.get(id) ?? { pauseId, pauseKey: typeof detail.pauseKey === "string" ? detail.pauseKey : null, at: cell.evidenceFrom ?? ch?.at ?? new Date(0), errors: why.errors, counted: why.counted, cells: [], breakdown: null };
    g.cells.push(cell);
    groups.set(id, g);
  }
  const ids = [...groups.values()].flatMap((g) => (g.pauseId ? [g.pauseId] : []));
  const pauses = ids.length ? await prisma.autoApplyPause.findMany({ where: { id: { in: ids } } }) : [];
  for (const g of groups.values()) {
    const p = pauses.find((x) => x.id === g.pauseId);
    if (p) g.breakdown = await pauseBreakdown(p);
  }
  return [...groups.values()].sort((a, b) => b.at.getTime() - a.at.getTime());
}
