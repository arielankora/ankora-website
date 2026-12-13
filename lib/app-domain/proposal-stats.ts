import "server-only";
import type { User } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { canManageClients } from "@/lib/app-auth/permissions";
import { DomainError } from "@/lib/domain-error";
import { approvalTierCode, bulkApproveBlocker, type ApprovalTier, type ProposalFlag, type ProposalTargetLike, type TierReasonCode } from "@/lib/knowledge-proposals";
import { automaticCellKeys } from "@/lib/app-domain/auto-cells";
import { cellOverview, manualWhyText } from "@/lib/app-domain/auto-center";
import { manualReasonText } from "@/lib/auto-cells";
import { proposalKindKey } from "@/lib/knowledge-review-filters";
import { activePauses, autoApplySetting, autoOutcomes, pauseBreakdown } from "@/lib/app-domain/auto-apply";
import type { AutoErrorType } from "@/lib/auto-apply";
import { readEditKind, type ProposalEditKind } from "@/lib/proposal-edits";
import { proposalAuthorCode, type ProposalAuthor } from "@/lib/proposal-author";
import { taskOutcomesFor, taskProposalFollowThrough } from "@/lib/app-domain/task-follow-through";
import type { FollowThroughSummary } from "@/lib/task-follow-through";
import type { TaskOutcome } from "@/lib/task-follow-through";
import { resolveLevel } from "@/lib/app-domain/extraction-quality";
import { approverStats, decidedIndividually, isGood, taskBlock, wilsonLower, type OutcomeCounts, type TaskBlockBase } from "@/lib/proposal-quality";

// 3.11.2026, Ariel: "לצמצם את ההצעות מהחילוץ שמחכות לאישור מנהל תיק, לפי
// רמת סיכון וודאות". To decide which kinds of proposals could enter a file
// without a person, the history has to be measured first: of each kind,
// how many were approved as they came, edited, rejected, or found already
// in the file. This is the read behind get_proposal_stats.
//
// Metadata only. A proposal's payload, reason and quote are a client's
// own information, and the measure needs none of it: the payload is read
// here for a few yes/no facts (sensitive, client-visible, "do not
// disclose", uncertain, has a recording minute, a date that opens a task)
// and nothing of it is returned. Clients are named by an opaque key (L1,
// L2...), so the numbers can be quoted in a task comment without naming
// anyone.
// "בלי AI": a marked client's proposals are left out, and only counted.
//
// What was edited (3.11.2026, lib/proposal-edits.ts): the names of the
// fields a person changed (`editedFields`), and whether the change was to
// the wording or to a fact (`editKind`, from the audit row of the
// approval). Names and a kind only, never the values. Proposals approved
// before then have `edited` and no fields.
//
// What went wrong with an auto-applied item (14.11.2026): its error type
// and the names of the fields fixed in the file (`autoError`), and per
// pause, the same over the errors that caused it (`byType`, `topFields`).
//
// 12.12.2026, extraction quality (lib/proposal-quality.ts): the same cells
// as the manager screen "איכות החילוץ". A row carries the review level it
// arrived with (computed with today's rules before then, and marked so),
// whether it was decided together with others, the guide version in force
// and an opaque key for the person who decided it (D1, D2...: per call,
// like the client keys). Groups are by kind, action and level; task
// proposals are not in them but in `tasks`, with "כבר טופלה" apart from
// "כבר בתיק"; `approvers` gives each decider key's numbers.

