import "server-only";
import { FIELD_NOTES_SENTENCE, withFieldNotes } from "@/lib/mcp/field-notes";
import { DECIDE_PROPOSALS_NOTES, LIST_APPROVALS_NOTES, PROPOSAL_STATS_NOTES } from "@/lib/mcp/tool-field-notes";
import { z } from "zod";
import type { McpServer, ServerContext } from "@modelcontextprotocol/server";
import { toolFailure, toolJson, toolText } from "@/lib/mcp/errors";
import { lookupClient } from "@/lib/mcp/lookup";
import { actorOf } from "@/lib/mcp/task-extra-tools";
import { TOOL_ANNOTATIONS } from "@/lib/mcp/annotations";
import { appBaseUrl } from "@/lib/email-templates";
import { localDateKey } from "@/lib/timezone";
import { decideApproval } from "@/lib/app-domain/decide-approval";
import { decideAutoAppliedForAi, decideProposalForAi, findApprovalForAi, listApprovalsForAi, proposalAloneBecause, type ProposalDecision, type ProposalForAi } from "@/lib/app-domain/mcp-approvals";
import type { AutoAppliedDecision } from "@/lib/auto-apply";
import { proposalStatsForAi } from "@/lib/app-domain/proposal-stats";
import { compactRow } from "@/lib/mcp/compact-rows";
import { APPROVAL_TABS, KIND_LABELS, type ApprovalItem, type ApprovalKind } from "@/lib/approvals";
import { appUrl, approvalRowUrl, autoReviewUrl, batchUrl, fileItemUrl, pauseUrl, proposalUrl } from "@/lib/approval-links";
import { autoApplyOverview, listAutoReview } from "@/lib/app-domain/auto-apply";
import { pauseErrorsLine, type AutoErrorSummary } from "@/lib/auto-apply";
import { changesForAi } from "@/lib/proposal-changes";
import { HEBREW } from "@/lib/i18n/outgoing";
import he from "@/messages/he.json";

// "אישורים" from Claude (2.11.2026, Ariel): "as if I were working inside
// the app". Three tools:
//
//   list_approvals             what waits on the person, as the screen
//                              shows it, each row with a direct link and
//                              the decision it offers;
//   decide_approval            approve or reject one row (a task to sign,
//                              an exception, a rule, a procedure, a plan,
//                              a summary, the extraction guide, a process
//                              step, Ankora's own file);
//   decide_knowledge_proposals approve, reject, "already in the file" or
//                              "make it a task" for proposals to a file;
//                              "תקין" or "ביטול" for an item that entered
//                              a file on its own (3.11.2026).
//
// Every decision is taken only on a row that is waiting on this person
// right now (lib/app-domain/mcp-approvals.ts re-reads the list), and goes
// through the same domain function as the button on the screen, with the
// same checks and the same audit row.

const KINDS = APPROVAL_TABS.map((t) => t.key).filter((k): k is ApprovalKind => k !== "all") as [ApprovalKind, ...ApprovalKind[]];

/// Proposals decided in one call. A batch is rarely longer, and each one
/// is a separate decision with its own audit row.
const MAX_PROPOSALS = 25;

/// The decisions on an item that entered a file on its own ("תקין",
/// "ביטול"), as against those on a proposal still waiting.
const AUTO_DECISIONS: readonly string[] = ["reviewed_ok", "revert"] satisfies AutoAppliedDecision[];

/// In the overview (no client, no kind) a proposal is its headline and link
/// only: in full, the proposals made most of the answer (up to 650KB, 9.12.2026).
/// With a client or a kind they come back in full, to recommend and decide.
function serializeProposalShort(base: string, p: ProposalForAi) {
  return {
    proposalId: p.id,
    ...(p.hiddenFor ? { hidden: `פריט רגיש. רק ${p.hiddenFor} רואה אותו ומחליט עליו.` } : { says: p.headline }),
    url: proposalUrl(base, p.clientId, p.id),
  };
}

function serializeProposal(base: string, p: ProposalForAi) {
  return {
    proposalId: p.id,
    kind: p.kind,
    action: p.action,
    ...(p.hiddenFor
      ? { hidden: `פריט רגיש. רק ${p.hiddenFor} רואה אותו ומחליט עליו.` }
      : {
          says: p.headline,
          why: p.reason,
          quote: p.quote,
          flags: p.flags.length ? p.flags : undefined,
          alreadyInFile: p.alreadyInFile ?? undefined,
          changes: p.changes ?? undefined,
          approveAlone: p.aloneBecause ?? undefined,
        }),
    url: proposalUrl(base, p.clientId, p.id),
  };
}

