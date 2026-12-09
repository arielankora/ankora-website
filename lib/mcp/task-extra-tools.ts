import "server-only";
import { aiExcludedTaskIds } from "@/lib/app-domain/ai-exclusion-db";
import { z } from "zod";
import type { McpServer, ServerContext } from "@modelcontextprotocol/server";
import type { User } from "@prisma/client";
import { actorFromAuthInfo } from "@/lib/mcp/auth";
import { PortalUserOnStaffConnectorError, toolFailure, toolJson, toolText } from "@/lib/mcp/errors";
import { lookupClient, lookupTask, lookupTaskById } from "@/lib/mcp/lookup";
import { describeResolveFailure, resolveByName } from "@/lib/mcp/resolve";
import { addTaskComment, assignableUsers, createTask, getTaskDetail, recordClientApproval, removeTaskSteps, setStepEvidenceLink, setTaskProcess, updateTask } from "@/lib/app-domain/tasks";
import { APPROVAL_HOWS, readApprovalEvidence } from "@/lib/step-approval";
import { readRunBrief, runBriefText } from "@/lib/process-runs";
import { canSendToAi } from "@/lib/knowledge";
import { createDecision, listDecisionsForClient } from "@/lib/app-domain/decisions";
import { localDateKey, localDateTimeToUtc } from "@/lib/timezone";
import { READ_ONLY, TOOL_ANNOTATIONS, WRITES } from "@/lib/mcp/annotations";
import { taskUrl } from "@/lib/mcp/serialize";
import { waitViews } from "@/lib/mail-scan/waits";
import { FIELD_NOTES_SENTENCE, withFieldNotes } from "@/lib/mcp/field-notes";
import { GET_TASK_NOTES } from "@/lib/mcp/tool-field-notes";
import { clientDecisionUrl } from "@/lib/approval-links";
import { appBaseUrl } from "@/lib/email-templates";
import { PlanVersionConflictError, applyPlanSteps, getTaskPlans, saveTaskPlan, type TaskPlanRow } from "@/lib/app-domain/task-plans";
import { VENDOR_NAME_REQUIRED_MESSAGE, decideVendorCheck, decidedVendorCheck } from "@/lib/app-domain/vendor-detections";
import { VENDOR_CHECK_NEXT } from "@/lib/mcp/vendor-check";
import { prisma } from "@/lib/prisma";
import { AI_EXCLUDED_TOOL_MESSAGE } from "@/lib/ai-exclusion";
import { MAX_PLAN_LENGTH, MAX_PLAN_STEPS, TaskPlanRuleError } from "@/lib/task-plan-rules";
import { shareTask } from "@/lib/app-domain/task-share";
import { MAX_SHARE_NOTE } from "@/lib/task-share-message";

// MCP tasks, second pass (NUX handover, 3.10.2026).
//
// The first task tools (create_task, update_task, list_tasks) covered the
// fields a person sets in the drawer. Running a real project through
// Claude needed the rest of what the task screen already does: read one
// task in full, tick its steps, leave a note in its thread, and ask the
// client a question through the portal's decisions. Every tool here calls
// lib/app-domain/* exactly like lib/mcp/tools.ts does, so client scoping,
// the close rule and the audit trail come from the same functions the
// screens use. Nothing here takes a raw id from the model.

/// Steps added in one call. Same ceiling as create_task's `steps`.
const MAX_STEPS = 15;
/// Comments returned by get_task. The thread can be long; the model needs
/// the recent conversation, not the archive.
const MAX_COMMENTS = 20;
/// Mirrors MAX_OPTIONS in lib/app-domain/decisions.ts. Checked here as
/// well so a refused call says why instead of reaching the domain's
/// plain Error, which the MCP error mapper reports as unexpected.
const MIN_OPTIONS = 2;
const MAX_OPTIONS = 3;

const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");

export function actorOf(ctx: ServerContext): User {
  const actor = actorFromAuthInfo(ctx.http?.authInfo);
  // A portal user on the staff connector gets pointed at their own one
  // rather than a run of generic refusals (see lib/mcp/portal-tools.ts).
  if (actor.role === "CLIENT_USER") throw new PortalUserOnStaffConnectorError();
  return actor;
}

/// Shekels as the model says them, to agorot as the database stores them.
/// Rounded, because 0.1 + 0.2 is not a price anyone agreed to.
export function shekelsToMinor(amount: number | undefined | null): number | null {
  if (amount === undefined || amount === null) return null;
  return Math.round(amount * 100);
}

/// Finds the task a tool is about, inside what this actor may see.
///
/// By exact id when the model has one (the "קדם עם קלוד" prompt carries
/// it, because titles repeat), otherwise by title, with the client name
/// narrowing the search. The id is checked against client access exactly
/// like a title is, so it opens nothing a title would not.
export async function findTask(actor: User, args: { task?: string; taskId?: string; client?: string; includeDone?: boolean }) {
  if (args.taskId?.trim()) return lookupTaskById(actor, args.taskId);
  if (!args.task?.trim()) {
    return { ok: false as const, message: "Say which task: pass its title in `task`, or its id in `taskId`." };
  }
  let clientId: string | undefined;
  if (args.client) {
    const client = await lookupClient(actor, args.client);
    if (!client.ok) return { ok: false as const, message: client.message };
    clientId = client.value.id;
  }
  return lookupTask(actor, args.task, { clientId, includeClosed: args.includeDone });
}

export const TASK_ARGS = {
  task: z.string().optional().describe("The task's title, or enough of it to identify it. Not needed when `taskId` is given."),
  taskId: z
    .string()
    .optional()
    .describe("The task's exact id, when you have it (an Ankora prompt or an earlier tool result gives it). Preferred over the title: titles can repeat."),
  client: z.string().optional().describe("Client name, to disambiguate when several tasks share a title."),
};