export type ProposalStatRow = {
  id: string;
  client: string;
  kind: string;
  target: string;
  action: string;
  via: string;
  sourceKind: string | null;
  sourceRestriction: string | null;
  /// What Claude said, and what the review screen showed (lowered for
  /// what it can see).
  confidence: string | null;
  reviewLevel: string;
  /// 12.12.2026: the level was computed with today's rules, because the
  /// proposal arrived before the level was stored.
  reviewLevelComputed: boolean;
  /// The tier it was put in on arrival, and the approved extraction guide
  /// version then in force; null before 12.12.2026 (and the guide also
  /// when none was approved yet).
  tierAtCreation: string | null;
  /// 12.12.2026, stage 3: the tier a proposal like it gets today, with the
  /// cells a manager moved to automatic, and why (promotedCell for one of
  /// them).
  tierNow: ApprovalTier;
  tierReason: TierReasonCode;
  guideVersion: number | null;
  /// Who decided it, as an opaque key (D1, D2...); null while pending and
  /// for an auto-applied proposal (no person decided).
  decider: string | null;
  knowledgeStatus: string | null;
  sensitive: boolean;
  clientVisible: boolean;
  doNotDisclose: boolean;
  /// Why the review screen would not approve it together with others.
  aloneBecause: string | null;
  flags: string[];
  blocked: boolean;
  state: string;
  edited: boolean;
  /// The payload fields changed before approval, names only.
  editedFields: string[];
  /// WORDING, FACT, or MIXED (both), from the approval's audit row; null
  /// when nothing was changed or the approval predates it.
  editKind: ProposalEditKind | null;
  attached: boolean;
  /// 3.11.2026, the approval tiers: approved by the server with no person,
  /// and whether its item was taken out of the file again ("ביטול").
  autoApplied: boolean;
  reverted: boolean;
  /// Auto-applied, and a person looked at it after and marked it right ("תקין").
  autoReviewed: boolean;
  /// 1.12.2026: for a proposal about a contact in the file, whether that
  /// contact wrote its source: SELF, OTHER (someone else, or only Ankora's
  /// side), or null when unknown (lib/proposal-author.ts). A code, so a
  /// short row still tells OTHER from unknown.
  author: ProposalAuthor | null;
  /// 14.11.2026: for an auto-applied proposal, the error it counted as,
  /// or null: taken out again (REVERTED), or within 30 days its item was
  /// SUPERSEDED, CONTRADICTED, UPDATED or REMOVED, with the names of the
  /// fields that changed (lib/auto-apply.ts, autoError). Absent for a
  /// proposal a person approved.
  autoError?: { type: AutoErrorType; fields: string[] } | null;
  /// 17.11.2026: for an auto-applied proposal, NEWER_SOURCE when its item
  /// was replaced or contradicted within 30 days by an approved proposal
  /// from a later source (a later meeting or message), which is new
  /// information and not counted in `autoError`; otherwise null. Absent
  /// for a proposal a person approved.
  autoChange?: "NEWER_SOURCE" | null;
  /// A date only: whether it opens a task before it (taskDaysBefore).
  autoTask?: boolean;
  /// Approved or rejected together with others, by the audit row.
  bulk: boolean;
  rejected: boolean;
  createdAt: string;
  decidedAt: string | null;
  /// Hours from arriving to the decision.
  hoursToDecision: number | null;
  /// 12.12.2026: for a proposal that opened a task, what became of it
  /// (lib/task-follow-through.ts) and the days it took to finish.
  taskOutcome?: TaskOutcome;
  daysToDone?: number | null;
};

export type ProposalStatGroup = {
  kind: string;
  action: string;
  /// 12.12.2026: the review level (lib/proposal-quality.ts).
  level: string;
  total: number;
  pending: number;
  approvedAsIs: number;
  approvedEdited: number;
  approvedInBulk: number;
  alreadyInFile: number;
  rejected: number;
  toTask: number;
  /// 12.12.2026: closed with no decision (lib/proposal-expiry.ts). Not rejected.
  expired: number;
  /// Decided by a person one at a time (not auto-applied, not in bulk),
  /// how many of them were approved as they came, and the 95% Wilson
  /// lower bound of that share: the measure of lib/proposal-quality.ts.
  decidedIndividually: number;
  approvedAsIsIndividually: number;
  lowerBound: number | null;
};

export type ProposalStatApprover = { decider: string; decisions: number; outcomes: OutcomeCounts; individually: number; inBulk: number; medianHoursToDecision: number | null; reviewedOk: number; reverts: number };

const iso = (d: Date | null) => (d ? d.toISOString() : null);
const round3 = (n: number) => Math.round(n * 1000) / 1000;

/// An error as the stats give it: its type and field names, no values.
function autoErrorOf(e: { type: AutoErrorType; fields: string[] } | null) {
  return e ? { type: e.type, fields: e.fields } : null;
}

function bool(v: unknown): boolean {
  return v === true || (typeof v === "string" && v.trim().length > 0);
}

