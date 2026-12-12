import "server-only";
import type { Prisma, User } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { canManageClients } from "@/lib/app-auth/permissions";
import { DomainError } from "@/lib/domain-error";
import { type ConfidenceLike, type ProposalTargetLike } from "@/lib/knowledge-proposals";
import { proposalKindKey } from "@/lib/knowledge-review-filters";
import { autoOutcomes } from "@/lib/app-domain/auto-apply";
import { taskProposalFollowThrough } from "@/lib/app-domain/task-follow-through";
import { autoCells } from "@/lib/app-domain/auto-cells";
import { activeCellKeys, activeCells, promotionAt, promotionBlocker, reviewWindowEnd, type PromotedCell } from "@/lib/auto-cells";
import {
  approverStats,
  asLevel,
  cellKey,
  cellTier,
  overallQuality,
  qualityCells,
  queueStats,
  resolveLevel,
  QUEUE_WEEKS,
  taskBlock,
  type QualityRow,
} from "@/lib/proposal-quality";

// "איכות החילוץ" (12.12.2026): the reads behind the manager screen, and the
// two fallbacks every reader of the snapshot shares (lib/proposal-quality.ts
// for the rules). A proposal from before 12.12.2026 has no stored review
// level, so its level is computed with today's rules (and said so); and no
// stored `bulk`, so the audit row of its decision says it.

const DAY = 86_400_000;

type SourceLike = { kind: string | null; restriction: string | null };

/// The review level a proposal arrived with, or, before the snapshot, the
/// level today's rules give it (lib/proposal-quality.ts, pure since the
/// review queue filters by it too).
export { resolveLevel };

/// The proposals, of `ids`, decided together with others by the audit row
/// of their decision: for decisions before the `bulk` column.
export async function bulkFromAudit(ids: string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const audits = await prisma.auditEvent.findMany({
    where: { entityType: "KnowledgeProposal", entityId: { in: ids }, action: { in: ["knowledge_proposal.approve", "knowledge_proposal.reject"] } },
    select: { entityId: true, afterJson: true },
  });
  return new Set(audits.flatMap((a) => ((a.afterJson as { bulk?: unknown } | null)?.bulk === true && a.entityId ? [a.entityId] : [])));
}

/// Each source's kind and restriction, by id, for resolveLevel.
export async function sourcesById(ids: (string | null | undefined)[]): Promise<Map<string, SourceLike>> {
  const unique = [...new Set(ids.filter((x): x is string => !!x))];
  if (unique.length === 0) return new Map();
  const rows = await prisma.clientSource.findMany({ where: { id: { in: unique } }, select: { id: true, kind: true, restriction: true } });
  return new Map(rows.map((s) => [s.id, { kind: s.kind, restriction: s.restriction }]));
}

const ROW_SELECT = {
  id: true,
  clientId: true,
  batchId: true,
  target: true,
  action: true,
  payload: true,
  confidence: true,
  flags: true,
  state: true,
  edited: true,
  attached: true,
  resultId: true,
  autoApplied: true,
  bulk: true,
  reviewLevel: true,
  decidedById: true,
  decidedAt: true,
  createdAt: true,
  revertedAt: true,
  revertedById: true,
  autoReviewedAt: true,
  autoReviewedById: true,
  // What the review queue reads to show a batch (listOpenBatches), for
  // `inQueue`.
  batch: { select: { sourceId: true, awaitingAssignment: true, closedAt: true, client: { select: { status: true, deletedAt: true } } } },
} satisfies Prisma.KnowledgeProposalSelect;

export type LoadedQualityRow = QualityRow & {
  clientId: string;
  batchId: string;
  resultId: string | null;
  decidedById: string | null;
  decidedAt: Date | null;
  createdAt: Date;
  revertedAt: Date | null;
  revertedById: string | null;
  autoReviewedAt: Date | null;
  autoReviewedById: string | null;
  /// Pending, and on the review queue as a manager sees it with "של כולם":
  /// its batch is open and not waiting for a client to be chosen, and its
  /// client is active (listOpenBatches). A pending proposal that is not
  /// counts in its cell, but the queue does not show it.
  inQueue: boolean;
};