/// A plan as the model reads it. Dates as the user's calendar day.
function serializePlan(p: TaskPlanRow, timeZone: string) {
  return {
    version: p.version,
    status: p.status,
    plan: p.body,
    steps: p.steps,
    writtenVia: p.origin === "MCP" ? "Claude" : "Ankora app",
    savedBy: p.createdBy?.name ?? null,
    savedOn: localDateKey(p.createdAt, timeZone),
    approvedBy: p.approvedBy?.name ?? null,
    approvedOn: p.approvedAt ? localDateKey(p.approvedAt, timeZone) : null,
    changeNote: p.changeNote,
    stepsCopiedToTask: p.stepsAppliedAt !== null,
  };
}

type RunStep = {
  id: string;
  requiresApproval: boolean;
  supervisor: { name: string } | null;
  approvedBy: { name: string } | null;
  approvalContactId: string | null;
  approvalEvidence: unknown;
  evidenceLink: string | null;
};

/// What get_task says about a run of a process: the process, whether its
/// steps take a link to evidence (a client with audit requirements), and
/// per step who approves it at Ankora or at the client and what was
/// recorded. A step approved at the client closes only with
/// set_task_step's clientApproval.
async function runFacts(
  actorId: string,
  task: { processId: string | null; parentId: string | null; client: { auditRequirements: boolean } },
  steps: RunStep[]
) {
  const process = task.processId
    ? await prisma.process.findUnique({ where: { id: task.processId }, select: { code: true, title: true, sensitivity: true, audience: true, audienceUserIds: true } })
    : null;
  const contactIds = [...new Set(steps.map((s) => s.approvalContactId).filter((x): x is string => !!x))];
  const contacts = contactIds.length
    ? await prisma.clientContact.findMany({ where: { id: { in: contactIds } }, select: { id: true, role: true, endedAt: true, sensitivity: true, audience: true, audienceUserIds: true, person: { select: { name: true } } } })
    : [];
  // A restricted contact's name stays out of the model, as in get_process.
  const byId = new Map(contacts.map((c) => [c.id, { name: canSendToAi(c, actorId) ? (c.person.name ?? c.role ?? null) : null, endedAt: c.endedAt }]));
  const evidenceLinks = !!process && !task.parentId && task.client.auditRequirements;
  return {
    // QA level 3, 6.12.2026: a sensitive process, or one restricted to
    // others, keeps its title out of the model, as in list_processes.
    runOf: process ? (canSendToAi(process, actorId) ? { code: process.code, title: process.title } : { code: process.code, title: null, hidden: true as const }) : null,
    evidenceLinks,
    step(s: RunStep) {
      const contact = s.approvalContactId ? byId.get(s.approvalContactId) : undefined;
      const recorded = readApprovalEvidence(s.approvalEvidence);
      return {
        ...(s.requiresApproval ? { approverAtAnkora: s.supervisor?.name ?? null, approvedBy: s.approvedBy?.name ?? null } : {}),
        ...(contact
          ? {
              approverAtClient: contact.name,
              ...(contact.endedAt ? { approverLeftOn: contact.endedAt.toISOString().slice(0, 10) } : {}),
              clientApproval: recorded ? { at: recorded.at, how: recorded.how, link: recorded.link ?? null } : null,
            }
          : {}),
        ...(evidenceLinks ? { evidenceLink: s.evidenceLink } : {}),
      };
    },
  };
}

/// A refusal the user should hear in the domain's own words. Anything else
/// goes through toolFailure, which never echoes an unexpected error.
function planRefusal(err: unknown) {
  if (err instanceof TaskPlanRuleError) return { content: [{ type: "text" as const, text: err.message }], isError: true as const };
  return null;
}