/// What caused a pause, in the screen's line ("3 טעויות: 2 עריכות (תפקיד),
/// 1 מחיקה"). The tools speak Hebrew, as the rest of list_approvals does.
function pauseErrorsHe(types: AutoErrorSummary["types"]): string | undefined {
  const fieldWords = he.knowledge.auto.errorFields as Record<string, string>;
  return (
    pauseErrorsLine(
      {
        type: (type, count) => HEBREW.root(`knowledge.auto.errorTypes.${type}`, { count }),
        field: (f) => fieldWords[f] ?? null,
        line: (count, parts) => HEBREW.root("knowledge.auto.pauseErrors", { count, parts }),
      },
      types.map((e) => ({ type: e.type, count: e.count, fields: e.fields.map((f) => f.field) }))
    ) ?? undefined
  );
}

function serializeItem(base: string, i: ApprovalItem, timeZone: string, proposals: ProposalForAi[] | undefined, short: boolean) {
  return {
    kind: i.kind,
    kindLabel: KIND_LABELS[i.kind],
    id: i.id,
    client: i.clientName,
    title: i.title,
    detail: i.detail ?? undefined,
    waitingSince: localDateKey(i.since, timeZone),
    by: i.by ?? undefined,
    recommend: i.recommend ? `${i.recommend.text}${i.recommend.why ? `. ${i.recommend.why}` : ""}` : undefined,
    blocked: i.blocked ?? undefined,
    // A procedure held back: each check it fails, as the client's file says it.
    failing: i.failing?.length ? i.failing : undefined,
    // An agent's client addition: the block diff against the version in use.
    blockChanges: i.kind === "agent" && i.preview ? i.preview.sections.flatMap((sec) => sec.lines) : undefined,
    // A procedure: the lessons still open on its process (appliedLessonIds).
    openLessons: i.openLessons?.length ? i.openLessons.map((l) => ({ id: l.id, lesson: l.body, fromVersion: l.version })) : undefined,
    // What decide_approval can do with it, in the screen's own words.
    // Always present, null when the row has no such button here (a process
    // step fixed on the process, a batch decided proposal by proposal), so
    // "no button" is said rather than left out.
    approve: i.actions.approve ?? null,
    reject: i.actions.reject ? { label: i.actions.reject.label, needsReason: i.actions.reject.note } : null,
    elsewhere: !i.actions.approve && !i.actions.reject && i.kind !== "knowledge" ? (i.go ? `${i.go.label}: ${appUrl(base, i.go.href)}` : "Decided on its own screen; open the link.") : undefined,
    url: approvalRowUrl(base, i),
    // A batch's own place is its card on the review, not the tab.
    openItem: i.kind === "knowledge" && i.clientId ? batchUrl(base, i.clientId, i.id) : appUrl(base, i.href),
    proposals: proposals?.map((p) => (short ? serializeProposalShort(base, p) : serializeProposal(base, p))),
  };
}