/// The proposals `where` selects, as the measure reads them: kind, level
/// (stored or computed), bulk (stored or from the audit), and for the
/// auto-applied ones whether they counted as an error. Three or four
/// queries whatever the number of rows.
export async function loadQualityRows(where: Prisma.KnowledgeProposalWhereInput, opts: { autoErrors?: boolean } = {}): Promise<LoadedQualityRow[]> {
  const rows = await prisma.knowledgeProposal.findMany({ where, select: ROW_SELECT, orderBy: { createdAt: "asc" } });
  const [sources, oldBulk, outs] = await Promise.all([
    sourcesById(rows.filter((r) => !asLevel(r.reviewLevel)).map((r) => r.batch.sourceId)),
    bulkFromAudit(rows.filter((r) => r.bulk === null && r.state !== "PENDING" && !r.autoApplied).map((r) => r.id)),
    opts.autoErrors ? autoOutcomes(rows.filter((r) => r.autoApplied)) : Promise.resolve(new Map<string, { error: unknown }>()),
  ]);
  return rows.map((r) => {
    const payload = (r.payload ?? {}) as Record<string, unknown>;
    const { level, computed } = resolveLevel(r, r.batch.sourceId ? sources.get(r.batch.sourceId) : null);
    return {
      id: r.id,
      clientId: r.clientId,
      batchId: r.batchId,
      target: r.target,
      kind: proposalKindKey({ target: r.target as ProposalTargetLike, payload }),
      action: r.action,
      level,
      levelComputed: computed,
      state: r.state,
      edited: r.edited,
      attached: r.attached,
      resultId: r.resultId,
      autoApplied: r.autoApplied,
      bulk: r.bulk ?? oldBulk.has(r.id),
      autoError: r.autoApplied ? !!outs.get(r.id)?.error : undefined,
      decidedById: r.decidedById,
      decidedAt: r.decidedAt,
      createdAt: r.createdAt,
      revertedAt: r.revertedAt,
      revertedById: r.revertedById,
      autoReviewedAt: r.autoReviewedAt,
      autoReviewedById: r.autoReviewedById,
      inQueue: r.state === "PENDING" && !r.batch.closedAt && !r.batch.awaitingAssignment && r.batch.client.status === "ACTIVE" && !r.batch.client.deletedAt,
    };
  });
}

export type QualityWindow = { since: Date; until: Date; days: number | null };

/// The screen's window: the last `days` days (30 when nothing is given),
/// or since a date.
export function qualityWindow(input: { days?: number | null; since?: Date | null }, now = new Date()): QualityWindow {
  if (input.since && !Number.isNaN(input.since.getTime()) && input.since.getTime() <= now.getTime()) return { since: input.since, until: now, days: null };
  const days = input.days && input.days > 0 ? Math.min(Math.floor(input.days), 3650) : 30;
  return { since: new Date(now.getTime() - days * DAY), until: now, days };
}

