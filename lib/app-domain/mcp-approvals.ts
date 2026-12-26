import "server-only";
import type { User } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { collectApprovals } from "@/lib/app-domain/approvals";
import { listAccessibleClients } from "@/lib/app-domain/clients";
import { aiExcludedClientIds, aiExcludedTaskIds } from "@/lib/app-domain/ai-exclusion-db";
import type { ProcedureAlongside } from "@/lib/app-domain/processes";
import { approveProposal, attachProposalToExisting, batchSource, closeTaskProposalAsHandled, listOpenBatches, proposalToTask, rejectProposal, revertProposal } from "@/lib/app-domain/knowledge-proposals";
import { listAutoReview, markAutoReviewed } from "@/lib/app-domain/auto-apply";
import { automaticCellKeys } from "@/lib/app-domain/auto-cells";
import { HIDDEN_MATCH_MESSAGE, withoutHiddenMatches } from "@/lib/app-domain/item-guard";
import { autoDecisionBlocker, type AutoAppliedDecision } from "@/lib/auto-apply";
import { onlyMine, type ApprovalItem, type ApprovalKind } from "@/lib/approvals";
import { bulkApproveBlocker, proposalHeadline, proposalReviewLevel, type ProposalFlag, type ProposalTargetLike } from "@/lib/knowledge-proposals";
import { proposalKindKey, proposalKindLabel } from "@/lib/knowledge-review-filters";
import { changesForAi } from "@/lib/proposal-changes";
import { AI_EXCLUDED_TOOL_MESSAGE } from "@/lib/ai-exclusion";

// "אישורים" for Claude (2.11.2026): what waits on the signed-in person,
// and the decisions themselves, so a person can work their approvals from
// a conversation as they would on the screen. The tools are in
// lib/mcp/approval-tools.ts; the reads and the checks are here.
//
// Read from collectApprovals, the same list the screen shows, so Claude
// is offered exactly the rows the screen offers and a decision is only
// ever taken on a row that is waiting on this person right now.
// "בלי AI": rows of a marked client, and of a marked task, are left out.

/// A row's kinds that are tasks by id: a task to sign, a task's plan.
const TASK_KINDS: ApprovalKind[] = ["task", "plan"];

async function withoutAiExcluded(items: ApprovalItem[]): Promise<ApprovalItem[]> {
  const [clients, tasks] = await Promise.all([
    aiExcludedClientIds(items.flatMap((i) => (i.clientId ? [i.clientId] : []))),
    aiExcludedTaskIds(items.filter((i) => TASK_KINDS.includes(i.kind)).map((i) => i.id)),
  ]);
  return items.filter((i) => !(i.clientId && clients.has(i.clientId)) && !(TASK_KINDS.includes(i.kind) && tasks.has(i.id)));
}

export type ProposalForAi = {
  id: string;
  batchId: string;
  clientId: string;
  kind: string;
  action: string;
  headline: string | null;
  reason: string | null;
  quote: string | null;
  flags: string[];
  /// Why it is approved on its own, never with others.
  aloneBecause: string | null;
  alreadyInFile: string | null;
  /// An update's fields: what the file says now and after approval, in
  /// words (lib/proposal-changes.ts). Null for anything else.
  changes: { field: string; before: string; after: string }[] | null;
  /// A sensitive proposal this person may not read: who decides it.
  hiddenFor: string | null;
};

