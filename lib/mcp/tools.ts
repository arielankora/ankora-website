import "server-only";
import { z } from "zod";
import type { McpServer, ServerContext } from "@modelcontextprotocol/server";
import type { User } from "@prisma/client";
import { actorFromAuthInfo } from "@/lib/mcp/auth";
import { PortalUserOnStaffConnectorError, toolFailure, toolJson, toolText } from "@/lib/mcp/errors";
import {
  elapsedMinutes,
  serializeClient,
  serializeTask,
  taskUrl,
  serializeTeamTimeEntry,
  serializeTimeEntry,
  type SerializedTimeEntry,
  type TaskLike,
} from "@/lib/mcp/serialize";
import {
  canSeeOthersTime,
  lookupAssignee,
  lookupCategory,
  lookupClient,
  lookupTask,
  lookupTaskById,
  lookupTeamMember,
  autoPickCategory,
  taskCategoryInfo,
  usableCategoryById,
  teamMembers,
  usableCategories,
} from "@/lib/mcp/lookup";
import { assertCan, can } from "@/lib/app-auth/permissions";
import { listAccessibleClients } from "@/lib/app-domain/clients";
import {
  OPEN_STATUSES,
  assignableUsers,
  createTask,
  listTasks,
  updateTask,
} from "@/lib/app-domain/tasks";
import {
  combineWallClockTime,
  createManualEntry,
  getActiveTimers,
  listMyTimeEntries,
  listTimeEntriesForAdmin,
  startTimer,
  stopTimer,
  updateActiveTimerNote,
  closedBankForStoppedEntry,
  moveEntryIntoOpenBank,
  updateTimeEntry,
  deleteTimeEntry,
} from "@/lib/app-domain/time-entries";
import { localDateTimeToUtc } from "@/lib/timezone";
import { ClosedBankError, OVERRIDE_WARNING, stoppedAcrossClosureMessage } from "@/lib/app-domain/closed-bank-guard";
import { prisma } from "@/lib/prisma";
import { MAX_PARALLEL_TIMERS } from "@/lib/app-domain/parallel-timers";
import { READ_ONLY, TOOL_ANNOTATIONS, WRITES } from "@/lib/mcp/annotations";
import { FIELD_NOTES_SENTENCE, withFieldNotes } from "@/lib/mcp/field-notes";
import { UPDATE_TASK_NOTES } from "@/lib/mcp/tool-field-notes";
import { registerTaskExtraTools } from "@/lib/mcp/task-extra-tools";
import { registerDocumentTools } from "@/lib/mcp/document-tools";
import { registerClientFileTools } from "@/lib/mcp/client-file-tools";
import { registerProcessTools } from "@/lib/mcp/process-tools";
import { registerOnboardingTools } from "@/lib/mcp/onboarding-tools";
import { registerDateTools } from "@/lib/mcp/date-tools";
import { registerEmployeeTools } from "@/lib/mcp/employee-tools";
import { registerHourBankTools } from "@/lib/mcp/hour-bank-tools";
import { registerApprovalTools } from "@/lib/mcp/approval-tools";
import { registerCommsTools } from "@/lib/mcp/comms-tools";
import { registerMailboxTools } from "@/lib/mcp/mailbox-tools";
import { registerUsageTools } from "@/lib/mcp/usage-tools";
import { registerSystemIssueTools } from "@/lib/mcp/system-issue-tools";
import { registerAgentTools } from "@/lib/mcp/agent-tools";
import { appBaseUrl } from "@/lib/email-templates";
import { describePick, type CategoryPick } from "@/lib/mcp/category-pick";
import { procedureReminderFor } from "@/lib/app-domain/procedure-to-file";
import { AI_REDACTED, redactEntriesForAi } from "@/lib/mcp/ai-redact";
import { AI_EXCLUDED_TOOL_MESSAGE } from "@/lib/ai-exclusion";
import { checkVendorSignalSafely } from "@/lib/app-domain/vendor-detections";
import { VENDOR_CHECK_NEXT } from "@/lib/mcp/vendor-check";

// Phase 13/14 (MCP server, docs/adr/0005): the tool surface.
//
// Conventions every tool here follows:
//
//   * It calls lib/app-domain/* and NOTHING else. No Prisma query lives in
//     this file. That is what makes the MCP surface inherit `assertCan`,
//     the UserClientAccess scoping, the audit trail and the billing rules
//     instead of re-deriving them - and it is why a permission fix in the
//     domain layer fixes the MCP server at the same time.
//   * It never trusts the model for identity. The acting user comes from
//     the verified token, never from a tool argument.
//   * It never takes a raw id. Ids are cuids; a model given one as a
//     required argument will eventually invent it, and in a write tool
//     that means time booked against the wrong client - silent, plausible
//     and unnoticed for a month. Everything resolves by name through
//     lib/mcp/lookup.ts, against what THIS actor may see.

const MAX_ENTRIES = 200;

/// Steps per task in one call. The SOP templates top out well below this;
/// a longer list is a project, not a checklist.
const MAX_STEPS = 15;

const DATE = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const CLOCK = z
  .string()
  .regex(/^\d{2}:\d{2}$/, "Use 24-hour HH:MM");

/// Which running timer a stop or a note update means.
///
/// Parallel timers (5.10.2026): with one running there is nothing to ask.
/// With two, the model must say which, by client name, because stopping
/// the wrong one books a client's time under the wrong end time and
/// nobody notices until the monthly report. Never guessed.
async function resolveRunningTimer(
  actor: User,
  clientName: string | undefined,
  verb: string
): Promise<{ ok: true; entry: Awaited<ReturnType<typeof getActiveTimers>>[number] } | { ok: false; text: string }> {
  const running = await getActiveTimers(actor.id);
  if (running.length === 0) return { ok: false, text: `No timer is running for this user, so there is nothing to ${verb}.` };
  const names = running.map((t) => t.client.name).join(", ");

  if (clientName) {
    const client = await lookupClient(actor, clientName);
    if (!client.ok) return { ok: false, text: client.message };
    const match = running.find((t) => t.clientId === client.value.id);
    if (!match) {
      return { ok: false, text: `No timer is running for ${client.value.name}. Running timers: ${names}. Nothing was changed.` };
    }
    return guardRunning(match);
  }

  if (running.length === 1) return guardRunning(running[0]);
  return {
    ok: false,
    text: `${running.length} timers are running (${names}). Nothing was changed. Ask the user which one to ${verb}, then call again with that client's name in \`client\`.`,
  };
}

/// 28.10.2026: a timer on a "בלי AI" task or client is stopped and noted in
/// the app, not from here: the note is written about the very material.
async function guardRunning(
  entry: Awaited<ReturnType<typeof getActiveTimers>>[number]
): Promise<{ ok: true; entry: Awaited<ReturnType<typeof getActiveTimers>>[number] } | { ok: false; text: string }> {
  const [redacted] = await redactEntriesForAi([entry], { keepExcludedClients: true });
  if (redacted.aiExcluded) return { ok: false, text: `${AI_EXCLUDED_TOOL_MESSAGE} Nothing was changed.` };
  return { ok: true, entry };
}

/// 3.11.2026, "לא רושמים בחבילה סגורה": what the model is told when an
/// entry lands in a closed hour bank. Nothing was written.
function closedBankToolText(err: ClosedBankError, nothingDone = "Nothing was recorded."): string {
  const lines = [`${nothingDone} Ankora says (Hebrew, show it to the user): "${err.message}"`];
  if (err.canMoveToOpen) {
    lines.push(
      "Ask the user whether to record it in the open hour bank instead. Only if they agree, call create_time_entry again with the same values and intoOpenBank: true. In a scheduled run with nobody to ask, do that and say so in the run's report."
    );
  }
  if (err.canOverride) {
    lines.push(
      `The user is a manager and may record it in the closed bank anyway. Do not offer this unless they ask. If they do, first show them this warning: "${OVERRIDE_WARNING}" Only after they confirm and give a reason, call again with closedBankOverrideReason.`
    );
  }
  return lines.join(" ");
}

/// 8.11.2026: create_time_entry and time that overlaps another client.
///
/// The app's manual-entry form has let a person record time that overlaps
/// an entry on a DIFFERENT client since Phase 12, once they confirm past
/// the warning (resolveOverlapDecision in time-entry-overlap.ts), and
/// start_timer has asked the same question since the parallel timers
/// (5.10.2026). create_time_entry never passed the confirmation through,
/// so through Claude every such entry was refused with no way forward.
///
/// Matched by name, not instanceof, for the reason lib/mcp/errors.ts gives.
type OverlapLike = {
  sameClient: boolean;
  conflicting: {
    startAt: Date | string;
    endAt: Date | string | null;
    client?: { name: string } | null;
    category?: { name: string } | null;
  };
};

function overlapOf(err: unknown): OverlapLike | null {
  if (!(err instanceof Error) || err.name !== "OverlapError") return null;
  const o = err as unknown as Partial<OverlapLike>;
  if (typeof o.sameClient !== "boolean" || !o.conflicting) return null;
  return o as OverlapLike;
}

function israelClock(at: Date | string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Jerusalem",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(at));
}

function overlapConflictFields(o: OverlapLike) {
  return {
    client: o.conflicting.client?.name ?? null,
    category: o.conflicting.category?.name ?? null,
    start: israelClock(o.conflicting.startAt),
    end: o.conflicting.endAt ? israelClock(o.conflicting.endAt) : null,
  };
}

/// 19.11.2026: shared by create_time_entry and update_time_entry. Both
/// carry the same confirmParallel argument and the same promise.
function overlapToolText(
  o: OverlapLike,
  clientName: string,
  tool: "create_time_entry" | "update_time_entry" = "create_time_entry",
  /// 29.11.2026: whose entries the overlap is with, when a manager
  /// corrects a colleague's entry. Omitted for the caller's own.
  owner?: string
): string {
  const c = overlapConflictFields(o);
  const range = c.end ? `${c.start}-${c.end}` : `${c.start} (a timer that is still running)`;
  const nothing = tool === "create_time_entry" ? "Nothing was recorded." : "Nothing was changed.";
  const has = owner ? `${owner} already has` : "the user already has";
  if (o.sameClient) {
    return `${nothing} This time overlaps an entry ${has} for ${clientName} at ${range}, and one client cannot have two entries at the same time. Tell the user, and ask which times they meant. If that other entry is the wrong one, update_time_entry or delete_time_entry can correct it once the user agrees. Do not retry with confirmParallel: it does not apply to the same client.`;
  }
  return `${nothing} This time overlaps an entry ${has} for ${c.client ?? "another client"} at ${range}. Recording both bills each client the full time, which Ankora allows once the user agrees, as in the app's manual-entry form. Ask the user whether to record it in parallel. Only if they agree, call ${tool} again with the same values and confirmParallel: true.`;
}