export async function proposalStatsForAi(
  actor: User,
  opts: { since?: Date | null; via?: "MCP" | "SCREEN" | null; rows?: boolean; limit?: number; offset?: number } = {}
) {
  if (!canManageClients(actor.role)) throw new DomainError("proposalStats.managerOnly", "רק למנהלים.");

  // A proposal reaches its client through its batch.
  const where = (aiExcluded: boolean) => ({
    ...(opts.since ? { createdAt: { gte: opts.since } } : {}),
    batch: { ...(opts.via ? { via: opts.via } : {}), client: { aiExcluded } },
  });
  const [proposals, excludedCount, guides] = await Promise.all([
    prisma.knowledgeProposal.findMany({
      where: where(false),
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        batchId: true,
        clientId: true,
        target: true,
        action: true,
        payload: true,
        confidence: true,
        flags: true,
        state: true,
        edited: true,
        editedFields: true,
        attached: true,
        resultId: true,
        autoApplied: true,
        revertedAt: true,
        autoReviewedAt: true,
        selfReported: true,
        reviewLevel: true,
        tierAtCreation: true,
        guideVersion: true,
        bulk: true,
        decidedById: true,
        revertedById: true,
        autoReviewedById: true,
        createdAt: true,
        decidedAt: true,
        batch: { select: { via: true, sourceId: true } },
      },
    }),
    prisma.knowledgeProposal.count({ where: where(true) }),
    prisma.extractionGuide.findMany({
      where: { state: "APPROVED" },
      orderBy: { version: "asc" },
      select: { version: true, decidedAt: true, createdAt: true },
    }),
  ]);

  const sourceIds = [...new Set(proposals.flatMap((p) => (p.batch.sourceId ? [p.batch.sourceId] : [])))];
  const ids = proposals.map((p) => p.id);
  const [sources, audits] = await Promise.all([
    sourceIds.length
      ? prisma.clientSource.findMany({ where: { id: { in: sourceIds } }, select: { id: true, kind: true, restriction: true } })
      : Promise.resolve([]),
    ids.length
      ? prisma.auditEvent.findMany({
          where: { entityType: "KnowledgeProposal", entityId: { in: ids }, action: { in: ["knowledge_proposal.approve", "knowledge_proposal.reject"] } },
          select: { entityId: true, afterJson: true },
        })
      : Promise.resolve([]),
  ]);
  const sourceById = new Map(sources.map((s) => [s.id, s]));
  // Stage 5 (lib/auto-cells.ts): the cells automatic now.
  const promoted = await automaticCellKeys();
  const taskOutcomes = await taskOutcomesFor(proposals);
  // The same reader the pauses count with (lib/app-domain/auto-apply.ts).
  const autoOuts = await autoOutcomes(proposals.filter((p) => p.autoApplied));
  const bulkIds = new Set(audits.filter((a) => (a.afterJson as { bulk?: unknown } | null)?.bulk === true).map((a) => a.entityId));
  const editKinds = new Map(audits.flatMap((a) => {
    const kind = readEditKind((a.afterJson as { editKind?: unknown } | null)?.editKind);
    return kind && a.entityId ? [[a.entityId, kind] as const] : [];
  }));

  const clientKey = new Map<string, string>();
  const keyOf = (id: string) => {
    if (!clientKey.has(id)) clientKey.set(id, `L${clientKey.size + 1}`);
    return clientKey.get(id)!;
  };

  // 12.12.2026: who decided, by an opaque key, in order of first decision.
  const deciderKey = new Map<string, string>();
  const deciderOf = (id: string) => {
    if (!deciderKey.has(id)) deciderKey.set(id, `D${deciderKey.size + 1}`);
    return deciderKey.get(id)!;
  };

  const all: ProposalStatRow[] = proposals.map((p) => {
    const payload = (p.payload ?? {}) as Record<string, unknown>;
    const flags = (Array.isArray(p.flags) ? p.flags : []) as ProposalFlag[];
    const source = p.batch.sourceId ? sourceById.get(p.batch.sourceId) : undefined;
    const { level, computed } = resolveLevel(p, source);
    const now = approvalTierCode({ target: p.target as ProposalTargetLike, action: p.action, flags, payload, level, autoCells: promoted });
    return {
      id: p.id,
      client: keyOf(p.clientId),
      kind: proposalKindKey({ target: p.target as ProposalTargetLike, payload }),
      target: p.target,
      action: p.action,
      via: p.batch.via,
      sourceKind: source?.kind ?? null,
      sourceRestriction: source?.restriction ?? null,
      confidence: p.confidence,
      reviewLevel: level,
      reviewLevelComputed: computed,
      tierAtCreation: p.tierAtCreation ?? null,
      tierNow: now.tier,
      tierReason: now.code,
      guideVersion: p.guideVersion ?? null,
      decider: p.decidedById && !p.autoApplied && p.state !== "PENDING" ? deciderOf(p.decidedById) : null,
      knowledgeStatus: typeof payload.knowledgeStatus === "string" ? payload.knowledgeStatus : null,
      sensitive: payload.sensitivity === "SENSITIVE",
      clientVisible: payload.clientVisible === true,
      doNotDisclose: bool(payload.doNotDisclose),
      aloneBecause: bulkApproveBlocker({ target: p.target as ProposalTargetLike, action: p.action, flags, payload, level, autoCells: promoted }),
      flags: [...new Set(flags.map((f) => f.code))],
      blocked: flags.some((f) => f.block),
      state: p.state,
      edited: p.edited,
      editedFields: p.editedFields ?? [],
      editKind: p.edited ? (editKinds.get(p.id) ?? null) : null,
      attached: p.attached,
      autoApplied: p.autoApplied,
      reverted: p.revertedAt !== null,
      autoReviewed: p.autoReviewedAt !== null,
      author: proposalAuthorCode(p.selfReported),
      ...(p.autoApplied
        ? { autoError: autoErrorOf(autoOuts.get(p.id)?.error ?? null), autoChange: autoOuts.get(p.id)?.notCounted.length ? ("NEWER_SOURCE" as const) : null }
        : {}),
      ...(p.target === "DATE" ? { autoTask: payload.taskDaysBefore != null } : {}),
      bulk: p.bulk ?? bulkIds.has(p.id),
      rejected: p.state === "REJECTED",
      createdAt: p.createdAt.toISOString(),
      decidedAt: iso(p.decidedAt),
      hoursToDecision: p.decidedAt ? Math.round(((p.decidedAt.getTime() - p.createdAt.getTime()) / 3_600_000) * 10) / 10 : null,
      ...(taskOutcomes.has(p.id) ? { taskOutcome: taskOutcomes.get(p.id)!.outcome, daysToDone: taskOutcomes.get(p.id)!.daysToDone } : {}),
    };
  });

  // Task proposals are counted apart (`tasks`): a task is something to do,
  // and is approved for other reasons than a fact is right.
  const groups = new Map<string, ProposalStatGroup>();
  for (const r of all) {
    if (r.target === "TASK") continue;
    const key = `${r.kind}|${r.action}|${r.reviewLevel}`;
    const g = groups.get(key) ?? {
      kind: r.kind,
      action: r.action,
      level: r.reviewLevel,
      total: 0,
      pending: 0,
      approvedAsIs: 0,
      approvedEdited: 0,
      approvedInBulk: 0,
      alreadyInFile: 0,
      rejected: 0,
      toTask: 0,
      expired: 0,
      decidedIndividually: 0,
      approvedAsIsIndividually: 0,
      lowerBound: null,
    };
    g.total++;
    if (decidedIndividually(r)) {
      g.decidedIndividually++;
      if (isGood(r)) g.approvedAsIsIndividually++;
    }
    if (r.state === "PENDING") g.pending++;
    else if (r.state === "REJECTED") g.rejected++;
    else if (r.state === "TASK") g.toTask++;
    else if (r.state === "EXPIRED") g.expired++;
    else if (r.attached) g.alreadyInFile++;
    else if (r.edited) g.approvedEdited++;
    else g.approvedAsIs++;
    if (r.state === "APPROVED" && r.bulk) g.approvedInBulk++;
    groups.set(key, g);
  }
  for (const g of groups.values()) g.lowerBound = g.decidedIndividually ? Math.round(wilsonLower(g.approvedAsIsIndividually, g.decidedIndividually) * 1000) / 1000 : null;

  // The task proposals, as the screen's tasks block counts them.
  const byId = new Map(proposals.map((p) => [p.id, p]));
  // With what became of the tasks they opened (lib/task-follow-through.ts).
  const tasks: TaskBlockBase & { followThrough: FollowThroughSummary } = taskBlock(
    all.map((r) => ({ target: r.target, state: r.state, edited: r.edited, attached: r.attached, resultId: byId.get(r.id)?.resultId ?? null, createdAt: byId.get(r.id)!.createdAt })),
    new Date(),
    { followThrough: await taskProposalFollowThrough(where(false)) }
  );

  // Each decider's numbers. An auto-applied proposal is no one's decision;
  // "תקין" and "ביטול" on auto-applied items count for who did them.
  const approvers: ProposalStatApprover[] = approverStats(
    proposals.map((p) => ({ ...p, bulk: p.bulk ?? bulkIds.has(p.id) })),
    {
      reviewedOkBy: proposals.flatMap((p) => (p.autoReviewedById ? [p.autoReviewedById] : [])),
      revertedBy: proposals.flatMap((p) => (p.revertedById ? [p.revertedById] : [])),
    }
  ).map(({ person, ...rest }) => ({ decider: deciderOf(person), ...rest }));

  // 3.11.2026, approval tiers part 2: the switch and what is paused. A
  // paused client is named by its opaque key, as in the rows.
  const [setting, pauses, overview] = await Promise.all([autoApplySetting(), activePauses(), cellOverview()]);
  const autoApply = {
    enabled: setting.enabled,
    firstEnabledAt: iso(setting.firstEnabledAt),
    // 12.12.2026, stage 3; 13.12.2026, stage 5: the cells automatic now by
    // a move (not from the start), with until when every item of it is
    // looked at.
    promotedCells: overview.cells
      .filter((c) => c.auto && c.source !== "STATIC" && c.since)
      .map((c) => ({ key: c.key, since: c.since!.toISOString(), reviewUntil: c.trialUntil ? c.trialUntil.toISOString() : null })),
    // 13.12.2026, stage 5 ("אישור אוטומטי", lib/auto-cells.ts): every cell
    // with a state or a proposal in the last 90 days, as the nightly rule
    // reads it. Who set a hold is left out (a person).
    cells: overview.cells.map((c) => ({
      key: c.key,
      state: c.auto ? ("AUTO" as const) : ("MANUAL" as const),
      group: c.group,
      source: c.source,
      since: iso(c.since),
      trialUntil: iso(c.trialUntil),
      good: c.evidence.good,
      bad: c.evidence.bad,
      lowerBound: round3(c.evidence.lowerBound),
      upperBound: round3(c.evidence.upperBound),
      evidenceFrom: iso(c.evidenceFrom),
      cleanNeeded: c.cleanNeeded,
      override: c.override,
      eligible: c.eligible,
      why: c.why ? { code: c.why.code, text: manualWhyText(c.why) } : null,
      weekly: c.weekly,
      pending: c.pending,
    })),
    // The moves of the last 7 days: up (PROMOTE) or down (DEMOTE), by the
    // rule (RULE), a kind's pause (KIND_PAUSE) or a manager (MANAGER).
    recentChanges: overview.changes.map((c) => ({ key: c.key, change: c.change, by: c.by, at: c.at.toISOString(), reason: c.reason ? manualReasonText(c.reason) : null })),
    pauses: await Promise.all(
      pauses.map(async (p) => {
        // 14.11.2026: what the errors that caused it were, by type and by
        // the fields fixed. Names and counts only; a marked client's
        // errors are left out.
        const b = await pauseBreakdown(p, { forAi: true });
        return { scope: p.scope, key: p.scope === "CLIENT" ? keyOf(p.key) : p.key, errors: p.errors, since: p.createdAt.toISOString(), byType: b.byType, topFields: b.topFields };
      })
    ),
  };

  const limit = Math.min(Math.max(opts.limit ?? 200, 1), 500);
  const offset = Math.max(opts.offset ?? 0, 0);
  return {
    total: all.length,
    clients: clientKey.size,
    leftOutAiExcluded: excludedCount,
    firstAt: all[0]?.createdAt ?? null,
    lastAt: all.at(-1)?.createdAt ?? null,
    guideVersions: guides.map((g) => ({ version: g.version, approvedAt: iso(g.decidedAt ?? g.createdAt) })),
    autoApply,
    groups: [...groups.values()].sort((a, b) => b.total - a.total),
    tasks,
    approvers,
    rows: opts.rows ? all.slice(offset, offset + limit) : undefined,
    nextOffset: opts.rows && offset + limit < all.length ? offset + limit : undefined,
  };
}