/// Every row waiting on this person, as on the screen: their own by
/// default, everyone's with `everyone`, all of one client's with a client.
export async function listApprovalsForAi(
  actor: User,
  options: { clientId?: string | null; kind?: ApprovalKind | null; everyone?: boolean } = {}
): Promise<{ items: ApprovalItem[]; proposals: Map<string, ProposalForAi[]> }> {
  const all = await collectApprovals(actor);
  let items = options.clientId ? all.filter((i) => i.clientId === options.clientId) : options.everyone ? all : onlyMine(all);
  if (options.kind) items = items.filter((i) => i.kind === options.kind);
  items = await withoutAiExcluded(items);

  const proposals = new Map<string, ProposalForAi[]>();
  const batchIds = new Set(items.filter((i) => i.kind === "knowledge").map((i) => i.id));
  if (batchIds.size > 0) {
    const clientIds = new Set(items.filter((i) => i.kind === "knowledge").map((i) => i.clientId));
    const batches = await listOpenBatches(actor, clientIds.size === 1 ? { clientId: [...clientIds][0] ?? undefined } : {});
    for (const b of batches) {
      if (!batchIds.has(b.id)) continue;
      proposals.set(
        b.id,
        b.proposals
          .filter((p) => p.state === "PENDING")
          .map((p) => {
            const payload = (p.payload ?? {}) as Record<string, unknown>;
            const flags = (Array.isArray(p.flags) ? p.flags : []) as ProposalFlag[];
            const target = p.target as ProposalTargetLike;
            if (p.hiddenFor) {
              return { id: p.id, batchId: b.id, clientId: b.clientId, kind: proposalKindLabel(proposalKindKey({ target, payload })), action: p.action, headline: null, reason: null, quote: null, flags: [], aloneBecause: "פריט רגיש", alreadyInFile: null, changes: null, hiddenFor: p.hiddenFor };
            }
            return {
              id: p.id,
              batchId: b.id,
              clientId: b.clientId,
              kind: proposalKindLabel(proposalKindKey({ target, payload })),
              action: p.action,
              // An update names only what changes: called by its item.
              headline: proposalHeadline(target, payload) || (p.itemHiddenFromAi ? "" : p.existing?.body) || "",
              reason: p.reason,
              quote: p.quote,
              flags: withoutHiddenMatches(flags, (id) => !b.aiMayName(id)).map((f) => f.message),
              aloneBecause: bulkApproveBlocker({ target, action: p.action, flags, payload, level: proposalReviewLevel({ confidence: p.confidence, flags, payload }, b.source), autoCells: b.promoted }),
              // An item Claude may not read is not quoted beside the proposal.
              alreadyInFile: p.alreadyIn ? (b.aiMayName(p.alreadyIn.id) ? p.alreadyIn.body : HIDDEN_MATCH_MESSAGE) : null,
              changes: p.changes && !p.itemHiddenFromAi ? changesForAi(p.changes) : null,
              hiddenFor: null,
            };
          })
      );
    }
  }
  return { items, proposals };
}

/// One row, by the kind and id list_approvals gave, only while it is
/// still waiting on this person. Null when it is not (decided already,
/// someone else's, or never was).
export async function findApprovalForAi(actor: User, kind: ApprovalKind, id: string): Promise<ApprovalItem | null> {
  const row = (await collectApprovals(actor)).find((i) => i.kind === kind && i.id === id);
  if (!row) return null;
  const [kept] = await withoutAiExcluded([row]);
  return kept ?? null;
}

export type ProposalDecision = "approve" | "reject" | "already_in_file" | "already_done" | "task";