export function registerApprovalTools(server: McpServer): void {
  server.registerTool(
    "list_approvals",
    {
      title: "List what waits on my approval",
      description:
        'What waits on the signed-in person\'s decision, as Ankora\'s "אישורים" screen shows it: tasks sent for sign-off, exceptions, rules, procedures, process decisions, Ankora\'s own file, proposals to client files (with each proposal), task plans, monthly summaries, the extraction guide and signed PDFs to check, each with a direct link. Give the user the links as they are; never build one by hand. By default the person\'s own rows; `everyone` adds the meetings other people sent; a client shows all of that client\'s. ' +
        FIELD_NOTES_SENTENCE,
      inputSchema: z.object({
        client: z.string().optional().describe("Only this client, as the user said it."),
        kind: z.enum(KINDS).optional().describe("Only this kind of row."),
        everyone: z.boolean().optional().describe('Also the rows waiting on other people (the screen\'s "של כולם").'),
      }),
      annotations: TOOL_ANNOTATIONS.list_approvals,
    },
    async (args: { client?: string; kind?: ApprovalKind; everyone?: boolean }, ctx: ServerContext) => {
      try {
        const actor = actorOf(ctx);
        let clientId: string | null = null;
        if (args.client?.trim()) {
          const client = await lookupClient(actor, args.client);
          if (!client.ok) return toolText(client.message);
          clientId = client.value.id;
        }
        const base = appBaseUrl();
        const { items, proposals } = await listApprovalsForAi(actor, { clientId, kind: args.kind ?? null, everyone: args.everyone ?? false });
        const sorted = [...items].sort((a, b) => Number(!!b.blocking) - Number(!!a.blocking) || a.since.getTime() - b.since.getTime());
        // 3.11.2026: what entered a file on arrival and waits for a look.
        const auto = !args.kind || args.kind === "knowledge" ? await listAutoReview(actor, { clientId, forAi: true }) : [];
        // 17.11.2026: for a manager, the kinds and clients sent back to a
        // person, each with the link to its row. A kind's pause holds for
        // every client, so a client filter keeps it. Lifting stays on the
        // screen: the manager checks the bar there.
        const overview = !args.kind || args.kind === "knowledge" ? await autoApplyOverview(actor, { forAi: true }) : null;
        const pauses = (overview?.pauses ?? []).filter((p) => !clientId || p.scope === "KIND" || p.clientId === clientId);
        const short = !clientId && !args.kind;
        return toolJson(withFieldNotes({
          count: sorted.length,
          screen: appUrl(base, "/app/approvals"),
          ...(short ? { proposalsInBrief: true } : {}),
          approvals: sorted.map((i) => serializeItem(base, i, actor.timezone, proposals.get(i.id), short)),
          enteredAutomatically: auto.length
            ? auto.map((a) => ({
                proposalId: a.id,
                client: a.clientName,
                kind: a.kindLabel,
                says: a.headline,
                action: a.action,
                changes: !short && a.changes?.length ? changesForAi(a.changes) : undefined,
                author: a.author ?? undefined,
                enteredOn: localDateKey(a.decidedAt, actor.timezone),
                why: short ? undefined : a.why,
                url: autoReviewUrl(base, a.clientId, a.id),
                result: a.resultId ? fileItemUrl(base, a.clientId, a.resultId) : undefined,
                decisions: a.revertible ? ["reviewed_ok", "revert"] : ["reviewed_ok"],
              }))
            : undefined,
          autoApplyPauses: pauses.length
            ? pauses.map((p) => ({
                pauseId: p.id,
                scope: p.scope,
                label: p.label,
                since: localDateKey(p.since, actor.timezone),
                reason: p.reason,
                errors: pauseErrorsHe(p.breakdown.types),
                decisionsSince: p.decisions,
                approvedAsIs: p.approvedAsIs,
                url: pauseUrl(base, p),
              }))
            : undefined,
        }, LIST_APPROVALS_NOTES));
      } catch (err) {
        console.error("[mcp] list_approvals failed", err);
        return toolFailure(err);
      }
    }
  );

  server.registerTool(
    "decide_approval",
    {
      title: "Approve or reject a row on my approvals",
      description:
        "Carries out the decision on one row from list_approvals, exactly as its button on the screen does: approving a task signs and closes it (rejecting sends it back to work), an exception is approved or rejected, a rule approved or removed, a procedure or a plan approved, a summary approved for the portal or discarded, a guide version approved or rejected, a process decision carried out, Ankora's own items confirmed. Pass `kind` and `id` exactly as list_approvals returned them. A row that is no longer waiting on the user is refused. Proposals to a client file are decided with decide_knowledge_proposals. Before calling, tell the user what the row is and what the decision will do, and call only after they said so: the decision is real and others see it.",
      inputSchema: z.object({
        kind: z.enum(KINDS).describe("The row's kind, from list_approvals."),
        id: z.string().min(1).describe("The row's id, from list_approvals. Never typed or guessed."),
        decision: z.enum(["approve", "reject"]),
        reason: z.string().optional().describe("Why, in a line. Required where the row says `needsReason` (rejecting an exception or a guide version); kept with the decision otherwise where the screen keeps one."),
        appliedLessonIds: z.array(z.string()).optional().describe("Approving a procedure: the ids of the row's `openLessons` this version covers, as the user said. They close as applied in this version; the rest stay open."),
      }),
      annotations: TOOL_ANNOTATIONS.decide_approval,
    },
    async (args: { kind: ApprovalKind; id: string; decision: "approve" | "reject"; reason?: string; appliedLessonIds?: string[] }, ctx: ServerContext) => {
      try {
        const actor = actorOf(ctx);
        const base = appBaseUrl();
        if (args.kind === "knowledge") return toolText("Proposals to a client file are decided one by one with decide_knowledge_proposals, by their proposalId from list_approvals.");
        const row = await findApprovalForAi(actor, args.kind, args.id);
        if (!row) return toolText("No row with this kind and id is waiting on you: the id is wrong, it was already decided, or it waits on someone else. Call list_approvals for what waits now. Nothing was changed.");
        const offered = args.decision === "approve" ? row.actions.approve : row.actions.reject?.label;
        if (!offered) {
          const where = row.go ? ` ${row.go.label}: ${appUrl(base, row.go.href)}` : ` Open it: ${appUrl(base, row.href)}`;
          return toolText(`This row has no "${args.decision}" here.${row.blocked ? ` ${row.blocked}` : ""}${where}. Nothing was changed.`);
        }
        if (args.decision === "reject" && row.actions.reject?.note && !args.reason?.trim()) {
          return toolText("Rejecting this needs a reason in a line. Ask the user why, then call again with `reason`. Nothing was changed.");
        }
        if (args.appliedLessonIds?.length && row.kind !== "procedure") return toolText("`appliedLessonIds` is only for approving a procedure. Nothing was changed.");
        await decideApproval(actor, { kind: row.kind, id: row.id, version: row.version, decision: args.decision, note: args.reason, clientId: row.clientId, op: row.op ?? null, lessonIds: args.appliedLessonIds });
        const stillOpen = row.kind === "procedure" ? (row.openLessons ?? []).filter((l) => !args.appliedLessonIds?.includes(l.id)).length : 0;
        return toolJson({
          done: true,
          did: offered,
          lessonsApplied: args.appliedLessonIds?.length || undefined,
          lessonsStillOpen: stillOpen || undefined,
          kind: KIND_LABELS[row.kind],
          title: row.title,
          client: row.clientName,
          url: appUrl(base, row.href),
        });
      } catch (err) {
        console.error("[mcp] decide_approval failed", err);
        return toolFailure(err);
      }
    }
  );

  server.registerTool(
    "decide_knowledge_proposals",
    {
      title: "Decide proposals to a client file",
      description:
        'Decides proposals to a client file, each as its own button on the review card: "approve" puts it in the file, "reject" drops it (needs `reason`), "already_in_file" closes it against the item already there and adds its source (only for a proposal list_approvals shows with `alreadyInFile`, as the card offers it only then), "already_done" closes a task proposal whose work was done already or is part of another task, with no task opened and not counted as a rejection (only for a proposal of kind task; `reason` may say what was done or which task covers it), "task" opens a task from it instead (assigned to the user, due in three business days). Pass `proposalId`s exactly as list_approvals or propose_knowledge returned them. A proposal marked `approveAlone` (it changes an item in the file, may be a duplicate, or was flagged) is approved only in a call of its own, after the user read it. Each proposal is decided separately: one that fails is reported and the rest go on. For an item under `enteredAutomatically`, "reviewed_ok" marks it right ("תקין") and "revert" takes it out of the file again ("ביטול"), as its buttons do; only the decisions its row lists are accepted. Approving a process proposal also approves the procedure it brought when the user approves procedures of that client (a manager, or its account manager), the client has no separation of duties, and the procedure passes every check against the client\'s rules; otherwise the process enters as a draft. Before calling, tell the user which proposals and what will happen, and call only after they said so. ' +
        FIELD_NOTES_SENTENCE,
      inputSchema: z.object({
        proposalIds: z.array(z.string().min(1)).min(1).max(MAX_PROPOSALS).describe("The proposals, by proposalId. Never typed or guessed."),
        decision: z.enum(["approve", "reject", "already_in_file", "already_done", "task", "reviewed_ok", "revert"]),
        reason: z.string().optional().describe("Why they are rejected, in a line. Required for reject. For already_done, optional: what was done, or which task covers it."),
      }),
      annotations: TOOL_ANNOTATIONS.decide_knowledge_proposals,
    },
    async (args: { proposalIds: string[]; decision: ProposalDecision | AutoAppliedDecision; reason?: string }, ctx: ServerContext) => {
      try {
        const actor = actorOf(ctx);
        const base = appBaseUrl();
        if (args.decision === "reject" && !args.reason?.trim()) return toolText("Rejecting needs a reason in a line. Ask the user why, then call again with `reason`. Nothing was changed.");
        const ids = [...new Set(args.proposalIds.map((id) => id.trim()).filter(Boolean))];
        const done: { proposalId: string; says: string; url: string; task?: string; procedure?: string }[] = [];
        const failed: { proposalId: string; error: string }[] = [];
        for (const id of ids) {
          try {
            if (args.decision === "approve" && ids.length > 1) {
              const alone = await proposalAloneBecause(id);
              if (alone) throw new Error(`Approved only on its own (${alone}). Show it to the user, then call again with this id alone.`);
            }
            if (AUTO_DECISIONS.includes(args.decision)) {
              const r = await decideAutoAppliedForAi(actor, id, args.decision as AutoAppliedDecision);
              done.push({
                proposalId: id,
                says: r.headline,
                // Its row under "נכנס אוטומטית": the card of its batch is closed.
                url: autoReviewUrl(base, r.clientId, id),
                ...(r.resultId ? { result: fileItemUrl(base, r.clientId, r.resultId) } : {}),
              });
              continue;
            }
            const r = await decideProposalForAi(actor, id, args.decision as ProposalDecision, args.reason ?? null);
            done.push({
              proposalId: id,
              says: r.headline,
              // The proposal on its card. Once every proposal of a batch is
              // decided the card leaves the review, so the result is below.
              url: proposalUrl(base, r.clientId, id),
              ...(r.resultId ? { result: appUrl(base, `/app/clients/${encodeURIComponent(r.clientId)}?tab=file#item-${r.resultId}`) } : {}),
              ...(r.taskId ? { task: appUrl(base, `/app/tasks/${r.taskId}`) } : {}),
              // 3.11.2026: the procedure it brought, approved with it or not.
              ...(r.procedure
                ? {
                    procedure: r.procedure.approved
                      ? `Approved too (procedure version ${r.procedure.version}): the process is active and runs.`
                      : `Not approved, the process entered as a draft: ${r.procedure.reason}`,
                  }
                : {}),
            });
          } catch (err) {
            failed.push({ proposalId: id, error: err instanceof Error ? err.message : "Something went wrong." });
          }
        }
        return toolJson(withFieldNotes({ decision: args.decision, done: done.length, failed: failed.length, results: done, errors: failed.length ? failed : undefined }, DECIDE_PROPOSALS_NOTES));
      } catch (err) {
        console.error("[mcp] decide_knowledge_proposals failed", err);
        return toolFailure(err);
      }
    }
  );

  // 3.11.2026, Ariel: measure the extraction's history before deciding
  // which kinds of proposals could skip a person (lib/app-domain/proposal-stats.ts).
  server.registerTool(
    "get_proposal_stats",
    {
      title: "Measure how proposals to client files ended",
      description:
        'Managers only. How every proposal to a client file ended, for measuring which kinds are approved as they come and which are edited or rejected: `groups` counts them by kind and action, and `rows: true` adds one row per proposal. Metadata only: no proposal text, reason, quote or rejection reason is returned, and clients appear as opaque keys (L1, L2...). Proposals of a client marked "בלי AI" are left out and only counted. Rows are the heavy part of this tool: answer from `groups` when they are enough, and narrow rows with `since` and `via`. ' +
        FIELD_NOTES_SENTENCE,
      inputSchema: z.object({
        since: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Only proposals that arrived on or after this day, YYYY-MM-DD. Omit for all of them."),
        via: z.enum(["MCP", "SCREEN"]).optional().describe("MCP: sent by Claude (the extraction). SCREEN: typed on the screen. Omit for both."),
        rows: z.boolean().optional().describe("Also return one row per proposal."),
        limit: z.number().int().min(1).max(500).optional().describe("Rows per call, up to 500 (default 200)."),
        offset: z.number().int().min(0).optional().describe("Rows to skip: the `nextOffset` of the previous call."),
      }),
      annotations: TOOL_ANNOTATIONS.get_proposal_stats,
    },
    async (args: { since?: string; via?: "MCP" | "SCREEN"; rows?: boolean; limit?: number; offset?: number }, ctx: ServerContext) => {
      try {
        const actor = actorOf(ctx);
        const out = await proposalStatsForAi(actor, {
          since: args.since ? new Date(`${args.since}T00:00:00Z`) : null,
          via: args.via ?? null,
          rows: args.rows ?? false,
          limit: args.limit,
          offset: args.offset,
        });
        return toolJson(withFieldNotes(out.rows ? { ...out, rows: out.rows.map(compactRow) } : out, PROPOSAL_STATS_NOTES));
      } catch (err) {
        console.error("[mcp] get_proposal_stats failed", err);
        return toolFailure(err);
      }
    }
  );
}
