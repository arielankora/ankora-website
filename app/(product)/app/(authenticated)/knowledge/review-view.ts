import { readSourceRefs, formatSourceRef } from "@/lib/knowledge-sources";
import {
  bulkApproveBlockerCode,
  defaultTaskDue,
  firefliesLink,
  proposalDetailParts,
  proposalHeadline,
  reviewConfidence,
  reviewConfidenceReasons,
  reviewRank,
  revertBlocker,
  taskBlocker,
  taskFromProposal,
  type ProposalTargetLike,
} from "@/lib/knowledge-proposals";
import { localDateKey } from "@/lib/timezone";
import { resolveLevel } from "@/lib/proposal-quality";
import { flagText } from "@/lib/knowledge-flag-words";
import type { FlagWords } from "@/lib/knowledge-proposals";
import type { listOpenBatches } from "@/lib/app-domain/knowledge-proposals";
import type { ReviewProposal, SourceDetails } from "./ReviewBatch";

// One batch as the review card reads it, shared by "ממתין לאישור" and the
// client screen's file tab (spec 5.2: one screen for the team, and a tab
// in every client).

export type OpenBatch = Awaited<ReturnType<typeof listOpenBatches>>[number];

/// `render` words a flag's keys (flagWordsRenderer over the reader's
/// dictionary); without it, a flag shows the sentence it was stored with.
export function reviewProposals(b: OpenBatch, render?: (w: FlagWords) => string): ReviewProposal[] {
  const fireflies =
    b.source && Array.isArray(b.source.externalRefs)
      ? ((b.source.externalRefs as { system?: string; id?: string }[]).find((r) => r?.system === "FIREFLIES")?.id ?? null)
      : null;
  const proposals: ReviewProposal[] = b.proposals.map((p) => {
    const payload = p.payload as Record<string, unknown>;
    const at = readSourceRefs(payload.sources)[0]?.at ?? null;
    const flags = (Array.isArray(p.flags) ? p.flags : []) as ReviewProposal["flags"];
    // Spec 5.2: how sure, as the reviewer should read it, and where it
    // goes on the card.
    const confidenceInput = { confidence: p.confidence, flags, payload, at, sourceKind: b.source?.kind ?? null, sourceRestriction: b.source?.restriction ?? null };
    const confidence = { ...reviewConfidence(confidenceInput), reasons: reviewConfidenceReasons(confidenceInput) };
    return {
      confidence,
      // 12.12.2026: the level it arrived with, the one "איכות החילוץ"
      // counts it under, for the queue's level filter.
      cellLevel: resolveLevel(p, b.source ? { kind: b.source.kind, restriction: b.source.restriction } : null).level,
      // ADR 0006: why it is approved alone, as a code the card words.
      aloneBecause: bulkApproveBlockerCode({ target: p.target as ProposalTargetLike, action: p.action, flags, payload, level: confidence.level, autoCells: b.promoted }),
      details: proposalDetailParts(p.target as ProposalTargetLike, payload),
      rank: reviewRank({ target: p.target as ProposalTargetLike, action: p.action, flags, payload, level: confidence.level, autoCells: b.promoted }),
      id: p.id,
      target: p.target as ProposalTargetLike,
      action: p.action,
      state: p.state,
      // An update names only what changes: a contact whose name stays has
      // none, and is called by the item it updates.
      headline: proposalHeadline(p.target as ProposalTargetLike, payload) || p.existing?.body || "",
      payload,
      sources: readSourceRefs(payload.sources).map(formatSourceRef),
      reason: p.reason,
      quote: p.quote,
      flags: render ? flags.map((f) => ({ ...f, text: flagText(f, render) })) : flags,
      link: fireflies ? firefliesLink(fireflies, at) : null,
      existing: p.existing ? { body: p.existing.body } : null,
      changes: p.changes,
      alreadyIn: p.alreadyIn ? { body: p.alreadyIn.body, addsSources: p.alreadyIn.addsSources } : null,
      attached: p.attached,
      // 3.11.2026: an approved new item can be taken out again ("ביטול").
      reverted: !!p.revertedAt,
      autoApplied: p.autoApplied,
      revertible: revertBlocker(p) === null,
      rejectReason: p.rejectReason,
      hiddenFor: p.hiddenFor,
      hiddenApprovers: p.hiddenApprovers,
      task: {
        ...taskFromProposal({
          target: p.target as ProposalTargetLike,
          payload,
          reason: p.reason,
          quote: p.quote,
          source: b.source ? { code: b.source.code, title: b.source.title } : null,
          link: fireflies ? firefliesLink(fireflies, at) : null,
        }),
        // By when, already filled in: three business days unless changed.
        due: defaultTaskDue(localDateKey(new Date(), "Asia/Jerusalem")),
      },
      taskBlocked: taskBlocker({ target: p.target as ProposalTargetLike, payload }),
      taskId: p.state === "TASK" || (p.state === "APPROVED" && p.target === "TASK") ? p.resultId : null,
      // 3.11.2026: approving it approves its procedure too (one button).
      combinedProcedure: p.target === "PROCESS" && p.action !== "CONTRADICT" && b.procedureMode === "combined",
    };
  });
  // Pending first, in the order they should be read; decided ones after.
  proposals.sort((x, y) => Number(x.state !== "PENDING") - Number(y.state !== "PENDING") || x.rank - y.rank);
  return proposals;
}

/// The card's header. ADR 0006: the parts, worded on the card in the
/// reader's language; the source's code and title are content.
export function batchHeader(b: OpenBatch): { sourceLabel: string | null; sourceDetails: SourceDetails; note: string | null; droppedCount: number } {
  return {
    sourceLabel: b.source ? `${b.source.code} ${b.source.title}` : null,
    sourceDetails: {
      kind: b.source?.kind ?? null,
      occurredAt: b.source?.occurredAt ?? null,
      participants: [],
      topicsOnly: b.source?.restriction === "TOPICS_ONLY",
      sentBy: b.createdByName ?? null,
    },
    note: b.note,
    droppedCount: Array.isArray(b.dropped) ? b.dropped.length : 0,
  };
}