export function registerTaskExtraTools(server: McpServer): void {
  server.registerTool(
    "get_task",
    {
      title: "Read one task in full",
      description:
        "Reads one Ankora task with everything on it: details, owner, supervisor and approval, portal visibility and outcome, what it is waiting on, its steps with their status, recent comments, the time logged against it, and its current work plan. Use it to answer 'where does X stand'. Identify the task by its title. The result includes `url`, the task's address in the Ankora app: quote it exactly when the user wants a link (it needs an Ankora staff sign-in; clients cannot open it). " + FIELD_NOTES_SENTENCE,
      inputSchema: z.object({
        ...TASK_ARGS,
        includeDone: z.boolean().optional().describe("Look among completed and archived tasks too."),
      }),
      annotations: READ_ONLY,
    },
    async (args: { task?: string; taskId?: string; client?: string; includeDone?: boolean }, ctx: ServerContext) => {
      try {
        const actor = actorOf(ctx);
        const found = await findTask(actor, args);
        if (!found.ok) return toolText(found.message);

        const detail = await getTaskDetail(actor, found.value.id);
        if (!detail) return toolText("That task is not available to this user.");
        const { task, subtasks, thread, time } = detail;
        const tz = actor.timezone;
        const plans = task.parentId ? null : await getTaskPlans(actor, task.id);

        const run = await runFacts(actor.id, task, subtasks);
        // Stage 2 of "התיבות שלי" (27.11.2026): what it, and each step,
        // waits for by email.
        const waits = await waitViews([task.id, ...subtasks.map((s) => s.id)], actor.id);
        const emailWait = (id: string) => {
          const w = waits.get(id);
          if (!w || w.state === "stopped") return undefined;
          return { state: w.state, to: w.sentTo, sentAt: w.sentAt, remindAt: w.remindAt, replyFrom: w.replyFrom, replyAt: w.replyAt, followedBy: w.mine ? "you" : "a colleague" };
        };

        const comments = thread
          .filter((e) => e.kind === "comment")
          .slice(0, MAX_COMMENTS)
          .map((e) => ({
            by: e.actorName,
            at: e.at.toISOString(),
            text: "body" in e ? e.body : "",
          }));

        return toolJson(withFieldNotes({
          id: task.id,
          url: taskUrl(appBaseUrl(), task.id),
          title: task.title,
          client: task.client.name,
          status: task.status,
          priority: task.priority,
          category: task.category?.name ?? null,
          assignedTo: task.assignedTo?.name ?? null,
          supervisor: task.supervisor?.name ?? null,
          requiresApproval: task.requiresApproval,
          approvedBy: task.approvedBy?.name ?? null,
          dueDate: task.dueDate ? localDateKey(task.dueDate, tz) : null,
          details: task.description,
          // A run's procedure (runs opened since 14.11.2026), as text.
          procedure: readRunBrief(task.runBrief) ? runBriefText(readRunBrief(task.runBrief)!) : null,
          clientVisible: task.clientVisible,
          clientTitle: task.clientTitle,
          clientRequest: task.clientRequest,
          mappingTask: task.mappingTask,
          outcome: task.clientOutcome,
          waitingOn: task.blockedOn,
          waitingReason: task.blockedReason,
          waitingSince: task.blockedSince ? localDateKey(task.blockedSince, tz) : null,
          waitingOnEmail: emailWait(task.id),
          // A run of a process (processes redesign, 14.11.2026): which
          // process, and on each step who approves it and what was written
          // down. Link a task to a process with set_task_process.
          runOf: run.runOf,
          evidenceLinks: run.evidenceLinks,
          steps: subtasks.map((s) => ({
            title: s.title,
            status: s.status,
            assignedTo: s.assignedTo?.name ?? null,
            ...run.step(s),
            waitingOnEmail: emailWait(s.id),
          })),
          stepsDone: subtasks.filter((s) => s.status === "DONE").length,
          stepsTotal: subtasks.filter((s) => s.status !== "ARCHIVED").length,
          comments,
          loggedMinutes: Math.round(time.totalSeconds / 60),
          // "קדם עם קלוד": the current work plan, or null. Read and save
          // it with get_task_plan and save_task_plan.
          plan: plans?.current ? serializePlan(plans.current, tz) : null,
        }, GET_TASK_NOTES));
      } catch (err) {
        console.error("[mcp] get_task failed", err);
        return toolFailure(err);
      }
    }
  );

  server.registerTool(
    "add_task_steps",
    {
      title: "Add steps to a task",
      description:
        "Adds checklist steps under an existing, unfinished task, in order. Steps are internal and never shown on the client's portal. Calling this twice adds the steps twice, so confirm before retrying.",
      inputSchema: z.object({
        ...TASK_ARGS,
        steps: z.array(z.string().min(1)).min(1).max(MAX_STEPS).describe(`One-line step titles, up to ${MAX_STEPS}.`),
      }),
      annotations: WRITES,
    },
    async (args: { task?: string; taskId?: string; client?: string; steps: string[] }, ctx: ServerContext) => {
      try {
        const actor = actorOf(ctx);
        const found = await findTask(actor, args);
        if (!found.ok) return toolText(found.message);

        const created: string[] = [];
        for (const step of args.steps) {
          try {
            await createTask(actor, { clientId: found.value.clientId, title: step, parentId: found.value.id });
            created.push(step);
          } catch (err) {
            console.error("[mcp] add_task_steps step failed", err);
            return toolJson({
              task: found.value.name,
              added: created,
              warning: `Stopped at "${step}". The steps listed in 'added' exist; add only the remaining ones if you retry.`,
            });
          }
        }
        return toolJson({ task: found.value.name, added: created });
      } catch (err) {
        console.error("[mcp] add_task_steps failed", err);
        return toolFailure(err);
      }
    }
  );

  server.registerTool(
    "replace_task_steps",
    {
      title: "Replace a task's steps",
      description:
        "Replaces the checklist steps of an existing, unfinished task with a new list, in order. Steps already done, and steps with time logged against them, are kept and reported, never removed; every other step is removed. Use it when the way a process is run has changed and the old steps no longer describe it. Running it twice with the same list leaves the same result.",
      inputSchema: z.object({
        ...TASK_ARGS,
        steps: z
          .array(z.string().min(1))
          .min(1)
          .max(MAX_STEPS)
          .describe(`The new one-line step titles, in order, up to ${MAX_STEPS}.`),
      }),
      annotations: TOOL_ANNOTATIONS.replace_task_steps,
    },
    async (args: { task?: string; taskId?: string; client?: string; steps: string[] }, ctx: ServerContext) => {
      try {
        const actor = actorOf(ctx);
        const found = await findTask(actor, args);
        if (!found.ok) return toolText(found.message);

        const detail = await getTaskDetail(actor, found.value.id);
        if (!detail) return toolText("That task is not available to this user.");
        if (detail.task.parentId) return toolText(`"${found.value.name}" is itself a step. Name the task it belongs to.`);

        const result = await removeTaskSteps(
          actor,
          found.value.id,
          detail.subtasks.map((s) => s.id)
        );

        // A kept step whose title is already in the new list stays as
        // that step; adding it again would show it twice.
        const keptTitles = new Set(result.kept.map((s) => s.title.trim()));
        const added: string[] = [];
        for (const step of args.steps) {
          if (keptTitles.has(step.trim())) continue;
          try {
            await createTask(actor, { clientId: found.value.clientId, title: step, parentId: found.value.id });
            added.push(step);
          } catch (err) {
            console.error("[mcp] replace_task_steps step failed", err);
            return toolJson({
              task: found.value.name,
              removed: result.removed.map((s) => s.title),
              kept: result.kept,
              added,
              warning: `Stopped at "${step}". The old steps are already removed; run replace_task_steps again with the same list to finish.`,
            });
          }
        }
        return toolJson({
          task: found.value.name,
          removed: result.removed.map((s) => s.title),
          kept: result.kept.map((s) => ({
            title: s.title,
            why: s.why === "done" ? "already done" : "has time logged against it",
          })),
          added,
        });
      } catch (err) {
        console.error("[mcp] replace_task_steps failed", err);
        return toolFailure(err);
      }
    }
  );

  // "קדם עם קלוד" (10.10.2026): the task's work plan.
  //
  // The flow: a person copies a prompt from the task screen, Claude writes
  // a plan with them, and saves it here only once they have agreed to it.
  // Later Claude reads it back to revise it or carry it out. Versions are
  // never overwritten: a save names the version it was written against,
  // and is refused if somebody saved a newer one in between.
  server.registerTool(
    "get_task_plan",
    {
      title: "Read a task's work plan",
      description:
        "Reads the current work plan of an Ankora task, with its proposed steps and who approved it, plus how many earlier versions exist. Use it before revising or carrying out a plan, and pass its `version` as `baseVersion` when you save. Prefer `taskId` when you have it.",
      inputSchema: z.object({
        ...TASK_ARGS,
        includeDone: z.boolean().optional().describe("Look among completed and archived tasks too."),
        includeHistory: z.boolean().optional().describe("Also return the earlier versions, newest first."),
      }),
      annotations: READ_ONLY,
    },
    async (
      args: { task?: string; taskId?: string; client?: string; includeDone?: boolean; includeHistory?: boolean },
      ctx: ServerContext
    ) => {
      try {
        const actor = actorOf(ctx);
        const found = await findTask(actor, args);
        if (!found.ok) return toolText(found.message);
        const plans = await getTaskPlans(actor, found.value.id);
        if (!plans) return toolText("That task is not available to this user.");
        const tz = actor.timezone;
        return toolJson({
          taskId: found.value.id,
          task: found.value.name,
          client: found.value.clientName,
          url: taskUrl(appBaseUrl(), found.value.id),
          plan: plans.current ? serializePlan(plans.current, tz) : null,
          // What to pass as baseVersion on the next save.
          baseVersion: plans.current?.version ?? 0,
          versions: plans.versions.length,
          ...(args.includeHistory ? { history: plans.versions.slice(1).map((p) => serializePlan(p, tz)) } : {}),
        });
      } catch (err) {
        console.error("[mcp] get_task_plan failed", err);
        return toolFailure(err);
      }
    }
  );

  server.registerTool(
    "save_task_plan",
    {
      title: "Save a task's work plan",
      description:
        `Saves a new version of an Ankora task's work plan. Call it ONLY after the user has explicitly approved the plan in this conversation, and then with approved: true; save with approved: false only when the user asks to keep a draft. The approval is recorded in the signed-in user's name. Pass the full plan text in \`plan\` (light markdown: **bold** section labels and lists, no # headings, up to ${MAX_PLAN_LENGTH} characters) and one short imperative line per numbered step in \`steps\` (up to ${MAX_PLAN_STEPS}). \`baseVersion\` is the version you read: 0 when the task had no plan. If someone saved a newer version meanwhile, nothing is saved and the result says so; read it with get_task_plan, show the user the difference, and ask before saving again. If the task has no steps at all, an approved plan's steps are added to it automatically on save (the result says so); only when it already has steps, ask before apply_task_plan_steps. An approved plan also moves an open task to in progress (\`taskStarted\` says so); a draft changes nothing. The plan itself is internal and never shown to the client.`,
      inputSchema: z.object({
        ...TASK_ARGS,
        plan: z.string().min(1).max(MAX_PLAN_LENGTH).describe("The full plan text."),
        steps: z
          .array(z.string().min(1))
          .max(MAX_PLAN_STEPS)
          .optional()
          .describe("One short line per numbered step of the plan, in order."),
        approved: z.boolean().describe("true only if the user explicitly approved this plan; false saves a draft."),
        baseVersion: z.number().int().min(0).describe("The plan version you read before writing: 0 when there was none."),
        changeNote: z.string().max(300).optional().describe("What changed from the previous version, in one line, in the user's language."),
      }),
      annotations: TOOL_ANNOTATIONS.save_task_plan,
    },
    async (
      args: {
        task?: string;
        taskId?: string;
        client?: string;
        plan: string;
        steps?: string[];
        approved: boolean;
        baseVersion: number;
        changeNote?: string;
      },
      ctx: ServerContext
    ) => {
      try {
        const actor = actorOf(ctx);
        const found = await findTask(actor, args);
        if (!found.ok) return toolText(found.message);
        try {
          const saved = await saveTaskPlan(actor, found.value.id, {
            body: args.plan,
            steps: args.steps,
            approved: args.approved,
            baseVersion: args.baseVersion,
            changeNote: args.changeNote,
            origin: "MCP",
          });
          return toolJson({
            saved: true,
            taskId: found.value.id,
            task: found.value.name,
            url: taskUrl(appBaseUrl(), found.value.id),
            version: saved.version,
            status: saved.status,
            steps: saved.steps,
            // The task had no steps, so the plan's steps were added to it
            // on save: there was nothing to replace and nothing to ask.
            stepsAddedToTask: saved.stepsAppliedAt !== null,
            // The task was OPEN, and an approved plan moves it to
            // IN_PROGRESS on its own (19.10.2026).
            taskStarted: saved.taskStarted,
            ...(saved.vendorCheck ? { vendorCheck: saved.vendorCheck } : {}),
            next:
              [
                saved.vendorCheck ? VENDOR_CHECK_NEXT : null,
                saved.stepsAppliedAt !== null
                  ? "The task had no steps, so the plan's steps were added to it automatically. Tell the user; do not ask about it."
                  : saved.steps.length > 0 && saved.status === "APPROVED"
                    ? "The task already has steps. Ask the user whether to replace its open steps with the plan's (apply_task_plan_steps)."
                    : null,
                saved.taskStarted ? "The task was open, so approving the plan moved it to in progress. Tell the user in one line." : null,
              ]
                .filter(Boolean)
                .join(" ") || null,
          });
        } catch (err) {
          if (err instanceof PlanVersionConflictError) {
            return toolJson({
              saved: false,
              conflict: true,
              latestVersion: err.latestVersion,
              message: "A newer version of this plan was saved after the one you read. Nothing was saved. Read it with get_task_plan, show the user what differs, and ask before saving again with that version as baseVersion.",
            });
          }
          const refusal = planRefusal(err);
          if (refusal) return refusal;
          throw err;
        }
      } catch (err) {
        console.error("[mcp] save_task_plan failed", err);
        return toolFailure(err);
      }
    }
  );

  server.registerTool(
    "apply_task_plan_steps",
    {
      title: "Turn a plan into the task's steps",
      description:
        "Makes the steps of a task's current, approved work plan the task's checklist steps. Open steps that are not in the plan are removed; steps already done, and steps with time logged against them, are always kept and reported. Ask the user before calling it, and tell them that. Running it twice leaves the same steps.",
      inputSchema: z.object({ ...TASK_ARGS }),
      annotations: TOOL_ANNOTATIONS.apply_task_plan_steps,
    },
    async (args: { task?: string; taskId?: string; client?: string }, ctx: ServerContext) => {
      try {
        const actor = actorOf(ctx);
        const found = await findTask(actor, args);
        if (!found.ok) return toolText(found.message);
        try {
          const result = await applyPlanSteps(actor, found.value.id);
          return toolJson({
            taskId: found.value.id,
            task: found.value.name,
            planVersion: result.version,
            added: result.added,
            removed: result.removed.map((s) => s.title),
            kept: result.kept.map((s) => ({
              title: s.title,
              why: s.why === "done" ? "already done" : "has time logged against it",
            })),
          });
        } catch (err) {
          const refusal = planRefusal(err);
          if (refusal) return refusal;
          throw err;
        }
      } catch (err) {
        console.error("[mcp] apply_task_plan_steps failed", err);
        return toolFailure(err);
      }
    }
  );

  server.registerTool(
    "set_task_step",
    {
      title: "Tick or untick a step",
      description:
        "Marks one step of a task as done, or reopens it. Identify the task by its title and the step by its title within that task - step titles repeat across tasks, so the task is always required. On a run of a process, get_task shows each step's approver. A step whose approver is at the client (approverAtClient) is closed only with clientApproval: when and how that person approved, which the user tells you; never invent it. On a run whose evidenceLinks is true, evidenceLink keeps a link to what shows the step was done (an https link; null clears it), with or without done.",
      inputSchema: z.object({
        ...TASK_ARGS,
        step: z.string().describe("The step's title, or enough of it to identify it within this task."),
        done: z.boolean().optional().describe("true to mark it done, false to reopen it. Leave it out to only set evidenceLink."),
        clientApproval: z
          .object({
            at: z.string().describe("The day the client's approver approved, YYYY-MM-DD, not in the future."),
            how: z.enum(APPROVAL_HOWS).describe("How they approved."),
            link: z.string().optional().describe("A link to the approval (the mail, the message), https."),
          })
          .optional()
          .describe("Only for a step whose approver is at the client, with done true. Closes the step."),
        evidenceLink: z.string().nullable().optional().describe("A link to the step's evidence, for a run whose evidenceLinks is true. null clears it."),
      }),
      annotations: { ...WRITES, idempotentHint: true },
    },
    async (
      args: { task?: string; taskId?: string; client?: string; step: string; done?: boolean; clientApproval?: { at: string; how: string; link?: string }; evidenceLink?: string | null },
      ctx: ServerContext
    ) => {
      try {
        const actor = actorOf(ctx);
        const found = await findTask(actor, args);
        if (!found.ok) return toolText(found.message);

        const detail = await getTaskDetail(actor, found.value.id);
        if (!detail) return toolText("That task is not available to this user.");
        const candidates = detail.subtasks
          .filter((s) => s.status !== "ARCHIVED")
          .map((s) => ({ id: s.id, name: s.title }));
        if (candidates.length === 0) return toolText(`"${found.value.name}" has no steps. Add them with add_task_steps.`);

        const step = resolveByName(args.step, candidates);
        if (step.status !== "ok") return toolText(describeResolveFailure(step, "step", candidates));

        if (args.done === undefined && args.evidenceLink === undefined) return toolText("Say done (true or false), evidenceLink, or both.");
        if (args.clientApproval && args.done !== true) return toolText("clientApproval closes the step: send it with done true.");
        if (args.evidenceLink !== undefined) await setStepEvidenceLink(actor, step.match.id, args.evidenceLink);
        const current = detail.subtasks.find((s) => s.id === step.match.id);
        let status = current?.status ?? "OPEN";
        if (args.clientApproval) {
          await recordClientApproval(actor, step.match.id, args.clientApproval);
          status = "DONE";
        } else if (args.done !== undefined) {
          status = (await updateTask(actor, step.match.id, { status: args.done ? "DONE" : "OPEN" })).status;
        }
        const doneCount = detail.subtasks.filter((s) => (s.id === step.match.id ? status === "DONE" : s.status === "DONE")).length;
        return toolJson({
          task: found.value.name,
          step: step.match.name,
          status,
          ...(args.evidenceLink !== undefined ? { evidenceLink: args.evidenceLink?.trim() || null } : {}),
          stepsDone: doneCount,
          stepsTotal: candidates.length,
        });
      } catch (err) {
        console.error("[mcp] set_task_step failed", err);
        return toolFailure(err);
      }
    }
  );

  server.registerTool(
    "set_task_process",
    {
      title: "Mark a task as a run of a process",
      description:
        "Marks an existing task as a run of one of its client's processes (\"this is a run of P3\"), or clears it with process null. The run then counts in the process's runs. When a task the user is working on plainly is one of the client's processes (list_processes), suggest the link and ask before calling. A step of a task, and a work guide, cannot be a run.",
      inputSchema: z.object({
        ...TASK_ARGS,
        process: z.string().nullable().describe('The process code ("P3") or its title, in the task\'s client. null clears the link.'),
      }),
      annotations: TOOL_ANNOTATIONS.set_task_process,
    },
    async (args: { task?: string; taskId?: string; client?: string; process: string | null }, ctx: ServerContext) => {
      try {
        const actor = actorOf(ctx);
        const found = await findTask(actor, args);
        if (!found.ok) return toolText(found.message);
        const task = await prisma.task.findUnique({ where: { id: found.value.id }, select: { clientId: true } });
        if (!task) return toolText("That task is not available to this user.");
        let processId: string | null = null;
        let shown: { code: string; title: string } | null = null;
        if (args.process !== null) {
          // Only what Claude may read (QA level 3, 6.12.2026): a sensitive or
          // restricted process is neither listed nor linked from here.
          const processes = (
            await prisma.process.findMany({
              where: { clientId: task.clientId, deletedAt: null, kind: "PROCESS", status: { not: "RETIRED" } },
              select: { id: true, code: true, title: true, sensitivity: true, audience: true, audienceUserIds: true },
            })
          ).filter((p) => canSendToAi(p, actor.id));
          const byCode = processes.find((p) => p.code.toLowerCase() === args.process!.trim().toLowerCase());
          const candidates = processes.map((p) => ({ id: p.id, name: `${p.code} ${p.title}` }));
          const pick = byCode ? { status: "ok" as const, match: { id: byCode.id, name: `${byCode.code} ${byCode.title}` } } : resolveByName(args.process, candidates);
          if (pick.status !== "ok") return toolText(describeResolveFailure(pick, "process", candidates));
          processId = pick.match.id;
          const p = processes.find((x) => x.id === processId)!;
          shown = { code: p.code, title: p.title };
        }
        await setTaskProcess(actor, found.value.id, processId);
        return toolJson({ task: found.value.name, runOf: shown, url: taskUrl(appBaseUrl(), found.value.id) });
      } catch (err) {
        console.error("[mcp] set_task_process failed", err);
        return toolFailure(err);
      }
    }
  );

  server.registerTool(
    "add_task_comment",
    {
      title: "Comment on a task",
      description:
        "Adds a comment to a task's thread, as the signed-in employee. Use it to record what was agreed, what someone said in a meeting, or why something is stuck. Internal: comments are never shown on the client's portal. Calling this twice posts twice.",
      inputSchema: z.object({
        ...TASK_ARGS,
        includeDone: z.boolean().optional().describe("Look among completed and archived tasks too."),
        text: z.string().min(1).max(4000).describe("The comment. Plain text or light markdown."),
      }),
      annotations: WRITES,
    },
    async (args: { task?: string; taskId?: string; client?: string; includeDone?: boolean; text: string }, ctx: ServerContext) => {
      try {
        const actor = actorOf(ctx);
        const found = await findTask(actor, args);
        if (!found.ok) return toolText(found.message);
        const comment = await addTaskComment(actor, found.value.id, args.text);
        return toolJson({ commented: true, task: found.value.name, at: comment.createdAt.toISOString() });
      } catch (err) {
        console.error("[mcp] add_task_comment failed", err);
        return toolFailure(err);
      }
    }
  );

  // "שיתוף" (29.11.2026): the task screen's share, sent from the user's own
  // connected WhatsApp number or mailbox to a colleague on the task's
  // client. The message is the same one the screen sends. A real message
  // to a person, so it is marked destructive and needs the user's word.
  server.registerTool(
    "share_task",
    {
      title: "Send a task to a colleague",
      description:
        "Sends a task to a colleague who works on its client, from the user's own WhatsApp number or mailbox connected to Ankora: a message with the task's title, client, status, due date, its link and an optional note, written in Hebrew. Pass the task, `to` (the colleague's name as the user said it), `channel` and, only when the user asked in so many words to send it, `userAskedToSend: true`. Without that, ask the user first and call again. To a colleague only, never to a client.",
      inputSchema: z.object({
        ...TASK_ARGS,
        includeDone: z.boolean().optional().describe("Look among completed and archived tasks too."),
        to: z.string().min(1).max(200).describe("The colleague's name, as the user said it."),
        channel: z.enum(["whatsapp", "email"]).describe("whatsapp: from the user's connected number. email: from the user's connected mailbox."),
        note: z.string().max(MAX_SHARE_NOTE).optional().describe("A line from the user above the task's details, in their words."),
        userAskedToSend: z.boolean().optional().describe("true only when the user explicitly asked to send it."),
      }),
      annotations: TOOL_ANNOTATIONS.share_task,
    },
    async (
      args: { task?: string; taskId?: string; client?: string; includeDone?: boolean; to: string; channel: "whatsapp" | "email"; note?: string; userAskedToSend?: boolean },
      ctx: ServerContext
    ) => {
      try {
        const actor = actorOf(ctx);
        const found = await findTask(actor, args);
        if (!found.ok) return toolText(found.message);
        if (args.userAskedToSend !== true) {
          return toolText("Nothing was sent. This sends a real message from the user's own number or mailbox. Tell the user what will be sent, to whom and how, and call again with userAskedToSend: true only after they say to send it.");
        }
        const people = (await assignableUsers(actor, found.value.clientId)).filter((p) => p.id !== actor.id);
        const who = resolveByName(args.to, people);
        if (who.status !== "ok") return toolText(describeResolveFailure(who, "colleague on this task's client", people));
        const sent = await shareTask(actor, { taskId: found.value.id, recipientId: who.match.id, channel: args.channel, note: args.note });
        return toolJson({
          sent: true,
          task: found.value.name,
          to: sent.to,
          channel: sent.channel,
          from: sent.channel === "email" ? sent.from : "your connected WhatsApp number",
          url: taskUrl(appBaseUrl(), found.value.id),
        });
      } catch (err) {
        console.error("[mcp] share_task failed", err);
        return toolFailure(err);
      }
    }
  );

  // ------------------------------------------------------ new vendors (P8)

  // 3.11.2026. create_task, update_task and save_task_plan answer with a
  // `vendorCheck` when the task looks like connecting a new vendor to the
  // product. This is the answer, after asking the user.
  server.registerTool(
    "decide_vendor_check",
    {
      title: "Decide whether a task connects a new vendor (P8)",
      description:
        "Answers a `vendorCheck` that create_task, update_task or save_task_plan returned: the task looks like connecting a new vendor to the app or the service Ankora gives clients. Judge it first: when it is clearly not a vendor (a test, a code, a person, an internal screen, a library, marketing or Ankora's own back office), answer NOT_A_VENDOR yourself and tell the user in one line. When it plausibly is one, ask the user in their language, naming the vendor, and answer with their decision; OPEN_RUN only on the user's word. OPEN_RUN opens a P8 (new subprocessor) run on Ankora's internal file, named after the vendor and linked both ways with the task; if that vendor already has a run, the task is noted there instead. NOT_A_VENDOR records that it is not (marketing, sales and Ankora's own back office are out of P8's scope). Pass `vendor` when the check had none, or to correct the name. Nobody answering for a business day opens the run anyway. Give the user `runUrl` exactly.",
      inputSchema: z.object({
        detectionId: z.string().min(1).describe("The `detectionId` from the vendorCheck."),
        decision: z.enum(["OPEN_RUN", "NOT_A_VENDOR"]).describe("OPEN_RUN: it is a new vendor that will reach client data. NOT_A_VENDOR: it is not."),
        vendor: z.string().min(1).max(120).optional().describe("The vendor's name, when the check had none or had it wrong."),
      }),
      annotations: TOOL_ANNOTATIONS.decide_vendor_check,
    },
    async (args: { detectionId: string; decision: "OPEN_RUN" | "NOT_A_VENDOR"; vendor?: string }, ctx: ServerContext) => {
      try {
        const actor = actorOf(ctx);
        const row = await prisma.vendorDetection.findUnique({ where: { id: args.detectionId }, select: { sourceTaskId: true } });
        if (!row) return toolText("No vendor check with that id. Use the detectionId exactly as the tool returned it.");
        if ((await aiExcludedTaskIds([row.sourceTaskId])).size > 0) return toolText(AI_EXCLUDED_TOOL_MESSAGE);
        // Already answered (in the app, by someone else, or by the daily
        // job): say so, rather than letting decideVendorCheck throw into
        // the "unexpected server error" fallback.
        const already = await decidedVendorCheck(args.detectionId);
        if (already) {
          return toolJson({
            decided: false,
            alreadyDecided: true,
            status: already.status,
            vendor: already.vendor,
            decidedBy: already.decidedBy ?? (already.autoOpened ? "opened automatically: nobody answered for a business day" : null),
            decidedAt: already.decidedAt ? localDateKey(already.decidedAt, actor.timezone) : null,
            runUrl: already.runUrl,
            next:
              already.status === "NOT_A_VENDOR"
                ? "This check was already closed as not a new vendor. Nothing more to do; tell the user in one line. Do not call again."
                : "This check was already answered and a P8 run is linked to it. Tell the user, give runUrl, and if it should not have been opened, say so: closing that run is the user's decision. Do not call again.",
          });
        }
        const out = await decideVendorCheck(actor, args.detectionId, args.decision, args.vendor ?? null);
        return toolJson({
          decided: true,
          status: out.status,
          vendor: out.vendor,
          runUrl: out.runUrl,
          next:
            out.status === "OPENED"
              ? "A P8 run was opened for this vendor and assigned to the process owner. Give the user runUrl. Remind them that P8 step 5 applies: in a pilot, connect only a channel without client data until clients are notified."
              : out.status === "EXISTING"
                ? "This vendor already has a P8 run; the task was noted on it. Give the user runUrl."
                : "Recorded as not a new vendor. Nothing was opened.",
        });
      } catch (err) {
        if (err instanceof Error && err.message === VENDOR_NAME_REQUIRED_MESSAGE) {
          return toolText("The check named no vendor, so a P8 run cannot be opened without one. Ask the user for the vendor's name and call again with `vendor`.");
        }
        console.error("[mcp] decide_vendor_check failed", err);
        return toolFailure(err);
      }
    }
  );

  // ------------------------------------------------------------ decisions

  server.registerTool(
    "create_decision",
    {
      title: "Ask the client to decide",
      description:
        "Opens a decision on the client's portal: a question with two or three options, optionally Ankora's recommendation and an amount. Only the client's admin can answer it, and the answer is kept as a signed record. Nothing is sent to the client automatically - tell the user to let the client know. Optionally link it to a task and mark that task as waiting on the client until they answer. Calling this twice opens two decisions.",
      inputSchema: z.object({
        client: z.string().describe("Client name, as the user said it."),
        question: z.string().min(1).describe("The question, in the client's language, as they will read it."),
        background: z.string().optional().describe("Short context the client needs to decide. Plain text."),
        options: z
          .array(
            z.object({
              label: z.string().min(1).describe("The option, in a few words."),
              detail: z.string().optional().describe("One line on what choosing it means."),
              amount: z.number().nonnegative().optional().describe("Cost of this option in shekels, when it has one."),
              recommended: z.boolean().optional().describe("Ankora's recommendation. At most one option."),
            })
          )
          .min(MIN_OPTIONS)
          .max(MAX_OPTIONS)
          .describe("Two or three options."),
        amount: z.number().nonnegative().optional().describe("The amount at stake overall, in shekels, when the decision is about money."),
        due: DATE.optional().describe("When an answer is needed, YYYY-MM-DD."),
        task: z.string().optional().describe("Title of an existing task on this client that this decision blocks."),
        taskId: z
          .string()
          .optional()
          .describe("The exact id of that task, when you have it (an Ankora prompt gives it). Preferred over `task`: titles can repeat."),
        markTaskWaiting: z
          .boolean()
          .optional()
          .describe("With `task` or `taskId`: mark that task as waiting on the client. It clears by itself when the client answers."),
      }),
      annotations: WRITES,
    },
    async (
      args: {
        client: string;
        question: string;
        background?: string;
        options: { label: string; detail?: string; amount?: number; recommended?: boolean }[];
        amount?: number;
        due?: string;
        task?: string;
        taskId?: string;
        markTaskWaiting?: boolean;
      },
      ctx: ServerContext
    ) => {
      try {
        const actor = actorOf(ctx);
        if (args.options.filter((o) => o.recommended).length > 1) {
          return toolText("Only one option can be marked as recommended.");
        }
        if (args.markTaskWaiting && !args.task && !args.taskId) {
          return toolText("markTaskWaiting needs `task` or `taskId` - name the task this decision blocks.");
        }

        const client = await lookupClient(actor, args.client);
        if (!client.ok) return toolText(client.message);

        let taskId: string | null = null;
        let taskTitle: string | null = null;
        if (args.taskId?.trim()) {
          // By exact id ("קדם עם קלוד", 10.10.2026), checked against client
          // access like a title, and against THIS client: a decision filed
          // on one client's portal that blocks another client's task would
          // pass every check on its own and still be wrong.
          const task = await lookupTaskById(actor, args.taskId);
          if (!task.ok) return toolText(task.message);
          if (task.value.clientId !== client.value.id) {
            return toolText(`That task belongs to ${task.value.clientName ?? "another client"}, not ${client.value.name}. Nothing was created.`);
          }
          taskId = task.value.id;
          taskTitle = task.value.name;
        } else if (args.task) {
          const task = await lookupTask(actor, args.task, { clientId: client.value.id });
          if (!task.ok) return toolText(task.message);
          taskId = task.value.id;
          taskTitle = task.value.name;
        }

        const decision = await createDecision(actor, {
          clientId: client.value.id,
          taskId,
          question: args.question,
          background: args.background ?? null,
          amountMinor: shekelsToMinor(args.amount),
          dueAt: args.due ? localDateTimeToUtc(args.due, "23:59", actor.timezone) : null,
          options: args.options.map((o) => ({
            label: o.label,
            detail: o.detail ?? null,
            amountMinor: shekelsToMinor(o.amount),
            recommended: o.recommended ?? false,
          })),
        });

        let waiting = false;
        if (taskId && args.markTaskWaiting) {
          await updateTask(actor, taskId, { block: { on: "CLIENT", reason: args.question } });
          waiting = true;
        }

        return toolJson({
          created: true,
          client: client.value.name,
          question: decision.question,
          options: decision.options.map((o) => o.label),
          linkedTask: taskTitle,
          taskMarkedWaitingOnClient: waiting,
          url: clientDecisionUrl(appBaseUrl(), client.value.id, decision.id),
          note: "The client is not notified automatically. Tell the user to send them a message.",
        });
      } catch (err) {
        console.error("[mcp] create_decision failed", err);
        return toolFailure(err);
      }
    }
  );

  server.registerTool(
    "list_decisions",
    {
      title: "List a client's decisions",
      description:
        "Lists the decisions Ankora has asked one client: open ones first, with their options, and answered ones with what was chosen, by whom and when. Each has `url`, a direct link to it on the client's page in Ankora: give it as it is.",
      inputSchema: z.object({
        client: z.string().describe("Client name, as the user said it."),
        includeClosed: z.boolean().optional().describe("Include answered and withdrawn decisions. Off by default."),
      }),
      annotations: READ_ONLY,
    },
    async (args: { client: string; includeClosed?: boolean }, ctx: ServerContext) => {
      try {
        const actor = actorOf(ctx);
        const client = await lookupClient(actor, args.client);
        if (!client.ok) return toolText(client.message);
        // 28.10.2026: a decision about a "בלי AI" task is about the material.
        const listed = await listDecisionsForClient(actor, client.value.id);
        const marked = await aiExcludedTaskIds(listed.flatMap((d) => (d.taskId ? [d.taskId] : [])));
        const all = listed.filter((d) => !d.taskId || !marked.has(d.taskId));
        const shown = args.includeClosed ? all : all.filter((d) => d.status === "OPEN");
        return toolJson({
          client: client.value.name,
          open: all.filter((d) => d.status === "OPEN").length,
          // 2.11.2026: where each one is, in the client's decisions panel.
          decisions: shown.map((d) => ({ ...serializeDecision(d, actor.timezone), url: clientDecisionUrl(appBaseUrl(), client.value.id, d.id) })),
        });
      } catch (err) {
        console.error("[mcp] list_decisions failed", err);
        return toolFailure(err);
      }
    }
  );
}