/// One proposal decided, as one click on its card. The domain functions
/// check access, sensitivity and what blocks approval; this adds "בלי AI"
/// and says where the result is.
export async function decideProposalForAi(
  actor: User,
  id: string,
  decision: ProposalDecision,
  reason: string | null
): Promise<{ clientId: string; batchId: string; headline: string; taskId: string | null; resultId: string | null; procedure: ProcedureAlongside | null }> {
  const p = await prisma.knowledgeProposal.findUnique({ where: { id }, select: { clientId: true, batchId: true, target: true, payload: true } });
  const accessible = p ? (await listAccessibleClients(actor)).some((c) => c.id === p.clientId) : false;
  if (!p || !accessible) throw new Error("No proposal with this id is waiting for you. Call list_approvals for the current ones.");
  if ((await aiExcludedClientIds([p.clientId])).size > 0) throw new Error(AI_EXCLUDED_TOOL_MESSAGE);
  const headline = proposalHeadline(p.target as ProposalTargetLike, (p.payload ?? {}) as Record<string, unknown>);
  // Where the decision landed (2.11.2026): the item in the file, or the
  // task it opened, so the person can see the result, not only the card.
  let taskId: string | null = null;
  let resultId: string | null = null;
  // 3.11.2026: a process proposal's procedure, approved with it or not.
  let procedure: ProcedureAlongside | null = null;
  switch (decision) {
    case "approve": {
      const r = await approveProposal(actor, id);
      if (p.target === "TASK") taskId = r.resultId ?? null;
      else resultId = r.resultId ?? null;
      procedure = r.procedure;
      break;
    }
    case "reject":
      await rejectProposal(actor, id, reason ?? "");
      break;
    case "already_in_file":
      resultId = (await attachProposalToExisting(actor, id)).resultId ?? null;
      break;
    case "already_done":
      await closeTaskProposalAsHandled(actor, id, reason);
      break;
    case "task":
      taskId = (await proposalToTask(actor, id)).taskId;
      break;
  }
  return { clientId: p.clientId, batchId: p.batchId, headline, taskId, resultId, procedure };
}

/// Whether a proposal must be approved on its own (bulkApproveBlocker), as
/// the card says it: a change to an item already in the file, a possible
/// duplicate, something flagged, a task, a low review level. Null when it may go with others.
export async function proposalAloneBecause(id: string): Promise<string | null> {
  const p = await prisma.knowledgeProposal.findUnique({ where: { id }, select: { batchId: true, target: true, action: true, flags: true, payload: true, confidence: true } });
  if (!p) return null;
  const flags = (Array.isArray(p.flags) ? p.flags : []) as ProposalFlag[];
  const payload = (p.payload ?? {}) as Record<string, unknown>;
  return bulkApproveBlocker({ target: p.target, action: p.action, flags, payload, level: proposalReviewLevel({ confidence: p.confidence, flags, payload }, await batchSource(p.batchId)), autoCells: await automaticCellKeys() });
}

/// "תקין" or "ביטול" on an item that entered a client file on its own
/// (3.11.2026), as the two buttons on "נכנס אוטומטית" do: the same domain
/// functions (markAutoReviewed, revertProposal), so the same access checks
/// and audit rows, and a revert runs the pause checks. Refused unless the
/// proposal entered automatically and the decision still applies
/// (autoDecisionBlocker); "בלי AI" is refused as for every decision.
export async function decideAutoAppliedForAi(
  actor: User,
  id: string,
  decision: AutoAppliedDecision
): Promise<{ clientId: string; headline: string; resultId: string | null }> {
  const p = await prisma.knowledgeProposal.findUnique({
    where: { id },
    select: { clientId: true, target: true, payload: true, state: true, action: true, attached: true, resultId: true, revertedAt: true, autoApplied: true, autoReviewedAt: true },
  });
  const accessible = p ? (await listAccessibleClients(actor)).some((c) => c.id === p.clientId) : false;
  if (!p || !accessible) throw new Error("No proposal with this id is waiting for you. Call list_approvals for the current ones.");
  if ((await aiExcludedClientIds([p.clientId])).size > 0) throw new Error(AI_EXCLUDED_TOOL_MESSAGE);
  // Still on "נכנס אוטומטית" for this person: the list the screen and
  // list_approvals show, read once, the same way.
  const listed = decision === "reviewed_ok" && p.autoApplied ? (await listAutoReview(actor, { clientId: p.clientId, forAi: true })).some((i) => i.id === id) : false;
  const why = autoDecisionBlocker(decision, p, listed);
  if (why) throw new Error(why);
  if (decision === "reviewed_ok") await markAutoReviewed(actor, id);
  else await revertProposal(actor, id);
  return { clientId: p.clientId, headline: proposalHeadline(p.target as ProposalTargetLike, (p.payload ?? {}) as Record<string, unknown>), resultId: p.resultId };
}
