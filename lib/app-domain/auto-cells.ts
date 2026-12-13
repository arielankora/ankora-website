import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { recordAudit } from "@/lib/app-auth/audit";
import {
  AUTO_CELLS_KEY,
  automaticKeys,
  defaultCells,
  effectiveAuto,
  legacyMovedCells,
  readManualReason,
  splitCellKey,
  trialStretches,
  type CellOverride,
  type CellSource,
  type CellState,
  type ManualReason,
} from "@/lib/auto-cells";
import { proposalKindLabel, splitPauseKey } from "@/lib/knowledge-review-filters";
import { KIND_WINDOW } from "@/lib/auto-apply";

// "אישור אוטומטי" (13.12.2026, stage 5): the state of each cell, read from
// the table auto_cells (rules in lib/auto-cells.ts). Every reader of a
// proposal's tier that decides something passes automaticCellKeys() into
// it (lib/knowledge-proposals.ts, TierInput.autoCells): auto-apply on
// arrival, the snapshot on arrival, approving together, the review
// screen, list_approvals and get_proposal_stats. The nightly rule and a
// manager's hold are in lib/app-domain/auto-center.ts; a kind's pause
// sends its cells back here (demoteKindCells), at once.
//
// A database with no rows (a fresh test database; production is seeded
// by the migration of 13.12.2026) reads as the starting state: the static
// rule's cells and the cells stage 3 moved.

const SOURCES = new Set<CellSource>(["STATIC", "MOVED", "RULE"]);
const OVERRIDES = new Set<CellOverride>(["FORCE_AUTO", "FORCE_MANUAL"]);

type Row = Prisma.AutoCellGetPayload<object>;

export function stateOf(r: Row): CellState {
  return {
    key: r.key,
    auto: r.auto,
    source: SOURCES.has(r.source as CellSource) ? (r.source as CellSource) : "RULE",
    since: r.since,
    trialFrom: r.trialFrom,
    reason: readManualReason(r.reason),
    evidenceFrom: r.evidenceFrom,
    override: OVERRIDES.has(r.override as CellOverride) ? (r.override as CellOverride) : null,
    overrideById: r.overrideById,
    overrideAt: r.overrideAt,
  };
}

async function legacyMoved(): Promise<{ key: string; promotedAt: Date }[]> {
  const row = await prisma.appSetting.findUnique({ where: { key: AUTO_CELLS_KEY } });
  return row ? legacyMovedCells(row.value) : [];
}

/// Every cell with a state, or the starting state when none is stored.
export async function cellStates(now = new Date()): Promise<CellState[]> {
  const rows = await prisma.autoCell.findMany({ orderBy: { key: "asc" } });
  if (rows.length) return rows.map(stateOf);
  return defaultCells(await legacyMoved(), now);
}

/// Writes the starting state when nothing is stored yet, so the rule and
/// a manager's hold have rows to change. Production has them from the
/// migration.
export async function ensureCellRows(now = new Date()): Promise<void> {
  if ((await prisma.autoCell.count()) > 0) return;
  const cells = defaultCells(await legacyMoved(), now);
  await prisma.autoCell.createMany({
    data: cells.map((c) => ({ key: c.key, auto: c.auto, source: c.source, since: c.since, trialFrom: c.trialFrom })),
    skipDuplicates: true,
  });
  const moved = cells.filter((c) => c.source === "MOVED");
  if (moved.length && (await prisma.autoCellChange.count()) === 0) {
    await prisma.autoCellChange.createMany({ data: moved.map((c) => ({ key: c.key, change: "PROMOTE", by: "MIGRATION", at: c.since, detail: { source: "MOVED" } })) });
  }
}

/// The keys of the cells automatic now (TierInput.autoCells).
export async function automaticCellKeys(): Promise<Set<string>> {
  return automaticKeys(await cellStates());
}

/// Each stretch a cell was automatic by a move, for the 14 days of full
/// review (lib/auto-apply.ts, AutoReviewContext.promotedCells).
export async function trialCells(): Promise<{ key: string; promotedAt: Date; demotedAt: Date | null }[]> {
  const changes = await prisma.autoCellChange.findMany({ orderBy: { at: "asc" }, select: { key: true, change: true, at: true } });
  if (changes.length) return trialStretches(changes.map((c) => ({ key: c.key, change: c.change === "PROMOTE" ? "PROMOTE" : "DEMOTE", at: c.at })));
  if ((await prisma.autoCell.count()) > 0) return [];
  return (await legacyMoved()).map((m) => ({ key: m.key, promotedAt: m.promotedAt, demotedAt: null }));
}