type DecisionViewLike = {
  question: string;
  background: string | null;
  amountMinor: number | null;
  aboveCeiling: boolean;
  dueAt: Date | null;
  status: string;
  createdAt: Date;
  taskTitle: string | null;
  options: { label: string; detail: string | null; amountMinor: number | null; recommended: boolean }[];
  answer: { optionLabel: string; amountMinor: number | null; respondedAt: Date; respondedByName: string } | null;
};

/// One shape for both connectors. Money in shekels, dates as days, no ids:
/// the portal tools answer a decision by its question and option label.
export function serializeDecision(d: DecisionViewLike, timeZone: string) {
  const shekels = (minor: number | null) => (minor === null ? null : minor / 100);
  return {
    question: d.question,
    background: d.background,
    status: d.status,
    amount: shekels(d.amountMinor),
    aboveApprovalCeiling: d.aboveCeiling,
    due: d.dueAt ? localDateKey(d.dueAt, timeZone) : null,
    askedOn: localDateKey(d.createdAt, timeZone),
    relatedTo: d.taskTitle,
    options: d.options.map((o) => ({
      label: o.label,
      detail: o.detail,
      amount: shekels(o.amountMinor),
      recommended: o.recommended,
    })),
    answer: d.answer
      ? {
          chose: d.answer.optionLabel,
          amount: shekels(d.answer.amountMinor),
          by: d.answer.respondedByName,
          on: localDateKey(d.answer.respondedAt, timeZone),
        }
      : null,
  };
}