/// 19.11.2026: the entry update_time_entry or delete_time_entry acts on.
/// Not deleted, not running, and not on a "בלי AI" task or client (the
/// same guard move_time_entry_to_open_bank has).
///
/// 29.11.2026 (Ariel): a manager or admin may also act on a colleague's
/// entry, as on Ankora's time entries screen. Whose entries can be
/// reached follows the same permission the screen and
/// list_team_time_entries check (time_entry.edit_others); everyone else
/// still reaches only their own. A colleague's entry is never changed on
/// the first call: the tool names whose entry it is and waits for
/// confirmOtherEmployee, so the user always hears that they are about to
/// change someone else's hours and says yes to it.
async function editableFinishedEntry(
  actor: User,
  entryId: string,
  verb: "change" | "delete",
  confirmOtherEmployee: boolean | undefined
) {
  const managesOthers = can(actor.role, "time_entry.edit_others");
  const entry = await prisma.timeEntry.findFirst({
    where: managesOthers ? { id: entryId, deletedAt: null } : { id: entryId, userId: actor.id, deletedAt: null },
    include: { client: true, category: true, task: true, user: { select: { id: true, name: true } } },
  });
  const nothing = verb === "change" ? "Nothing was changed." : "Nothing was deleted.";
  if (!entry) {
    return {
      ok: false as const,
      text: managesOthers
        ? `${nothing} No entry with that id. Call list_my_time_entries (your own) or list_team_time_entries (a colleague's) for that day and use the id it returns.`
        : `${nothing} No entry of yours with that id. Call list_my_time_entries for that day and use the id it returns. Only your own entries can be changed here; a manager corrects someone else's hours.`,
    };
  }
  if (entry.endAt === null) {
    return {
      ok: false as const,
      text: `${nothing} This entry is a timer that is still running. Use update_timer_note to change its note or stop_timer to stop it${verb === "delete" ? "; discarding a running timer is done in the app" : ""}.`,
    };
  }
  const [redacted] = await redactEntriesForAi([entry], { keepExcludedClients: true });
  if (redacted.aiExcluded) return { ok: false as const, text: `${AI_EXCLUDED_TOOL_MESSAGE} ${nothing}` };

  const owner = entry.userId === actor.id ? null : (entry.user?.name ?? "another employee");
  if (owner && confirmOtherEmployee !== true) {
    const range = `${israelClock(entry.startAt)}-${israelClock(entry.endAt)}`;
    const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem" }).format(entry.startAt);
    const tool = verb === "change" ? "update_time_entry" : "delete_time_entry";
    const what = verb === "change" ? "change" : "delete";
    return {
      ok: false as const,
      text: `${nothing} This entry is not the user's own: it belongs to ${owner} (${entry.client.name}, ${day}, ${range}${entry.note ? `, "${entry.note}"` : ""}). Warn the user that they are about to ${what} another employee's hours, which ${owner} and the client's reports will see, show them the entry and ${verb === "change" ? "the change" : "that it will be deleted"}, and ask whether they are sure. Only if they explicitly confirm, call ${tool} again with the same values and confirmOtherEmployee: true.`,
    };
  }
  return { ok: true as const, entry, owner };
}

function actorOf(ctx: ServerContext): User {
  const actor = actorFromAuthInfo(ctx.http?.authInfo);
  // A portal user on the staff connector gets pointed at their own one
  // rather than a run of generic refusals (see lib/mcp/portal-tools.ts).
  if (actor.role === "CLIENT_USER") throw new PortalUserOnStaffConnectorError();
  return actor;
}

/// The category a timer or a time entry is recorded under (15.10.2026).
///
/// The one the user named wins. Otherwise, time against a task takes the
/// task's own category, so "start a timer on X" needs nothing more. A
/// task that has none gets one picked (the same choice create_task makes)
/// and keeps it, so the next timer on it does not pick again. Time with
/// neither a category nor a task is still refused: there is nothing to
/// read it from, and a guess on billed time is not ours to make.
type EntryCategory =
  | { ok: true; id: string; name: string; from: "named" | "task" | "auto"; pick: CategoryPick | null; taskUpdated: boolean }
  | { ok: false; message: string };

/// The other categories a task could have had, with what each is for,
/// returned next to an automatic pick (19.10.2026, Ariel). The pick reads
/// words; the model reads meaning. On the internal client, product work
/// is titled with the words of the operational categories ("תיק הלקוח",
/// "משימות", "יומן"), so words alone filed 17 of 25 real tasks wrongly.
/// With the options in hand the model can correct a poor pick in one
/// update_task call, without a listing call before every new task.
async function categoryOptions(clientId: string, pickedId: string): Promise<{ name: string; description?: string }[]> {
  const all = (await usableCategories(clientId)) ?? [];
  return all
    .filter((c: { id: string }) => c.id !== pickedId)
    .map((c: { name: string; description?: string }) => (c.description ? { name: c.name, description: c.description } : { name: c.name }));
}

async function resolveEntryCategory(
  actor: Parameters<typeof lookupCategory>[0],
  clientId: string,
  categoryArg: string | undefined,
  task: { id: string } | null
): Promise<EntryCategory> {
  if (categoryArg?.trim()) {
    const category = await lookupCategory(actor, clientId, categoryArg);
    if (!category.ok) return category;
    return { ok: true, id: category.value.id, name: category.value.name, from: "named", pick: null, taskUpdated: false };
  }
  if (!task) {
    return {
      ok: false,
      message: "Say which category this time is for, or name the task it belongs to (`task`) and Ankora will use the task's category.",
    };
  }

  const info = await taskCategoryInfo(task.id);
  if (info?.categoryId) {
    const usable = await usableCategoryById(clientId, info.categoryId);
    if (usable) return { ok: true, id: usable.id, name: usable.name, from: "task", pick: null, taskUpdated: false };
  }

  const pick = await autoPickCategory(actor, clientId, [info?.title ?? "", info?.description ?? ""].join("\n"));
  if (!pick) return { ok: false, message: "This client has no usable category. An admin needs to add one in Ankora first." };

  // Filled on the task only when it had none: a retired category is the
  // admin's to replace, not a timer's. Steps are not filed under one.
  let taskUpdated = false;
  if (info && !info.categoryId && !info.parentId) {
    await updateTask(actor, task.id, { categoryId: pick.id });
    taskUpdated = true;
  }
  return { ok: true, id: pick.id, name: pick.name, from: "auto", pick, taskUpdated };
}

/// What the answer says about the category, alongside the entry.
function entryCategoryFields(c: Extract<EntryCategory, { ok: true }>) {
  return {
    category: c.name,
    categoryFrom: c.from,
    ...(c.pick ? { categoryNote: describePick(c.pick) } : {}),
    ...(c.taskUpdated ? { taskCategorySet: true } : {}),
  };
}

