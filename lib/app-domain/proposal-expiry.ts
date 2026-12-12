import "server-only";
import { prisma } from "@/lib/prisma";
import { recordAudit } from "@/lib/app-auth/audit";
import { TASK_PROPOSAL_TTL_DAYS, taskProposalExpiryCutoff } from "@/lib/proposal-expiry";

// 12.12.2026: the proposal-expiry cron's work (lib/proposal-expiry.ts says
// why). Closes every pending task proposal older than
// TASK_PROPOSAL_TTL_DAYS as EXPIRED, with an audit row with no actor, and
// closes each batch left with nothing pending, as deciding its last
// proposal does.
//
// Each proposal is claimed with `state: "PENDING"` in the update itself, so
// a person who decided it in the same moment keeps their decision and the
// cron skips it.

export type ExpirySummary = {
  ttlDays: number;
  expired: number;
  /// How many expired per client, by client id: the run's log
  /// (cron_runs.summary) says where the week's task proposals went unread.
  byClient: Record<string, number>;
  batchesClosed: number;
};

export async function expireStaleTaskProposals(now: Date = new Date()): Promise<ExpirySummary> {
  const cutoff = taskProposalExpiryCutoff(now);
  const stale = await prisma.knowledgeProposal.findMany({
    where: { target: "TASK", state: "PENDING", createdAt: { lt: cutoff } },
    orderBy: { createdAt: "asc" },
    select: { id: true, clientId: true, batchId: true, createdAt: true },
  });
  const byClient: Record<string, number> = {};
  const batches = new Set<string>();
  let expired = 0;
  for (const p of stale) {
    const claimed = await prisma.knowledgeProposal.updateMany({
      where: { id: p.id, state: "PENDING" },
      // No decidedAt: nobody decided it. When it expired is in the audit
      // row, so hoursToDecision and the decision measures skip it.
      data: { state: "EXPIRED" },
    });
    if (claimed.count === 0) continue;
    expired++;
    byClient[p.clientId] = (byClient[p.clientId] ?? 0) + 1;
    batches.add(p.batchId);
    await recordAudit({
      actorId: null,
      action: "knowledge_proposal.expire",
      entityType: "KnowledgeProposal",
      entityId: p.id,
      clientId: p.clientId,
      after: { ttlDays: TASK_PROPOSAL_TTL_DAYS, createdAt: p.createdAt.toISOString(), expiredAt: now.toISOString() },
      ip: null,
      userAgent: null,
    });
  }
  // A batch with nothing left to decide leaves the screen, as it does
  // when its last proposal is decided (closeIfDone).
  let batchesClosed = 0;
  for (const batchId of batches) {
    const pending = await prisma.knowledgeProposal.count({ where: { batchId, state: "PENDING" } });
    if (pending > 0) continue;
    const closed = await prisma.knowledgeBatch.updateMany({ where: { id: batchId, closedAt: null }, data: { closedAt: now } });
    batchesClosed += closed.count;
  }
  return { ttlDays: TASK_PROPOSAL_TTL_DAYS, expired, byClient, batchesClosed };
}