const LEVEL_WORDS = { HIGH: "רמה גבוהה", MEDIUM: "רמה בינונית", LOW: "רמה נמוכה" } as const;

/// "מערכת · חדש · רמה גבוהה": a cell in Hebrew, for the audit row and Claude.
export function cellLabel(key: string): string {
  const c = splitCellKey(key);
  if (!c) return key;
  return `${proposalKindLabel(c.kind)} · ${c.action === "CREATE" ? "חדש" : "עדכון"} · ${LEVEL_WORDS[c.level]}`;
}

/// Moves a cell and keeps the move: the row, its history and the audit
/// row. `by`: RULE, KIND_PAUSE or MANAGER. Written only if the cell is
/// still as it was read (`wasAuto`), so two runs at once move it once.
export async function moveCell(
  key: string,
  to: { auto: boolean; reason: ManualReason | null; evidenceFrom?: Date | null; clearOverride?: boolean },
  meta: { by: "RULE" | "KIND_PAUSE" | "MANAGER"; actorId: string | null; at: Date; wasAuto: boolean | null; detail?: Record<string, unknown> }
): Promise<boolean> {
  const data = {
    auto: to.auto,
    source: "RULE",
    since: meta.at,
    ...(to.auto ? { trialFrom: meta.at, reason: Prisma.DbNull, evidenceFrom: null } : { reason: (to.reason ?? undefined) as Prisma.InputJsonValue | undefined, evidenceFrom: to.evidenceFrom ?? null }),
    ...(to.clearOverride ? { override: null, overrideById: null, overrideAt: null } : {}),
  };
  if (meta.wasAuto === null) {
    const created = await prisma.autoCell.createMany({ data: [{ key, ...data, reason: to.auto ? undefined : ((to.reason ?? undefined) as Prisma.InputJsonValue | undefined) }], skipDuplicates: true });
    if (created.count === 0) return false;
  } else {
    const done = await prisma.autoCell.updateMany({ where: { key, auto: meta.wasAuto }, data });
    if (done.count === 0) return false;
  }
  const change = to.auto ? "PROMOTE" : "DEMOTE";
  const detail = { ...(meta.detail ?? {}), ...(to.reason ? { reason: to.reason } : {}) };
  await prisma.autoCellChange.create({ data: { key, change, by: meta.by, actorId: meta.actorId, detail: detail as Prisma.InputJsonValue, at: meta.at } });
  await recordAudit({
    actorId: meta.actorId,
    action: to.auto ? "knowledge.auto_cell_auto_promote" : "knowledge.auto_cell_auto_demote",
    entityType: "AutoCell",
    entityId: key,
    after: { cell: key, label: cellLabel(key), by: meta.by, ...detail },
  });
  return true;
}

/// A kind's pause, expressed as the rule's move (13.12.2026): its
/// automatic cells (new items, or with ":SUPERSEDE" its updates, at every
/// level) go back to a person with the pause's numbers, and count only
/// evidence from the pause on. A manager's "אוטומטי גם מתחת לרף" on one of
/// them is cleared: the brake is for safety. The pause itself is then
/// closed (by no one), so its counters start again; the cells come back
/// only through the rule. Returns the cells sent back.
export async function demoteKindCells(pause: { id: string; key: string; errors: number; reason: string; createdAt: Date }, counted?: number): Promise<string[]> {
  await ensureCellRows(pause.createdAt);
  const { kind, supersede } = splitPauseKey(pause.key);
  const prefix = `${kind}|${supersede ? "CHANGE" : "CREATE"}|`;
  const n = counted ?? Number(/מתוך (\d+)/.exec(pause.reason)?.[1] ?? KIND_WINDOW);
  const reason: ManualReason = { code: "kindPause", errors: pause.errors, counted: n };
  const rows = await prisma.autoCell.findMany({ where: { key: { startsWith: prefix } } });
  const out: string[] = [];
  for (const r of rows.map(stateOf)) {
    if (!effectiveAuto(r)) continue;
    const moved = await moveCell(
      r.key,
      { auto: false, reason, evidenceFrom: pause.createdAt, clearOverride: r.override === "FORCE_AUTO" },
      { by: "KIND_PAUSE", actorId: null, at: new Date(), wasAuto: r.auto, detail: { pauseId: pause.id, pauseKey: pause.key, clearedOverride: r.override === "FORCE_AUTO" } }
    );
    if (moved) out.push(r.key);
  }
  await prisma.autoApplyPause.updateMany({ where: { id: pause.id, liftedAt: null }, data: { liftedAt: new Date(), liftedById: null } });
  return out;
}