/// Everything the screen shows, for managers. Decisions in the window, the
/// queue as it stands now, and the flow of the last eight weeks. One fetch
/// of the proposals (with a select), and a few batched reads around it.
export async function extractionQuality(actor: User, window: QualityWindow) {
  if (!canManageClients(actor.role)) throw new DomainError("extractionQuality.managersOnly", "רק למנהלים.");
  const now = window.until;
  const flowSince = new Date(now.getTime() - QUEUE_WEEKS * 7 * DAY);
  const from = new Date(Math.min(window.since.getTime(), flowSince.getTime()));
  const rows = await loadQualityRows(
    {
      OR: [
        { state: "PENDING" },
        { createdAt: { gte: from } },
        { decidedAt: { gte: from } },
        { autoReviewedAt: { gte: window.since } },
        { revertedAt: { gte: window.since } },
      ],
    },
    { autoErrors: true }
  );
  // Stage 3 (lib/auto-cells.ts): the cells moved to automatic.
  const promotedAll = await autoCells();
  const promoted = activeCellKeys(promotedAll);
  const inWindow = (d: Date | null) => !!d && d.getTime() >= window.since.getTime() && d.getTime() <= now.getTime();
  const pending = rows.filter((r) => r.state === "PENDING");
  // The cells and the people: what was decided in the window, and what
  // waits now (volume).
  const measured = rows.filter((r) => r.state === "PENDING" || inWindow(r.decidedAt));
  const decided = measured.filter((r) => r.state !== "PENDING");

  const queuedByCell = new Map<string, number>();
  for (const r of pending) if (r.inQueue && r.target !== "TASK") queuedByCell.set(cellKey(r), (queuedByCell.get(cellKey(r)) ?? 0) + 1);
  const cells = qualityCells(measured, (kind, group, level) => cellTier(kind, group, level, promoted)).map((c) => ({
    ...c,
    /// Why it cannot be moved to automatic now, or null when it can
    /// (lib/auto-cells.ts, promotionBlocker; "promoted" when it is).
    promotion: promotionBlocker(c, promoted),
    /// Of `pending`, how many the review queue shows (inQueue): the number
    /// the cell's link to the queue stands for. Tasks are in no cell.
    inQueue: queuedByCell.get(c.key) ?? 0,
  }));
  const people = approverStats(decided, {
    reviewedOkBy: rows.flatMap((r) => (r.autoReviewedById && inWindow(r.autoReviewedAt) ? [r.autoReviewedById] : [])),
    revertedBy: rows.flatMap((r) => (r.revertedById && inWindow(r.revertedAt) ? [r.revertedById] : [])),
  });
  const queue = queueStats(
    pending.map((p) => ({ clientId: p.clientId, createdAt: p.createdAt, level: p.level })),
    rows.filter((r) => r.createdAt.getTime() >= flowSince.getTime() || (r.decidedAt && r.decidedAt.getTime() >= flowSince.getTime())),
    now
  );
  // Expired task proposals have no decidedAt (nobody decided them): they
  // are in the tasks block by when they arrived.
  const expiredInWindow = rows.filter((r) => r.state === "EXPIRED" && inWindow(r.createdAt));
  // Stage 2 (lib/task-follow-through.ts): what became of the tasks they opened.
  const followThrough = await taskProposalFollowThrough(
    { OR: [{ state: "PENDING" }, { decidedAt: { gte: window.since, lte: now } }, { state: "EXPIRED", createdAt: { gte: window.since, lte: now } }] },
    now
  );
  const tasks = taskBlock([...measured, ...expiredInWindow], now, { followThrough });

  const [users, clients] = await Promise.all([
    people.length ? prisma.user.findMany({ where: { id: { in: people.map((p) => p.person) } }, select: { id: true, name: true } }) : Promise.resolve([]),
    queue.byClient.length ? prisma.client.findMany({ where: { id: { in: queue.byClient.map((c) => c.clientId) } }, select: { id: true, name: true } }) : Promise.resolve([]),
  ]);
  const userName = new Map(users.map((u) => [u.id, u.name]));
  const clientName = new Map(clients.map((c) => [c.id, c.name]));

  return {
    window,
    /// The cells in force, each with its first days' end and what entered
    /// on its own under it since it was moved.
    promoted: await promotedSummary(promotedAll),
    overall: overallQuality(decided),
    cells,
    approvers: people.map((p) => ({ ...p, name: userName.get(p.person) ?? null })),
    queue: { ...queue, byClient: queue.byClient.map((c) => ({ ...c, name: clientName.get(c.clientId) ?? null })) },
    tasks,
    /// Proposals in the measure whose level was computed now: they arrived
    /// before the level was stored.
    levelComputed: measured.filter((r) => r.levelComputed).length,
    measured: measured.length,
  };
}

export type ExtractionQualityReport = Awaited<ReturnType<typeof extractionQuality>>;

export type PromotedCellSummary = {
  key: string;
  kind: string;
  action: string;
  level: ConfidenceLike;
  promotedAt: Date;
  promotedById: string | null;
  promotedByName: string | null;
  note: string | null;
  /// Until then every item of it that entered on its own is looked at.
  reviewUntil: Date;
  /// Entered on its own under this move, how many counted as an error
  /// (lib/auto-apply.ts, autoOutcome), and the share; null with none.
  autoApplied: number;
  autoErrors: number;
  autoErrorRate: number | null;
};

/// The cells in force (activeCells), each with what entered on its own
/// under its latest move: the proposals of its cell auto-applied since
/// then, and their errors. One read of the auto-applied proposals since
/// the oldest move.
export async function promotedSummary(all: PromotedCell[]): Promise<PromotedCellSummary[]> {
  const active = activeCells(all);
  if (active.length === 0) return [];
  const from = new Date(Math.min(...active.map((c) => c.promotedAt.getTime())));
  const rows = await loadQualityRows({ autoApplied: true, decidedAt: { gte: from } }, { autoErrors: true });
  const byIds = [...new Set(active.flatMap((c) => (c.promotedById ? [c.promotedById] : [])))];
  const names = new Map((byIds.length ? await prisma.user.findMany({ where: { id: { in: byIds } }, select: { id: true, name: true } }) : []).map((u) => [u.id, u.name]));
  return active.map((c) => {
    const under = rows.filter((r) => r.decidedAt && cellKey(r) === c.key && promotionAt(all, c.key, r.decidedAt)?.promotedAt.getTime() === c.promotedAt.getTime());
    const errors = under.filter((r) => r.autoError).length;
    const [kind, action, level] = c.key.split("|");
    return {
      key: c.key,
      kind,
      action,
      level: level as ConfidenceLike,
      promotedAt: c.promotedAt,
      promotedById: c.promotedById,
      promotedByName: c.promotedById ? (names.get(c.promotedById) ?? null) : null,
      note: c.note,
      reviewUntil: reviewWindowEnd(c.promotedAt),
      autoApplied: under.length,
      autoErrors: errors,
      autoErrorRate: under.length ? errors / under.length : null,
    };
  });
}