export function registerAnkoraTools(server: McpServer): void {
  // ---------------------------------------------------------------- reads

  server.registerTool(
    "list_my_clients",
    {
      title: "List my clients",
      description:
        "Lists the Ankora clients the signed-in employee is allowed to log time against. Use it when the user asks which clients they have, or when another tool reports a client name it could not match - not as a routine preamble, since every tool matches client names itself. Admins see every active client; other employees see only the clients assigned to them.",
      inputSchema: z.object({}),
      annotations: READ_ONLY,
    },
    async (_args: unknown, ctx: ServerContext) => {
      try {
        const actor = actorOf(ctx);
        // 28.10.2026: a client marked "בלי AI" is not listed. Naming it in
        // any tool gets the "בלי AI" answer (lookupClient).
        const clients = (await listAccessibleClients(actor)).filter((c) => !c.aiExcluded);
        return toolJson({ count: clients.length, clients: clients.map(serializeClient) });
      } catch (err) {
        console.error("[mcp] list_my_clients failed", err);
        return toolFailure(err);
      }
    }
  );

  server.registerTool(
    "list_categories",
    {
      title: "List categories for a client",
      description:
        "Lists the activity categories usable when logging time against one client, with what each is for when an admin described it. Every time entry needs one. Use this when the user asks what the options are, or when a category name could not be matched - the write tools match category names themselves. Some categories are global and some belong to a single client, so pass the client you are logging against.",
      inputSchema: z.object({
        client: z.string().describe("Client name, as the user said it. Ankora matches it and says so if it is unrecognised or ambiguous."),
      }),
      annotations: READ_ONLY,
    },
    async (args: { client: string }, ctx: ServerContext) => {
      try {
        const actor = actorOf(ctx);
        const client = await lookupClient(actor, args.client);
        if (!client.ok) return toolText(client.message);
        const categories = await usableCategories(client.value.id);
        return toolJson({ client: client.value.name, count: categories.length, categories });
      } catch (err) {
        console.error("[mcp] list_categories failed", err);
        return toolFailure(err);
      }
    }
  );

  server.registerTool(
    "get_active_timer",
    {
      title: "Get the running timers",
      description: `Returns the employee's running Ankora timers, oldest first, or reports that none is running. A person can run up to ${MAX_PARALLEL_TIMERS} timers at once, never two on the same client. Use it when the user asks what they are working on, after a timer tool says it needs to know which timer is meant, and at the start and end of a "קדם עם קלוד" conversation, whose prompt asks to see what runs before offering a timer and again before offering to stop it. Not as a routine check before an ordinary start_timer, which refuses on its own and says what to do.`,
      inputSchema: z.object({}),
      annotations: READ_ONLY,
    },
    async (_args: unknown, ctx: ServerContext) => {
      try {
        const actor = actorOf(ctx);
        const running = await getActiveTimers(actor.id);
        if (running.length === 0) return toolText("No timer is currently running for this user.");
        const shown = await redactEntriesForAi(running, { keepExcludedClients: true });
        return toolJson({
          count: running.length,
          maxParallel: MAX_PARALLEL_TIMERS,
          timers: shown.map(({ entry, aiExcluded }) => ({
            ...serializeTimeEntry(entry),
            elapsedMinutes: elapsedMinutes(entry.startAt),
            ...(aiExcluded ? AI_REDACTED : {}),
          })),
          userTimezone: actor.timezone,
        });
      } catch (err) {
        console.error("[mcp] get_active_timer failed", err);
        return toolFailure(err);
      }
    }
  );

  server.registerTool(
    "list_my_time_entries",
    {
      title: "List my time entries",
      description:
        "Lists the signed-in employee's own Ankora time entries, newest first. Only their own - use list_team_time_entries for anyone else. `from` is inclusive and `to` is exclusive, both as YYYY-MM-DD dates. Omit both for the most recent entries.",
      inputSchema: z.object({
        from: DATE.optional().describe("Inclusive start date, YYYY-MM-DD."),
        to: DATE.optional().describe("Exclusive end date. For a single day, set it to the next day."),
        limit: z.number().int().min(1).max(MAX_ENTRIES).optional(),
      }),
      annotations: READ_ONLY,
    },
    async (args: { from?: string; to?: string; limit?: number }, ctx: ServerContext) => {
      try {
        const actor = actorOf(ctx);
        // Resolved against the USER's timezone, never `new Date("...T00:00:00")`,
        // which parses in the server's zone (UTC on Vercel) and would pull in
        // entries from the previous evening. Same class of bug lib/timezone.ts's
        // header documents finding in reports.ts and client-portal.ts.
        const entries = await listMyTimeEntries(actor.id, {
          from: args.from ? localDateTimeToUtc(args.from, "00:00", actor.timezone) : undefined,
          to: args.to ? localDateTimeToUtc(args.to, "00:00", actor.timezone) : undefined,
        });
        const shown = await redactEntriesForAi(entries);
        const page = shown.slice(0, args.limit ?? MAX_ENTRIES);
        const serialized: SerializedTimeEntry[] = [];
        for (const { entry, aiExcluded } of page) serialized.push({ ...serializeTimeEntry(entry), ...(aiExcluded ? AI_REDACTED : {}) });
        return toolJson({
          count: page.length,
          truncated: shown.length > page.length,
          totalMatching: shown.length,
          userTimezone: actor.timezone,
          entries: serialized,
        });
      } catch (err) {
        console.error("[mcp] list_my_time_entries failed", err);
        return toolFailure(err);
      }
    }
  );

  // ------------------------------------------------------- team (admin only)

  server.registerTool(
    "list_team_members",
    {
      title: "List team members",
      description:
        "Lists Ankora staff (never client portal users unless includeClients is true). Only managers and admins may call this. By default only ACTIVE people; set includeInactive to also see people still INVITED (not yet signed in) or SUSPENDED (leaving). Each member: id, name, email, role, status, lastSeenAt and daysSinceSeen (the last time they used Ankora, in the app or through Claude, accurate to about an hour; whole calendar days in Israel time, 0 meaning today, or null if never), and lastLoginAt and daysSinceLogin (the last sign-in only; a session lasts weeks, so do not use these to judge activity). To ask whether someone has stopped working, use daysSinceSeen. Use it to get exact names before list_team_time_entries or get_employee_status.",
      inputSchema: z.object({
        includeInactive: z.boolean().optional().describe("Also list INVITED and SUSPENDED staff. Default false."),
        includeClients: z.boolean().optional().describe("Also list client portal users. Default false; rarely needed."),
      }),
      annotations: READ_ONLY,
    },
    async (args: { includeInactive?: boolean; includeClients?: boolean }, ctx: ServerContext) => {
      try {
        const actor = actorOf(ctx);
        // Same permission the admin time-entries screen and the CSV export
        // route already gate this data on - see canSeeOthersTime.
        assertCan(actor.role, "time_entry.edit_others");
        const members = await teamMembers(actor, {
          includeInactive: args?.includeInactive === true,
          includeClients: args?.includeClients === true,
        });
        return toolJson({ count: members.length, members });
      } catch (err) {
        console.error("[mcp] list_team_members failed", err);
        return toolFailure(err);
      }
    }
  );

  server.registerTool(
    "list_team_time_entries",
    {
      title: "List a teammate's time entries",
      description:
        "Lists Ankora time entries across the team, optionally filtered to one person and/or one client. Only managers and admins may call this; an employee asking about a colleague will be refused. Answers questions like 'what did Hadas work on last week'. `from` is inclusive, `to` is exclusive, both YYYY-MM-DD.",
      inputSchema: z.object({
        person: z
          .string()
          .optional()
          .describe("Teammate's name or email. Omit for the whole team."),
        client: z.string().optional().describe("Client name. Omit for all clients."),
        from: DATE.optional(),
        to: DATE.optional(),
        limit: z.number().int().min(1).max(MAX_ENTRIES).optional(),
      }),
      annotations: READ_ONLY,
    },
    async (
      args: { person?: string; client?: string; from?: string; to?: string; limit?: number },
      ctx: ServerContext
    ) => {
      try {
        const actor = actorOf(ctx);
        assertCan(actor.role, "time_entry.edit_others");

        let userId: string | undefined;
        let personName: string | null = null;
        if (args.person) {
          const person = await lookupTeamMember(actor, args.person);
          if (!person.ok) return toolText(person.message);
          userId = person.value.id;
          personName = person.value.name;
        }

        let clientId: string | undefined;
        if (args.client) {
          const client = await lookupClient(actor, args.client);
          if (!client.ok) return toolText(client.message);
          clientId = client.value.id;
        }

        // listTimeEntriesForAdmin carries no permission check of its own -
        // see the comment on it, and the identical assertCan in
        // app/api/time-entries/export/route.ts. The gate above is what
        // authorises this call.
        const entries = await listTimeEntriesForAdmin({
          userId,
          clientId,
          from: args.from ? localDateTimeToUtc(args.from, "00:00", actor.timezone) : undefined,
          to: args.to ? localDateTimeToUtc(args.to, "00:00", actor.timezone) : undefined,
        });
        const shown = await redactEntriesForAi(entries);
        const page = shown.slice(0, args.limit ?? MAX_ENTRIES);
        const serialized = [];
        for (const { entry, aiExcluded } of page) serialized.push({ ...serializeTeamTimeEntry(entry), ...(aiExcluded ? AI_REDACTED : {}) });
        return toolJson({
          person: personName,
          count: page.length,
          truncated: shown.length > page.length,
          totalMatching: shown.length,
          timezone: actor.timezone,
          entries: serialized,
        });
      } catch (err) {
        console.error("[mcp] list_team_time_entries failed", err);
        return toolFailure(err);
      }
    }
  );

  // --------------------------------------------------------------- writes

  server.registerTool(
    "start_timer",
    {
      title: "Start a timer",
      description:
        `Starts a running Ankora timer for the signed-in employee, against one client and category. A person can run up to ${MAX_PARALLEL_TIMERS} timers at once, never two on the same client. When another timer is already running this does not start: it says what is running, and you must ask the user whether to run both in parallel (each client is billed the full time) and only then call again with confirmParallel: true. There is no need to check first. The entry is recorded as created through Claude. When the timer is for a task, the category can be left out: it comes from the task, or is chosen for a task that has none (and saved on it). Tell the user which category the timer runs under.`,
      inputSchema: z.object({
        client: z.string().describe("Client name, as the user said it. Ankora matches it and says so if it is unrecognised or ambiguous."),
        category: z
          .string()
          .optional()
          .describe(
            "Category name, when the user named one. Leave it out for a task: the task's own category is used. Without a task it is required."
          ),
        note: z.string().optional().describe("What the user is working on. Free text, shown in Ankora."),
        task: z
          .string()
          .optional()
          .describe("Title of an existing Ankora task to log this time against, as the user referred to it."),
        confirmParallel: z
          .boolean()
          .optional()
          .describe(
            "Set to true only after the user explicitly agreed to run this timer in parallel with the one already running. Never set it on a first attempt."
          ),
      }),
      annotations: WRITES,
    },
    async (
      args: { client: string; category?: string; note?: string; task?: string; confirmParallel?: boolean },
      ctx: ServerContext
    ) => {
      try {
        const actor = actorOf(ctx);
        const client = await lookupClient(actor, args.client);
        if (!client.ok) return toolText(client.message);

        // Phase 16: TimeEntry.taskId and startTimer's input have accepted a
        // task since Phase 2 - the MCP surface simply never passed one, so
        // "start a timer on this task" was impossible through Claude while
        // being a single field in the app.
        let taskId: string | null = null;
        let taskTitle: string | null = null;
        if (args.task) {
          const task = await lookupTask(actor, args.task, { clientId: client.value.id });
          if (!task.ok) return toolText(task.message);
          taskId = task.value.id;
          taskTitle = task.value.name;
        }

        const category = await resolveEntryCategory(actor, client.value.id, args.category, taskId ? { id: taskId } : null);
        if (!category.ok) return toolText(category.message);

        const entry = await startTimer(actor, {
          clientId: client.value.id,
          categoryId: category.id,
          note: args.note ?? null,
          taskId,
          createdVia: "MCP",
          confirmParallel: args.confirmParallel === true,
        });
        return toolJson({
          started: true,
          client: client.value.name,
          ...entryCategoryFields(category),
          task: taskTitle,
          startAt: entry.startAt.toISOString(),
          entryId: entry.id,
        });
      } catch (err) {
        // Matched by name, like lib/mcp/errors.ts, so the tool surface
        // does not depend on the class identity of a domain error.
        if (err instanceof Error && err.name === "ParallelTimerConfirmationRequiredError") {
          const running = (err as Error & { running: { clientName: string }[] }).running;
          const names = running.map((t) => t.clientName).join(", ");
          return toolText(
            `Not started. A timer is already running for ${names}. Running a second one in parallel bills each client the full time. Ask the user whether to run both in parallel or to stop the running timer first. If they choose parallel, call start_timer again with the same arguments and confirmParallel: true. If they choose to stop, call stop_timer with client "${running[0].clientName}", then start_timer again.`
          );
        }
        console.error("[mcp] start_timer failed", err);
        return toolFailure(err);
      }
    }
  );

  server.registerTool(
    "stop_timer",
    {
      title: "Stop the running timer",
      description:
        "Stops one of the signed-in employee's running timers and records the elapsed time. With one timer running, `client` can be omitted. With two running, pass the client of the one to stop; without it nothing is stopped and the running timers are listed. Refuses if no timer is running. An optional note replaces whatever note the timer was carrying.",
      inputSchema: z.object({
        client: z
          .string()
          .optional()
          .describe("Client of the timer to stop, as the user said it. Required only when more than one timer is running."),
        note: z
          .string()
          .optional()
          .describe(
            "Final note for the entry. Omit to keep the existing one. Required when the timer is not on a task and carries no note yet: Ankora refuses to stop it without one."
          ),
      }),
      annotations: WRITES,
    },
    async (args: { client?: string; note?: string }, ctx: ServerContext) => {
      try {
        const actor = actorOf(ctx);
        // The id comes from the server, never from the model: the timer
        // is resolved by client name among this person's own running
        // timers, so there is no id to invent.
        const running = await resolveRunningTimer(actor, args.client, "stop");
        if (!running.ok) {
          return toolText(
            running.text.startsWith("No timer is running for this user")
              ? `${running.text} If the user meant to record time they already spent, use create_time_entry instead.`
              : running.text
          );
        }
        const entry = await stopTimer(actor, running.entry.id, args.note ? { note: args.note } : undefined);
        // 3.11.2026: a timer that was still running when its hour bank
        // closed has stopped in the closed bank. The person decides
        // whether it moves into the open one.
        const crossed = await closedBankForStoppedEntry(entry);
        return toolJson({
          stopped: true,
          entryId: entry.id,
          actualMinutes: entry.actualSeconds === null ? null : Math.round(entry.actualSeconds / 60),
          billableMinutes: entry.billableSeconds === null ? null : Math.round(entry.billableSeconds / 60),
          ...(crossed
            ? {
                closedBank: {
                  message: stoppedAcrossClosureMessage(crossed),
                  next: "Ask the user, in their language, whether to move this entry into the open hour bank. Only if they agree, call move_time_entry_to_open_bank with this entryId. Never decide for them.",
                },
              }
            : {}),
        });
      } catch (err) {
        console.error("[mcp] stop_timer failed", err);
        return toolFailure(err);
      }
    }
  );

  server.registerTool(
    "move_time_entry_to_open_bank",
    {
      title: "Move a stopped timer into the open hour bank",
      description:
        "Only after stop_timer answered with `closedBank`: the timer was still running when the client's hour bank closed, so it stopped in the closed bank. With the user's agreement, this moves that entry into the open bank: it starts the moment the open bank opened, keeps its length, and its note says when the work was done. Never call it without asking the user first.",
      inputSchema: z.object({
        entryId: z.string().describe("The entryId stop_timer returned. Never typed or guessed."),
      }),
      annotations: WRITES,
    },
    async (args: { entryId: string }, ctx: ServerContext) => {
      try {
        const actor = actorOf(ctx);
        const entry = await prisma.timeEntry.findFirst({
          where: { id: args.entryId, userId: actor.id, deletedAt: null },
          include: { client: true, category: true, task: true },
        });
        if (!entry) return toolText("No entry of yours with that id. Use the entryId stop_timer returned.");
        const [redacted] = await redactEntriesForAi([entry], { keepExcludedClients: true });
        if (redacted.aiExcluded) return toolText(`${AI_EXCLUDED_TOOL_MESSAGE} Nothing was changed.`);
        const moved = await moveEntryIntoOpenBank(actor, entry.id);
        return toolJson({
          moved: true,
          entryId: moved.id,
          startAt: moved.startAt.toISOString(),
          endAt: moved.endAt ? moved.endAt.toISOString() : null,
          note: moved.note,
        });
      } catch (err) {
        console.error("[mcp] move_time_entry_to_open_bank failed", err);
        // moveEntryIntoOpenBank refuses with plain Hebrew sentences meant for
        // a person (the entry did not cross a closing, or the open bank is
        // younger than the entry). Anything else stays behind toolFailure.
        if (err instanceof Error && err.name === "Error" && /[\u0590-\u05FF]/.test(err.message)) {
          return toolText(`Nothing was changed. Ankora says (Hebrew, show it to the user): "${err.message}"`);
        }
        return toolFailure(err);
      }
    }
  );

  server.registerTool(
    "update_timer_note",
    {
      title: "Update the running timer's note",
      description:
        "Replaces the note on one of the signed-in employee's running timers, without stopping it. Use this when the user says what they are working on while the clock is already going. With two timers running, pass the client of the one the note is for.",
      inputSchema: z.object({
        client: z
          .string()
          .optional()
          .describe("Client of the timer the note is for, as the user said it. Required only when more than one timer is running."),
        note: z.string().describe("The new note. Replaces the existing one entirely."),
      }),
      annotations: { ...WRITES, idempotentHint: true },
    },
    async (args: { client?: string; note: string }, ctx: ServerContext) => {
      try {
        const actor = actorOf(ctx);
        const running = await resolveRunningTimer(actor, args.client, "update the note on");
        if (!running.ok) return toolText(running.text);
        await updateActiveTimerNote(actor, running.entry.id, args.note);
        return toolJson({ updated: true, entryId: running.entry.id, client: running.entry.client.name, note: args.note });
      } catch (err) {
        console.error("[mcp] update_timer_note failed", err);
        return toolFailure(err);
      }
    }
  );

  server.registerTool(
    "create_time_entry",
    {
      title: "Record time already spent",
      description:
        "Creates a completed Ankora time entry for the signed-in employee - time they already spent, rather than a running timer. Times are the wall clock in Ankora's own timezone (Asia/Jerusalem), matching what the app's manual-entry form does. Calling this twice creates two entries, so confirm with the user before retrying. Entries more than a couple of days old need `backdateReason`. Time that overlaps an entry on another client is not recorded on the first call: Ankora says what it overlaps, and you must ask the user whether to record both in parallel (each client is billed the full time) and only then call again with confirmParallel: true. Two entries on the same client never overlap. For time against a task the category can be left out: it comes from the task, or is chosen for a task that has none (and saved on it). Tell the user which category was recorded. A manager or admin can record time in another employee's name with `employee`, as on Ankora's time entries screen; such an entry is not recorded on the first call: Ankora names the employee and the entry, you must warn the user and ask them to confirm, and only after they explicitly confirm call again with confirmOtherEmployee: true.",
      inputSchema: z.object({
        client: z.string().describe("Client name, as the user said it. Ankora matches it and says so if it is unrecognised or ambiguous."),
        employee: z
          .string()
          .optional()
          .describe(
            "Only when a manager or admin records time for another employee: that employee's name or email, as the user said it. Omit for the user's own time. Anyone else is refused."
          ),
        category: z
          .string()
          .optional()
          .describe(
            "Category name, when the user named one. Leave it out for a task: the task's own category is used. Without a task it is required."
          ),
        date: DATE.describe("The day the work happened, YYYY-MM-DD."),
        start: CLOCK.describe("Start time, 24-hour HH:MM."),
        end: CLOCK.describe("End time, 24-hour HH:MM. Must be after start."),
        note: z
          .string()
          .optional()
          .describe("What the work was, in a few words. Required unless `task` is given."),
        task: z
          .string()
          .optional()
          .describe("Title of an existing Ankora task this time belongs to, as the user referred to it."),
        backdateReason: z
          .string()
          .optional()
          .describe("Why this is being recorded late. Required for older entries; Ankora will say so if it is."),
        intoOpenBank: z
          .boolean()
          .optional()
          .describe(
            "Only after Ankora refused the entry because its time falls in a closed hour bank: true records it in the open one instead, starting the moment that one opened, with a line in the note saying when the work was done. Pass it only after the user agreed, or in a scheduled run with nobody to ask; then say so in the run's report."
          ),
        closedBankOverrideReason: z
          .string()
          .optional()
          .describe(
            "Only for SUPER_ADMIN or ANKORA_ADMIN, and only after the user saw Ankora's warning about changing a closed hour bank and confirmed it: why the time must be recorded in the closed bank anyway. Recorded in the audit log."
          ),
        confirmParallel: z
          .boolean()
          .optional()
          .describe(
            "Set to true only after Ankora refused the entry because it overlaps an entry on another client, and the user explicitly agreed to record both in parallel. Never set it on a first attempt. It never lets two entries on the same client overlap."
          ),
        confirmOtherEmployee: z
          .boolean()
          .optional()
          .describe(
            "Set to true only after Ankora said the entry is for another employee, you warned the user, and they explicitly confirmed recording hours in that employee's name. Never on a first attempt."
          ),
      }),
      annotations: WRITES,
    },
    async (
      args: {
        client: string;
        employee?: string;
        category?: string;
        date: string;
        start: string;
        end: string;
        note?: string;
        task?: string;
        backdateReason?: string;
        intoOpenBank?: boolean;
        closedBankOverrideReason?: string;
        confirmParallel?: boolean;
        confirmOtherEmployee?: boolean;
      },
      ctx: ServerContext
    ) => {
      try {
        const actor = actorOf(ctx);

        // 9.12.2026 (Ariel): a manager or admin records time in another
        // employee's name, as on the time entries screen
        // (createManualEntry with another targetUserId). lookupTeamMember
        // asserts time_entry.edit_others, the same permission
        // createManualEntry checks for someone else, so anyone else is
        // refused here. Never recorded on the first call: see below.
        let employee: { id: string; name: string } | null = null;
        if (args.employee?.trim()) {
          const person = await lookupTeamMember(actor, args.employee);
          if (!person.ok) return toolText(person.message);
          if (person.value.id !== actor.id) employee = person.value;
        }
        const targetUserId = employee?.id ?? actor.id;

        const client = await lookupClient(actor, args.client);
        if (!client.ok) return toolText(client.message);

        // combineWallClockTime, not the actor's own timezone: this is the
        // exact helper the manual-entry form uses, and an entry created
        // here must land on the same instant as the same input typed into
        // the screen. (Reads above filter by the actor's timezone, which is
        // the more correct choice for a question about "my Tuesday" - the
        // asymmetry is deliberate.)
        const startAt = combineWallClockTime(args.date, args.start);
        const endAt = combineWallClockTime(args.date, args.end);
        if (endAt <= startAt) {
          return toolText(
            `The end time (${args.end}) is not after the start time (${args.start}). Ankora does not record entries that span midnight as one row - split them into two days.`
          );
        }

        let taskId: string | null = null;
        let taskTitle: string | null = null;
        if (args.task) {
          const task = await lookupTask(actor, args.task, { clientId: client.value.id });
          if (!task.ok) return toolText(task.message);
          taskId = task.value.id;
          taskTitle = task.value.name;
        }

        const category = await resolveEntryCategory(actor, client.value.id, args.category, taskId ? { id: taskId } : null);
        if (!category.ok) return toolText(category.message);

        // The user always hears whose hours these are and says yes to it,
        // as update_time_entry and delete_time_entry do for a colleague's
        // entry (editableFinishedEntry).
        if (employee && args.confirmOtherEmployee !== true) {
          const what = args.note ?? (taskTitle ? `task "${taskTitle}"` : null);
          return toolText(
            `Nothing was recorded. This entry is not for the user: it would be recorded in ${employee.name}'s name (${client.value.name}, ${category.name}, ${args.date}, ${args.start}-${args.end}${what ? `, ${what}` : ""}). Warn the user that they are about to record hours for another employee, which ${employee.name} and the client's reports will see, show them the entry, and ask whether they are sure. Only if they explicitly confirm, call create_time_entry again with the same values and confirmOtherEmployee: true.`
          );
        }

        const input = {
          clientId: client.value.id,
          categoryId: category.id,
          startAt,
          endAt,
          note: args.note ?? null,
          taskId,
          backdateReason: args.backdateReason ?? null,
          createdVia: "MCP" as const,
          intoOpenBank: !!args.intoOpenBank,
          closedBankOverride: args.closedBankOverrideReason?.trim() ? { reason: args.closedBankOverrideReason.trim() } : null,
        };

        // Always tried WITHOUT the override first, even when confirmParallel
        // is already true. The domain's override is wider than this tool's
        // promise: for a manager it also pushes a same-client overlap
        // through (rule 4 in time-entry-overlap.ts). Here the user agreed to
        // one specific thing, another client in parallel, so the override
        // is used only once the refusal shows that is what the conflict is.
        let entry: Awaited<ReturnType<typeof createManualEntry>>;
        let parallelWith: ReturnType<typeof overlapConflictFields> | null = null;
        try {
          entry = await createManualEntry(actor, targetUserId, { ...input, allowOverlapOverride: false });
        } catch (err) {
          const overlap = overlapOf(err);
          if (!overlap) throw err;
          if (overlap.sameClient || args.confirmParallel !== true) {
            return toolText(overlapToolText(overlap, client.value.name, "create_time_entry", employee?.name));
          }
          entry = await createManualEntry(actor, targetUserId, { ...input, allowOverlapOverride: true });
          parallelWith = overlapConflictFields(overlap);
        }
        return toolJson({
          created: true,
          ...(employee ? { employee: employee.name } : {}),
          ...(parallelWith ? { parallel: true, parallelWith } : {}),
          ...(args.intoOpenBank && entry.startAt.getTime() !== startAt.getTime()
            ? { movedIntoOpenBank: true, note: entry.note }
            : {}),
          entryId: entry.id,
          client: client.value.name,
          ...entryCategoryFields(category),
          task: taskTitle,
          startAt: entry.startAt.toISOString(),
          endAt: entry.endAt ? entry.endAt.toISOString() : null,
          actualMinutes: entry.actualSeconds === null ? null : Math.round(entry.actualSeconds / 60),
          billableMinutes: entry.billableSeconds === null ? null : Math.round(entry.billableSeconds / 60),
        });
      } catch (err) {
        if (err instanceof ClosedBankError) return toolText(closedBankToolText(err));
        console.error("[mcp] create_time_entry failed", err);
        return toolFailure(err);
      }
    }
  );

  // ------------------------------------------------- correcting an entry
  //
  // 19.11.2026: until now a wrong entry made through Claude could only be
  // fixed on the screen. Claude recorded an entry at the wrong hours to
  // dodge an overlap, and the only way forward from the connector was a
  // second entry, which would have billed the same work twice. These two
  // tools call the same domain functions as the "הזמן שלי" screen
  // (updateTimeEntry, deleteTimeEntry), so the 48-hour self-edit window,
  // the overlap rule, the closed hour bank, the revision history and the
  // audit row all apply exactly as they do there.
  //
  // Finished entries only. A running timer is changed with
  // update_timer_note and stop_timer. From 29.11.2026 a manager or admin
  // may also correct a colleague's entry, as on the time entries screen,
  // after the user confirmed it (see editableFinishedEntry).

  server.registerTool(
    "update_time_entry",
    {
      title: "Correct a time entry",
      description:
        "Changes a finished time entry: its times, note, category or task. Employees change only their own entries; a manager or admin can also correct a colleague's, as on Ankora's time entries screen. Pass the entryId from list_my_time_entries, list_team_time_entries or create_time_entry, and only the fields that change. To change the times pass date, start and end together, as the wall clock in Asia/Jerusalem. Confirm the change with the user before calling. Ankora applies the same rules as the app's edit form: an employee can change their own entry only within 48 hours of its start, and time that overlaps an entry on another client is not saved on the first call: ask the user whether to keep both in parallel, and only then call again with confirmParallel: true. A colleague's entry is not changed on the first call either: warn the user whose hours they are changing, and only after they confirm call again with confirmOtherEmployee: true. A running timer is changed with update_timer_note or stop_timer, not here.",
      inputSchema: z.object({
        entryId: z
          .string()
          .describe("The entry's id, from list_my_time_entries, list_team_time_entries or create_time_entry. Never typed or guessed."),
        date: DATE.optional().describe("The day of the corrected times, YYYY-MM-DD. Pass with start and end."),
        start: CLOCK.optional().describe("Corrected start time, 24-hour HH:MM. Pass with date and end."),
        end: CLOCK.optional().describe("Corrected end time, 24-hour HH:MM. Must be after start. Pass with date and start."),
        note: z.string().optional().describe("The new note. Replaces the existing one entirely."),
        category: z.string().optional().describe("New category name, when the user wants a different one. Leave it out to keep the current one."),
        task: z
          .string()
          .optional()
          .describe("Title of an existing task on the same client to link this time to, as the user referred to it."),
        reason: z.string().optional().describe("Why the entry is being corrected, in a few words. Saved in the entry's history."),
        confirmParallel: z
          .boolean()
          .optional()
          .describe(
            "Set to true only after Ankora refused the change because the new times overlap an entry on another client, and the user explicitly agreed to keep both in parallel. Never on a first attempt."
          ),
        confirmOtherEmployee: z
          .boolean()
          .optional()
          .describe(
            "Set to true only after Ankora said the entry belongs to another employee, you warned the user, and they explicitly confirmed changing that employee's hours. Never on a first attempt."
          ),
        closedBankOverrideReason: z
          .string()
          .optional()
          .describe(
            "Only for SUPER_ADMIN or ANKORA_ADMIN, and only after the user saw Ankora's warning about changing a closed hour bank and confirmed it: why the entry must change anyway. Recorded in the audit log."
          ),
      }),
      annotations: TOOL_ANNOTATIONS.update_time_entry,
    },
    async (
      args: {
        entryId: string;
        date?: string;
        start?: string;
        end?: string;
        note?: string;
        category?: string;
        task?: string;
        reason?: string;
        confirmParallel?: boolean;
        confirmOtherEmployee?: boolean;
        closedBankOverrideReason?: string;
      },
      ctx: ServerContext
    ) => {
      try {
        const actor = actorOf(ctx);
        const found = await editableFinishedEntry(actor, args.entryId, "change", args.confirmOtherEmployee);
        if (!found.ok) return toolText(found.text);
        const { entry, owner } = found;

        const timeArgs = [args.date, args.start, args.end].filter((v) => v !== undefined).length;
        if (timeArgs !== 0 && timeArgs !== 3) {
          return toolText("Nothing was changed. To change the times, pass date, start and end together.");
        }
        let startAt: Date | undefined;
        let endAt: Date | undefined;
        if (timeArgs === 3) {
          // The same helper the edit form uses, for the reason create_time_entry gives.
          startAt = combineWallClockTime(args.date!, args.start!);
          endAt = combineWallClockTime(args.date!, args.end!);
          if (endAt <= startAt) {
            return toolText(
              `Nothing was changed. The end time (${args.end}) is not after the start time (${args.start}). Ankora does not record entries that span midnight as one row.`
            );
          }
        }

        let taskId: string | undefined;
        let taskTitle: string | null = entry.task?.title ?? null;
        if (args.task?.trim()) {
          const task = await lookupTask(actor, args.task, { clientId: entry.clientId });
          if (!task.ok) return toolText(task.message);
          taskId = task.value.id;
          taskTitle = task.value.name;
        }

        let categoryId: string | undefined;
        let categoryName: string | null = entry.category?.name ?? null;
        if (args.category?.trim()) {
          const category = await lookupCategory(actor, entry.clientId, args.category);
          if (!category.ok) return toolText(category.message);
          categoryId = category.value.id;
          categoryName = category.value.name;
        }

        if (startAt === undefined && args.note === undefined && taskId === undefined && categoryId === undefined) {
          return toolText("Nothing was changed: no new times, note, category or task were given.");
        }

        const input = {
          startAt,
          endAt,
          note: args.note,
          taskId,
          categoryId,
          reason: args.reason?.trim() || null,
          closedBankOverride: args.closedBankOverrideReason?.trim() ? { reason: args.closedBankOverrideReason.trim() } : null,
        };

        // Tried without the override first, as in create_time_entry: the
        // domain's override also pushes a same-client overlap through for
        // a manager, which is more than the user agreed to.
        let updated: Awaited<ReturnType<typeof updateTimeEntry>>;
        let parallelWith: ReturnType<typeof overlapConflictFields> | null = null;
        try {
          updated = await updateTimeEntry(actor, entry.id, { ...input, allowOverlapOverride: false });
        } catch (err) {
          const overlap = overlapOf(err);
          if (!overlap) throw err;
          if (overlap.sameClient || args.confirmParallel !== true) {
            return toolText(overlapToolText(overlap, entry.client.name, "update_time_entry", owner ?? undefined));
          }
          updated = await updateTimeEntry(actor, entry.id, { ...input, allowOverlapOverride: true });
          parallelWith = overlapConflictFields(overlap);
        }

        return toolJson({
          updated: true,
          ...(parallelWith ? { parallel: true, parallelWith } : {}),
          ...(owner ? { employee: owner } : {}),
          entryId: updated.id,
          client: entry.client.name,
          category: categoryName,
          task: taskTitle,
          startAt: updated.startAt.toISOString(),
          endAt: updated.endAt ? updated.endAt.toISOString() : null,
          actualMinutes: updated.actualSeconds === null ? null : Math.round(updated.actualSeconds / 60),
          billableMinutes: updated.billableSeconds === null ? null : Math.round(updated.billableSeconds / 60),
          note: updated.note,
        });
      } catch (err) {
        if (err instanceof ClosedBankError) return toolText(closedBankToolText(err, "Nothing was changed."));
        console.error("[mcp] update_time_entry failed", err);
        return toolFailure(err);
      }
    }
  );

  server.registerTool(
    "delete_time_entry",
    {
      title: "Delete a time entry",
      description:
        "Deletes a finished time entry, as the delete button in the app does. Employees delete only their own entries; a manager or admin can also delete a colleague's, as on Ankora's time entries screen. Pass the entryId from list_my_time_entries, list_team_time_entries or create_time_entry. Before calling, show the user the entry (client, date, times, note) and ask them to confirm the deletion. A colleague's entry is not deleted on the first call: warn the user whose hours they are deleting, and only after they confirm call again with confirmOtherEmployee: true. The entry stops counting toward the client's hours; Ankora keeps it in its audit history. Use update_time_entry instead when only the times or the note are wrong. A running timer is not deleted here: stop it with stop_timer, or discard it in the app.",
      inputSchema: z.object({
        entryId: z
          .string()
          .describe("The entry's id, from list_my_time_entries, list_team_time_entries or create_time_entry. Never typed or guessed."),
        confirmOtherEmployee: z
          .boolean()
          .optional()
          .describe(
            "Set to true only after Ankora said the entry belongs to another employee, you warned the user, and they explicitly confirmed deleting that employee's hours. Never on a first attempt."
          ),
        closedBankOverrideReason: z
          .string()
          .optional()
          .describe(
            "Only for SUPER_ADMIN or ANKORA_ADMIN, and only after the user saw Ankora's warning about changing a closed hour bank and confirmed it: why the entry must be deleted anyway. Recorded in the audit log."
          ),
      }),
      annotations: TOOL_ANNOTATIONS.delete_time_entry,
    },
    async (
      args: { entryId: string; confirmOtherEmployee?: boolean; closedBankOverrideReason?: string },
      ctx: ServerContext
    ) => {
      try {
        const actor = actorOf(ctx);
        const found = await editableFinishedEntry(actor, args.entryId, "delete", args.confirmOtherEmployee);
        if (!found.ok) return toolText(found.text);
        const { entry, owner } = found;

        await deleteTimeEntry(actor, entry.id, {
          closedBankOverride: args.closedBankOverrideReason?.trim() ? { reason: args.closedBankOverrideReason.trim() } : null,
        });

        return toolJson({
          deleted: true,
          ...(owner ? { employee: owner } : {}),
          entryId: entry.id,
          client: entry.client.name,
          category: entry.category?.name ?? null,
          task: entry.task?.title ?? null,
          startAt: entry.startAt.toISOString(),
          endAt: entry.endAt ? entry.endAt.toISOString() : null,
          actualMinutes: entry.actualSeconds === null ? null : Math.round(entry.actualSeconds / 60),
          note: entry.note,
        });
      } catch (err) {
        if (err instanceof ClosedBankError) return toolText(closedBankToolText(err, "Nothing was deleted."));
        console.error("[mcp] delete_time_entry failed", err);
        return toolFailure(err);
      }
    }
  );

  // ---------------------------------------------------------------- tasks
  //
  // Phase 16. Tasks existed in Ankora since Phase 9, with assignee and due
  // date added in Phase 10 and written by the important-dates job ever
  // since - but no read or write path exposed either. The domain functions
  // these tools call were completed in the same change; see the Phase 16
  // note at the top of lib/app-domain/tasks.ts.
  //
  // Note what these tools do NOT assert: `time_entry.edit_others`. Task
  // visibility has always followed client access, not the hours
  // permission, and assignableUsers() keeps assignment inside the same
  // boundary.

  server.registerTool(
    "list_tasks",
    {
      title: "List tasks",
      description:
        "Lists Ankora tasks on the clients the signed-in employee works with. Defaults to unfinished tasks (open and in progress) assigned to nobody in particular - pass `mine: true` for the user's own plate, or `overdue: true` for anything past its due date. Answers 'what do I need to do today', 'what's overdue', 'what's open on this client'. Each task carries a `url` that opens it in the Ankora app; use it when the user wants to point someone at the task (an email, a message, a summary). It is for Ankora staff: it needs an app sign-in and clients cannot open it.",
      inputSchema: z.object({
        client: z.string().optional().describe("Client name, as the user said it. Omit for all clients."),
        mine: z.boolean().optional().describe("Only tasks assigned to the signed-in employee."),
        person: z
          .string()
          .optional()
          .describe("Only tasks assigned to this colleague, by name or email. Requires `client`. Ignored when `mine` is set."),
        unassigned: z.boolean().optional().describe("Only tasks with nobody assigned."),
        search: z
          .string()
          .optional()
          .describe(
            "Free text. Matches the task's title, the client-facing title, its details, its outcome sentence, its thread and the client's name - anything a person would remember about it. Two characters minimum; shorter is ignored."
          ),
        supervising: z
          .boolean()
          .optional()
          .describe(
            "Only tasks the signed-in employee supervises. Combine with `awaitingApproval` for the ones actually waiting on them."
          ),
        awaitingApproval: z
          .boolean()
          .optional()
          .describe("Only tasks whose work is finished and waiting for a supervisor to sign them off."),
        overdue: z.boolean().optional().describe("Only tasks whose due date has passed."),
        dueBy: DATE.optional().describe("Only tasks due on or before this date, YYYY-MM-DD."),
        includeDone: z.boolean().optional().describe("Include completed and archived tasks. Off by default."),
        limit: z.number().int().min(1).max(MAX_ENTRIES).optional(),
      }),
      annotations: READ_ONLY,
    },
    async (
      args: {
        client?: string;
        mine?: boolean;
        person?: string;
        unassigned?: boolean;
        search?: string;
        supervising?: boolean;
        awaitingApproval?: boolean;
        overdue?: boolean;
        dueBy?: string;
        includeDone?: boolean;
        limit?: number;
      },
      ctx: ServerContext
    ) => {
      try {
        const actor = actorOf(ctx);

        let clientId: string | undefined;
        let clientName: string | null = null;
        if (args.client) {
          const client = await lookupClient(actor, args.client);
          if (!client.ok) return toolText(client.message);
          clientId = client.value.id;
          clientName = client.value.name;
        }

        let assignedToId: string | undefined;
        if (args.mine) {
          assignedToId = actor.id;
        } else if (args.person) {
          if (!clientId) {
            return toolText(
              "Filtering by colleague needs a client too, because who may be assigned work is decided per client. Pass `client` as well, or use `mine` for your own tasks."
            );
          }
          const person = await lookupAssignee(actor, clientId, args.person);
          if (!person.ok) return toolText(person.message);
          assignedToId = person.value.id;
        }

        const now = new Date();
        const baseUrl = appBaseUrl();
        // `overdue` and `dueBy` are the same filter with a different
        // cutoff; when both arrive, the tighter one wins rather than
        // silently dropping one of the user's two conditions.
        const dueBy = args.dueBy ? localDateTimeToUtc(args.dueBy, "23:59", actor.timezone) : undefined;
        const dueBefore =
          args.overdue && dueBy ? new Date(Math.min(now.getTime(), dueBy.getTime())) : args.overdue ? now : dueBy;

        const tasks = await listTasks(actor, {
          // 28.10.2026: nothing marked "בלי AI" is listed.
          forAi: true,
          clientId,
          assignedToId,
          unassigned: args.unassigned || undefined,
          q: args.search,
          supervisorId: args.supervising ? actor.id : undefined,
          dueBefore,
          // `awaitingApproval` is a status, so it wins over the default
          // open set rather than narrowing it: asking for work waiting on
          // a signature and getting everything open back would be an
          // answer to a different question.
          status: args.awaitingApproval ? "PENDING_APPROVAL" : undefined,
          statusIn: args.includeDone ? undefined : OPEN_STATUSES,
        });

        const page = tasks.slice(0, args.limit ?? MAX_ENTRIES);
        return toolJson({
          client: clientName,
          count: page.length,
          truncated: tasks.length > page.length,
          totalMatching: tasks.length,
          userTimezone: actor.timezone,
          tasks: page.map((t: TaskLike) => serializeTask(t, { timeZone: actor.timezone, now, baseUrl })),
        });
      } catch (err) {
        console.error("[mcp] list_tasks failed", err);
        return toolFailure(err);
      }
    }
  );

  server.registerTool(
    "list_assignable_people",
    {
      title: "List who a task can be assigned to",
      description:
        "Lists the colleagues who can be given a task on one client. Only people with access to that client appear, because anyone else would never see the task. Use this when the user asks who could take something on, or when create_task/update_task reports a person it could not match - those tools match names themselves.",
      inputSchema: z.object({
        client: z.string().describe("Client name, as the user said it. Ankora matches it and says so if it is unrecognised or ambiguous."),
      }),
      annotations: READ_ONLY,
    },
    async (args: { client: string }, ctx: ServerContext) => {
      try {
        const actor = actorOf(ctx);
        const client = await lookupClient(actor, args.client);
        if (!client.ok) return toolText(client.message);
        const people = await assignableUsers(actor, client.value.id);
        return toolJson({ client: client.value.name, count: people.length, people });
      } catch (err) {
        console.error("[mcp] list_assignable_people failed", err);
        return toolFailure(err);
      }
    }
  );

  server.registerTool(
    "create_task",
    {
      title: "Open a task",
      description:
        "Creates a new Ankora task on one client, optionally with its steps, a supervisor and portal visibility in the same call. The task is visible to everyone who works on that client; the client sees it on their portal only if `clientVisible` is true. Assigning it, or naming a supervisor, is allowed only for colleagues with access to that client; pass the name the user said and Ankora will refuse with the usable names if it does not match. Calling this twice creates two tasks, so confirm the title, client and owner with the user before retrying. Every task gets a category, because a timer cannot run on a task without one: when the user did not name a category, do not ask them for it - pass the one you judge fits best if you know this client's categories, or omit it and Ankora picks one from the task's wording and how similar work was filed. An automatic pick comes back with `categoryOptions`, the client's other categories and what each is for: if one of them clearly fits the work better, set it with update_task. The result includes the new task's `url` in the Ankora app (staff sign-in required, not for clients). After creating, always tell the user which category the task got (say it was chosen automatically when `categoryAutoPicked` is true, so they know they can change it, and say plainly when `categoryNote` calls it low confidence) and give them the `url`, quoted exactly.",
      inputSchema: z.object({
        client: z.string().describe("Client name, as the user said it. Ankora matches it and says so if it is unrecognised or ambiguous."),
        title: z.string().min(1).describe("What needs to be done. One line, as a person would write it."),
        category: z
          .string()
          .optional()
          .describe(
            "Category name: the one the user named, or the one you judge fits best. Never ask the user for it. Omit it and Ankora chooses one automatically and says which in `category`."
          ),
        assignTo: z
          .string()
          .optional()
          .describe("Colleague's name or email. Omit to leave it unassigned; pass the user's own name for themselves."),
        due: DATE.optional().describe("Due date, YYYY-MM-DD. Treated as the end of that day in the user's timezone."),
        details: z
          .string()
          .optional()
          .describe(
            "Everything a colleague needs to pick this up without asking: an address, a reference number, what was already tried. Markdown for emphasis, lists and links; no headings or tables. Omit when the title says it all."
          ),
        priority: z
          .enum(["LOW", "NORMAL", "HIGH", "URGENT"])
          .optional()
          .describe("How urgent. Omit unless the user said so - NORMAL is the default and most work is ordinary."),
        supervisor: z
          .string()
          .optional()
          .describe("Colleague's name or email to watch over this task. Must have access to the client. Clients cannot be supervisors."),
        requireApproval: z
          .boolean()
          .optional()
          .describe("Whether the supervisor must sign it off before it can close. Needs `supervisor`."),
        clientVisible: z
          .boolean()
          .optional()
          .describe(
            "Show this task on the client's portal as a promise they can follow. Off by default: most internal work is not something the client needs to watch. A visible task cannot be closed later without an outcome sentence."
          ),
        clientTitle: z
          .string()
          .optional()
          .describe("The title the client sees, in their language, when it should differ from the internal title. Only meaningful with clientVisible."),
        mappingTask: z.boolean().optional().describe("A mapping task: one that maps how the client works (systems, people, requests, rules), such as a handover's \"מיפוי וצפייה\" stage. What it learns is proposed to the client file before it closes, and closing reminds when it was not. A description with the handover's \"שלב: מיפוי וצפייה\" line marks it on its own."),
        steps: z
          .array(z.string().min(1))
          .max(MAX_STEPS)
          .optional()
          .describe(
            `Checklist steps to create under this task, in order, as one-line titles. Up to ${MAX_STEPS}. Steps are internal and never shown on the portal.`
          ),
      }),
      annotations: WRITES,
    },
    async (
      args: {
        client: string;
        title: string;
        category?: string;
        assignTo?: string;
        due?: string;
        details?: string;
        priority?: "LOW" | "NORMAL" | "HIGH" | "URGENT";
        supervisor?: string;
        requireApproval?: boolean;
        mappingTask?: boolean;
        clientVisible?: boolean;
        clientTitle?: string;
        steps?: string[];
      },
      ctx: ServerContext
    ) => {
      try {
        const actor = actorOf(ctx);
        // Checked before any lookup, so a refused call writes nothing.
        if (args.requireApproval && !args.supervisor) {
          return toolText("requireApproval needs a supervisor - pass `supervisor` as well, or drop requireApproval.");
        }

        const client = await lookupClient(actor, args.client);
        if (!client.ok) return toolText(client.message);

        let categoryId: string | null = null;
        let categoryName: string | null = null;
        let autoCategory: CategoryPick | null = null;
        if (args.category) {
          const category = await lookupCategory(actor, client.value.id, args.category);
          if (!category.ok) return toolText(category.message);
          categoryId = category.value.id;
          categoryName = category.value.name;
        } else {
          // 15.10.2026 (Ariel): never leave it empty. A task without a
          // category cannot be timed, so the user would have to open the
          // app and fill it in before starting work. Picked here, reported
          // in the answer, and one click to change from the task's link.
          autoCategory = await autoPickCategory(actor, client.value.id, [args.title, args.details ?? ""].join("\n"));
          if (autoCategory) {
            categoryId = autoCategory.id;
            categoryName = autoCategory.name;
          }
        }

        let assignedToId: string | null = null;
        let assigneeName: string | null = null;
        if (args.assignTo) {
          const person = await lookupAssignee(actor, client.value.id, args.assignTo);
          if (!person.ok) return toolText(person.message);
          assignedToId = person.value.id;
          assigneeName = person.value.name;
        }

        // Same lookup as the assignee: the same question (who, among the
        // people with access to this client) and the same refusal for a
        // client-side user, who can never sign for Ankora's work.
        let supervisorId: string | null = null;
        let supervisorName: string | null = null;
        if (args.supervisor) {
          const person = await lookupAssignee(actor, client.value.id, args.supervisor);
          if (!person.ok) return toolText(person.message);
          supervisorId = person.value.id;
          supervisorName = person.value.name;
        }

        const task = await createTask(actor, {
          clientId: client.value.id,
          categoryId,
          title: args.title,
          description: args.details ?? null,
          priority: args.priority,
          assignedToId,
          supervisorId,
          requiresApproval: args.requireApproval ?? false,
          clientVisible: args.clientVisible ?? false,
          clientTitle: args.clientVisible ? (args.clientTitle ?? null) : null,
          ...(args.mappingTask !== undefined ? { mappingTask: args.mappingTask } : {}),
          // End of the due day, not its start: a task due today should not
          // read as overdue at nine in the morning.
          dueDate: args.due ? localDateTimeToUtc(args.due, "23:59", actor.timezone) : null,
        });

        // Steps one at a time through createTask, like the app's own
        // "add step" and the SOP templates, so every rule a step obeys is
        // checked. If one fails the task and the earlier steps stay, and
        // the answer says exactly which ones exist - a retry of the whole
        // call would create a second task.
        const createdSteps: string[] = [];
        let stepError: string | null = null;
        for (const step of args.steps ?? []) {
          try {
            await createTask(actor, { clientId: client.value.id, title: step, parentId: task.id });
            createdSteps.push(step);
          } catch (err) {
            console.error("[mcp] create_task step failed", err);
            stepError = `The task was created, but adding steps stopped at "${step}". Do not call create_task again; add the remaining steps with add_task_steps.`;
            break;
          }
        }

        // P8: the task, with its steps, looks like connecting a new vendor.
        const vendorCheck = await checkVendorSignalSafely(task.id, createdSteps.join("\n") || null);
        return toolJson({
          created: true,
          taskId: task.id,
          url: taskUrl(appBaseUrl(), task.id),
          title: task.title,
          client: client.value.name,
          category: categoryName,
          categoryAutoPicked: autoCategory !== null,
          ...(autoCategory
            ? { categoryNote: describePick(autoCategory), categoryOptions: await categoryOptions(client.value.id, autoCategory.id) }
            : {}),
          assignedTo: assigneeName,
          supervisor: supervisorName,
          requiresApproval: task.requiresApproval,
          clientVisible: task.clientVisible,
          dueDate: args.due ?? null,
          status: task.status,
          priority: task.priority,
          steps: createdSteps,
          ...(stepError ? { warning: stepError } : {}),
          ...(vendorCheck ? { vendorCheck, next: VENDOR_CHECK_NEXT } : {}),
        });
      } catch (err) {
        console.error("[mcp] create_task failed", err);
        return toolFailure(err);
      }
    }
  );

  server.registerTool(
    "update_task",
    {
      title: "Update a task",
      description:
        "Changes an existing Ankora task: its status, owner, supervisor, due date, title, category, portal visibility or what it is waiting on. Identify the task by its title; if two tasks share one, Ankora will say so rather than guess. Only the fields you pass are changed - omitting a field leaves it alone. Use `clearAssignee` or `clearDue` to empty a field rather than passing an empty string. Finishing a task the client can see also needs `outcome`, one sentence in their language saying what came of it; Ankora refuses the close without it, because that sentence is what the client reads on their portal. A task that still has no category gets one chosen automatically with any change (a timer cannot run without it). " +
        FIELD_NOTES_SENTENCE,
      inputSchema: z.object({
        task: z.string().optional().describe("The task's title, or enough of it to identify it. Not needed when `taskId` is given."),
        taskId: z
          .string()
          .optional()
          .describe("The task's exact id, when you have it (an Ankora prompt or an earlier tool result gives it). Preferred over the title: titles can repeat."),
        client: z.string().optional().describe("Client name, to disambiguate when several tasks share a title."),
        includeDone: z
          .boolean()
          .optional()
          .describe("Look among completed and archived tasks too - needed to reopen something already finished."),
        status: z
          .enum(["OPEN", "IN_PROGRESS", "PENDING_APPROVAL", "DONE", "ARCHIVED"])
          .optional()
          .describe(
            "New status. PENDING_APPROVAL means the work is finished and waiting for the supervisor to sign it off; DONE means finished; ARCHIVED means dropped without being done. A task that requires approval reaches DONE only from PENDING_APPROVAL, and only its supervisor may make that move."
          ),
        title: z.string().min(1).optional().describe("New title, replacing the old one."),
        category: z
          .string()
          .optional()
          .describe("New category for the task. Omit to keep the current one; a task with none gets one chosen automatically."),
        assignTo: z.string().optional().describe("Colleague's name or email to hand it to."),
        clearAssignee: z.boolean().optional().describe("Remove the current owner, leaving it unassigned."),
        due: DATE.optional().describe("New due date, YYYY-MM-DD."),
        clearDue: z.boolean().optional().describe("Remove the due date."),
        details: z
          .string()
          .optional()
          .describe(
            "Replace the task's details with this. Markdown for emphasis, lists and links. Pass an empty string to clear them."
          ),
        priority: z
          .enum(["LOW", "NORMAL", "HIGH", "URGENT"])
          .optional()
          .describe("New priority."),
        supervisor: z
          .string()
          .optional()
          .describe(
            "Colleague's name or email to watch over this task. A supervisor alone only watches; set `requireApproval` as well if they have to agree before it closes."
          ),
        clearSupervisor: z
          .boolean()
          .optional()
          .describe("Remove the supervisor. Also switches off any approval requirement, since nobody would be left to give it."),
        requireApproval: z
          .boolean()
          .optional()
          .describe(
            "Whether this task needs the supervisor's sign-off before it can be finished. Turning it on needs a supervisor. Once the task is waiting for approval, only the supervisor may switch it off."
          ),
        outcome: z
          .string()
          .min(1)
          .optional()
          .describe(
            "One sentence, in the client's own language, saying what actually came of this. Required to finish a task the client can see - Ankora refuses DONE without it. Write what happened, not what it was called: the client reads this on their portal and it goes into their monthly summary."
          ),
        clientVisible: z
          .boolean()
          .optional()
          .describe("Show (true) or hide (false) this task on the client's portal. Making a finished task visible needs an outcome sentence."),
        clientTitle: z
          .string()
          .optional()
          .describe("The title the client sees on their portal. Pass an empty string to fall back to the internal title."),
        waitingOn: z
          .enum(["CLIENT", "SUPPLIER", "INTERNAL", "OTHER"])
          .optional()
          .describe(
            "Mark the task as blocked, waiting on someone. CLIENT shows on the client's portal as 'waiting for you', so use it only when the client themselves has to act. Cannot be set on a finished task."
          ),
        waitingReason: z
          .string()
          .optional()
          .describe("What exactly is being waited for, in one line. Only with waitingOn. Internal: never shown to the client."),
        clientRequest: z
          .string()
          .optional()
          .describe(
            "What we ask the client to do, as one sentence addressed to them: what, where and how long it takes. Shown on their portal under 'waiting for you' while the task waits on the client. Pass an empty string to clear it."
          ),
        clearWaiting: z.boolean().optional().describe("The task is no longer waiting on anyone."),
        mappingTask: z.boolean().optional().describe("A mapping task: one that maps how the client works (systems, people, requests, rules), such as a handover's \"מיפוי וצפייה\" stage. What it learns is proposed to the client file before it closes, and closing reminds when it was not. A description with the handover's \"שלב: מיפוי וצפייה\" line marks it on its own."),
      }),
      annotations: { ...WRITES, idempotentHint: true },
    },
    async (
      args: {
        task?: string;
        taskId?: string;
        client?: string;
        includeDone?: boolean;
        status?: "OPEN" | "IN_PROGRESS" | "PENDING_APPROVAL" | "DONE" | "ARCHIVED";
        title?: string;
        category?: string;
        assignTo?: string;
        clearAssignee?: boolean;
        due?: string;
        clearDue?: boolean;
        details?: string;
        priority?: "LOW" | "NORMAL" | "HIGH" | "URGENT";
        supervisor?: string;
        clearSupervisor?: boolean;
        requireApproval?: boolean;
        outcome?: string;
        mappingTask?: boolean;
        clientVisible?: boolean;
        clientTitle?: string;
        waitingOn?: "CLIENT" | "SUPPLIER" | "INTERNAL" | "OTHER";
        waitingReason?: string;
        clearWaiting?: boolean;
        clientRequest?: string;
      },
      ctx: ServerContext
    ) => {
      try {
        const actor = actorOf(ctx);

        if (args.waitingOn && args.clearWaiting) {
          return toolText("Pass either waitingOn or clearWaiting, not both - they contradict each other.");
        }
        if (args.waitingReason !== undefined && !args.waitingOn) {
          return toolText("waitingReason needs waitingOn - say who the task is waiting on.");
        }
        if (args.assignTo && args.clearAssignee) {
          return toolText("Pass either assignTo or clearAssignee, not both - they contradict each other.");
        }
        if (args.due && args.clearDue) {
          return toolText("Pass either due or clearDue, not both - they contradict each other.");
        }
        if (args.supervisor && args.clearSupervisor) {
          return toolText("Pass either supervisor or clearSupervisor, not both - they contradict each other.");
        }

        let clientId: string | undefined;
        if (args.client && !args.taskId) {
          const client = await lookupClient(actor, args.client);
          if (!client.ok) return toolText(client.message);
          clientId = client.value.id;
        }

        // By exact id when the model has one ("קדם עם קלוד" prompts carry
        // it), checked against client access exactly like a title.
        if (!args.taskId?.trim() && !args.task?.trim()) {
          return toolText("Say which task: pass its title in `task`, or its id in `taskId`.");
        }
        const found = args.taskId?.trim()
          ? await lookupTaskById(actor, args.taskId)
          : await lookupTask(actor, args.task as string, {
              clientId,
              includeClosed: args.includeDone,
            });
        if (!found.ok) return toolText(found.message);

        // The task's OWN client, not the optional `client` argument: that
        // one is only a disambiguation hint and may well be absent, while
        // an assignee or a category must be validated against the client
        // the task actually sits on.
        const taskClientId = found.value.clientId;

        const patch: Parameters<typeof updateTask>[2] = {};
        if (args.status !== undefined) patch.status = args.status;
        if (args.title !== undefined) patch.title = args.title;
        if (args.clearAssignee) patch.assignedToId = null;
        if (args.clearDue) patch.dueDate = null;
        if (args.due !== undefined) patch.dueDate = localDateTimeToUtc(args.due, "23:59", actor.timezone);
        if (args.outcome !== undefined) patch.clientOutcome = args.outcome;
        // An empty string is the model's only way to say "clear this",
        // since the schema has no clearDetails flag - updateTask already
        // reads a blank string as null.
        if (args.details !== undefined) patch.description = args.details;
        if (args.priority !== undefined) patch.priority = args.priority;
        // Clearing the supervisor clears the requirement with it. The
        // domain refuses a task that requires an approval nobody can
        // give, and a model asked to "take Dana off this" means the whole
        // arrangement, not half of it followed by an error.
        if (args.clearSupervisor) {
          patch.supervisorId = null;
          patch.requiresApproval = false;
        }
        if (args.requireApproval !== undefined) patch.requiresApproval = args.requireApproval;
        if (args.clientVisible !== undefined) patch.clientVisible = args.clientVisible;
        if (args.mappingTask !== undefined) patch.mappingTask = args.mappingTask;
        if (args.clientTitle !== undefined) patch.clientTitle = args.clientTitle;
        if (args.clientRequest !== undefined) patch.clientRequest = args.clientRequest;
        if (args.clearWaiting) patch.block = null;
        if (args.waitingOn) patch.block = { on: args.waitingOn, reason: args.waitingReason ?? null };

        let categoryName: string | null = null;
        if (args.category !== undefined) {
          const category = await lookupCategory(actor, taskClientId, args.category);
          if (!category.ok) return toolText(category.message);
          patch.categoryId = category.value.id;
          categoryName = category.value.name;
        }
        if (args.assignTo !== undefined) {
          const person = await lookupAssignee(actor, taskClientId, args.assignTo);
          if (!person.ok) return toolText(person.message);
          patch.assignedToId = person.value.id;
        }
        if (args.supervisor !== undefined) {
          // The same lookup as the assignee, because it is the same
          // question: who, among the people with access to this client,
          // is this. A supervisor without that access could not open the
          // task they are being asked to sign for, and updateTask refuses
          // it either way.
          const person = await lookupAssignee(actor, taskClientId, args.supervisor);
          if (!person.ok) return toolText(person.message);
          patch.supervisorId = person.value.id;
        }

        if (Object.keys(patch).length === 0) {
          return toolText(
            "Nothing to change - pass at least one of status, title, category, assignTo, supervisor, due, outcome, clientVisible, clientTitle, clientRequest, mappingTask, waitingOn or clearWaiting."
          );
        }

        // 15.10.2026 (Ariel): a task that reached this point without a
        // category - opened before create_task filled one in, or in the
        // app - gets one now, alongside whatever else was asked. Only after
        // the "nothing to change" check, so it never becomes a write of its
        // own. Steps are checklist lines, not timed work, and keep none.
        let autoCategory: CategoryPick | null = null;
        if (args.category === undefined) {
          const info = await taskCategoryInfo(found.value.id);
          if (info && !info.categoryId && !info.parentId) {
            const text = [args.title ?? info.title, args.details ?? info.description ?? ""].join("\n");
            autoCategory = await autoPickCategory(actor, taskClientId, text);
            if (autoCategory) {
              patch.categoryId = autoCategory.id;
              categoryName = autoCategory.name;
            }
          }
        }

        const updated = await updateTask(actor, found.value.id, patch);
        // 19.10.2026: a task that produced a procedure, or mapped
        // something, and closes with nothing proposed to the client file.
        // Never blocks: the close above already happened. A failed check
        // must not turn a successful close into an error either.
        const reminder = await procedureReminderFor(updated.id, args.status).catch((err) => {
          console.error("[mcp] update_task procedure check failed", err);
          return null;
        });
        // P8: an open question on this task, new or still unanswered.
        const vendorCheck = await checkVendorSignalSafely(updated.id);
        return toolJson(withFieldNotes({
          updated: true,
          taskId: updated.id,
          url: taskUrl(appBaseUrl(), updated.id),
          title: updated.title,
          status: updated.status,
          client: found.value.clientName,
          changed: Object.keys(patch),
          ...(categoryName ? { category: categoryName } : {}),
          categoryAutoPicked: autoCategory !== null,
          ...(autoCategory
            ? { categoryNote: describePick(autoCategory), categoryOptions: await categoryOptions(taskClientId, autoCategory.id) }
            : {}),
          ...(reminder ? { reminder: reminder.forClaude } : {}),
          ...(vendorCheck ? { vendorCheck, next: VENDOR_CHECK_NEXT } : {}),
        }, UPDATE_TASK_NOTES));
      } catch (err) {
        console.error("[mcp] update_task failed", err);
        return toolFailure(err);
      }
    }
  );

  // Steps, comments, a full read of one task, and the portal's decisions.
  registerTaskExtraTools(server);
  registerDocumentTools(server);
  registerClientFileTools(server);
  registerProcessTools(server);
  registerDateTools(server);
  registerEmployeeTools(server);
  registerHourBankTools(server);
  registerApprovalTools(server);
  registerCommsTools(server);
  registerMailboxTools(server);
  registerUsageTools(server);
  registerSystemIssueTools(server);
  registerAgentTools(server);
  // New-client wizard (26.11.2026).
  registerOnboardingTools(server);
}

export { TOOL_ANNOTATIONS, TEAM_TOOLS, WRITE_TOOLS } from "@/lib/mcp/annotations";
export { canSeeOthersTime };
