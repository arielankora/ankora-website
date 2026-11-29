"use server";
import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { domainErrorText } from "@/lib/i18n/domain-errors";
import { requireUser } from "@/lib/app-auth/session";
import { addTaskComment, applyTaskTemplate, createTask, deleteTaskComment, recordClientApproval, setStepDone, setStepEvidenceLink, setTaskProcess, updateTask } from "@/lib/app-domain/tasks";
import { procedureReminderForScreen } from "@/lib/app-domain/procedure-to-file";
import { addClientDocument, MAX_DOCUMENT_BYTES } from "@/lib/app-domain/client-documents";
import {
  combineWallClockTime,
  createManualEntry,
  getActiveTimers,
  OverlapError,
  startTimer,
  stopTimer,
  closedBankForStoppedEntry,
  SameClientTimerError,
  TimerLimitError,
  ParallelTimerConfirmationRequiredError,
  NoteRequiredError,
} from "@/lib/app-domain/time-entries";
import { MAX_PARALLEL_TIMERS } from "@/lib/app-domain/parallel-timers";
import { ClosedBankError } from "@/lib/app-domain/closed-bank-guard";
import { applyPlanSteps, approveTaskPlan, recordAdvancePromptCopied, saveTaskPlan } from "@/lib/app-domain/task-plans";
import { ForbiddenError } from "@/lib/app-auth/permissions";
import { prisma } from "@/lib/prisma";
import { listAccessibleClients } from "@/lib/app-domain/clients";
import { pickCategoryForTask } from "@/lib/app-domain/auto-category";
import { recordRunLesson } from "@/lib/app-domain/process-lessons";
import { addTaskPortalNote, removeTaskPortalNote } from "@/lib/app-domain/task-portal-notes";
import { decideVendorCheck } from "@/lib/app-domain/vendor-detections";
import { shareTask, type ShareChannel } from "@/lib/app-domain/task-share";
import {
  friendlyError as entryError,
  closedBankNoticeFrom,
  stoppedAcrossClosureText,
  closedBankOptionsFrom,
  overlapWarningFrom,
  type ManualEntryFormState,
} from "../../my-time/entry-errors";
import type { TaskBlocker, TaskPriority, TaskStatus } from "@prisma/client";
import type { AdvanceTimerOutcome } from "@/lib/advance-timer";
import { unexpectedActionError } from "@/lib/action-errors";

// Tasks phase 1, the writes behind /app/tasks/[id].
//
// Every one of them goes through lib/app-domain/tasks.ts's updateTask or
// lib/app-domain/time-entries.ts, never straight to Prisma - the close
// rule (assertClosable), the assignee rule (assertAssignable) and the
// parallel-timer rules all live in those modules, and a second
// write path around them is how a rule quietly stops applying.

/// ADR 0006: every refusal in the reader's language. A DomainError is
/// worded from its code; the typed errors here map to this screen's own
/// keys; anything else keeps its message, as before.
async function friendlyError(err: unknown): Promise<string> {
  const t = await getTranslations("tasks.detail.errors");
  if (err instanceof SameClientTimerError) return t("sameClientTimer");
  if (err instanceof TimerLimitError) return t("timerLimit", { max: MAX_PARALLEL_TIMERS });
  if (err instanceof ParallelTimerConfirmationRequiredError) return t("parallelConfirmation");
  if (err instanceof ForbiddenError) return t("forbidden");
  const domain = await domainErrorText(err);
  if (domain) return domain;
  return unexpectedActionError(err, t("generic"), "tasks/[id]");
}

async function errorText() {
  return getTranslations("tasks.detail.errors");
}

/// Everything the screen can change about the task itself.
///
/// One action rather than one per field, for the same reason the Tasks
/// row has one: `updateTask` already takes a patch where an absent key
/// means "leave it alone", so eight actions would be eight identical
/// permission checks and eight revalidations of the same three paths.
///
/// `null` is sent deliberately by the screen to clear a field, and
/// `undefined` (an absent key) means untouched. That distinction is the
/// whole contract of TaskPatch, so it is preserved here rather than
/// flattened into empty strings.
export async function updateTaskDetailAction(input: {
  taskId: string;
  title?: string;
  description?: string | null;
  priority?: TaskPriority;
  status?: TaskStatus;
  categoryId?: string | null;
  assignedToId?: string | null;
  dueDate?: string | null;
  clientOutcome?: string | null;
  // Tasks phase 2. Who this goes back to, and whether their agreement is
  // required before it closes. `approvedById` and `approvedAt` are not
  // here and never will be: the server writes the signature on the
  // transition, and a signature a browser can post is not one.
  supervisorId?: string | null;
  requiresApproval?: boolean;
  // The three portal fields. They are editable from the Tasks row as
  // well, and they belong here too: this screen is the task's own home,
  // and sending somebody back to a list to change what their client
  // reads is the kind of errand that makes a field stop being filled in.
  clientVisible?: boolean;
  clientTitle?: string | null;
  clientRequest?: string | null;
  /// Tasks phase 5. The full control lives on this screen, so this
  /// takes the whole thing: who we are waiting on and why, or null to
  /// say we are not waiting any more. The one-click gestures elsewhere
  /// (the list row, the timer) still speak in booleans and translate.
  block?: { on: TaskBlocker; reason?: string | null } | null;
  /// 20.10.2026: see Task.mappingTask.
  mappingTask?: boolean;
  /// 28.10.2026: see Task.aiExcluded.
  aiExcluded?: boolean;
}) {
  const user = await requireUser();
  try {
    const updated = await updateTask(user, input.taskId, {
      mappingTask: input.mappingTask,
      aiExcluded: input.aiExcluded,
      title: input.title,
      description: input.description,
      priority: input.priority,
      status: input.status,
      categoryId: input.categoryId,
      assignedToId: input.assignedToId,
      // The screen speaks in "2026-09-24" and the column stores an
      // instant. Parsed here rather than in the browser so the value that
      // reaches the database does not depend on the reader's clock.
      dueDate: input.dueDate === undefined ? undefined : input.dueDate ? new Date(input.dueDate) : null,
      clientOutcome: input.clientOutcome,
      supervisorId: input.supervisorId,
      requiresApproval: input.requiresApproval,
      clientVisible: input.clientVisible,
      clientTitle: input.clientTitle,
      clientRequest: input.clientRequest,
      // The date is not here, and cannot be: the domain owns it, so a
      // caller cannot back-date a wait. Same reasoning as completedAt.
      block: input.block,
    });
    revalidatePath(`/app/tasks/${input.taskId}`);
    revalidatePath("/app/tasks");
    // A status or visibility change on a promise is something a client
    // may be looking at right now, and something the home screen counts.
    revalidatePath("/app/portal");
    revalidatePath("/app");
    // 19.10.2026: closing a task whose procedure (or mapping) never
    // reached the client file. Shown as a banner; the close stands, and a
    // failed check is not allowed to make a successful close look failed.
    const procedureReminder = await procedureReminderForScreen(updated.id, updated.clientId, input.status);
    return {
      ok: true as const,
      procedureReminder,
      status: updated.status,
      supervisorId: updated.supervisorId,
      requiresApproval: updated.requiresApproval,
      approvedAt: updated.approvedAt?.toISOString() ?? null,
      startedAt: updated.startedAt?.toISOString() ?? null,
      completedAt: updated.completedAt?.toISOString() ?? null,
      clientVisible: updated.clientVisible,
      clientTitle: updated.clientTitle,
      clientRequest: updated.clientRequest,
      clientOutcome: updated.clientOutcome,
      blockedOn: updated.blockedOn,
      blockedReason: updated.blockedReason,
      blockedSince: updated.blockedSince?.toISOString() ?? null,
    };
  } catch (err) {
    return { ok: false as const, error: await friendlyError(err) };
  }
}

/// Start the clock on this task, from the task.
///
/// Team adoption wired the timer screen to a promise. This is the other
/// direction, and the more common one: a person is looking at the work,
/// not at a picker, and the moment they decide to do it is the moment the
/// clock should start.
///
/// What can stand in the way is another timer. A person may run two at
/// once, on two different clients (5.10.2026), so the screen asks before
/// it starts, and says which of two answers it got:
///
/// - `stopTimerId`: stop that timer first, then start here. The id is
///   the person's choice, not the server's guess, and must be one of
///   their own running timers.
/// - `confirmParallel`: run this one next to what is already running.
///   The domain refuses a second timer without it.
///
/// The category is the task's own. A task with none cannot start a timer
/// here at all, because a time entry without a category cannot be billed
/// and inventing one silently is worse than asking - the screen asks for
/// the category first (TimerButton's picker, 15.11.2026, saves it on the
/// task) and this refuses in case it is ever called without.
export async function startTimerForTaskAction(input: {
  taskId: string;
  stopTimerId?: string;
  confirmParallel?: boolean;
}) {
  const user = await requireUser();
  try {
    const task = await prisma.task.findFirst({
      where: { id: input.taskId, deletedAt: null },
      select: { id: true, clientId: true, categoryId: true, title: true },
    });
    if (!task) return { ok: false as const, error: (await errorText())("taskNotFound") };
    if (!task.categoryId) {
      return { ok: false as const, error: (await errorText())("noCategory") };
    }

    if (input.stopTimerId) {
      const running = await getActiveTimers(user.id);
      const target = running.find((t) => t.id === input.stopTimerId);
      if (!target) return { ok: false as const, error: (await errorText())("stopTargetGone") };
      // Stopped with no note and no task of its own: whatever that timer
      // was against, this call is not the place to guess it. The stop
      // keeps every field the entry already had.
      try {
        await stopTimer(user, target.id);
      } catch (err) {
        // The timer being stopped is the other one, so the domain's own
        // wording ("a report with no task needs a note") would read as if
        // this task were the problem. Nothing has started yet.
        if (err instanceof NoteRequiredError) {
          return {
            ok: false as const,
            error: (await errorText())("runningTimerNeedsNote"),
          };
        }
        throw err;
      }
    }

    const entry = await startTimer(user, {
      clientId: task.clientId,
      categoryId: task.categoryId,
      taskId: task.id,
      // Pre-filled, and editable on the timer screen like any other note.
      // The client's monthly report reads these lines, and a note that
      // names the task is one nobody has to write twice.
      note: task.title,
      confirmParallel: !!input.confirmParallel,
    });

    revalidatePath(`/app/tasks/${task.id}`);
    revalidatePath("/app/timer");
    revalidatePath("/app/timer");
    revalidatePath("/app");
    return { ok: true as const, timeEntryId: entry.id, startAt: entry.startAt.toISOString() };
  } catch (err) {
    return { ok: false as const, error: await friendlyError(err) };
  }
}

/// The category the timer button proposes for a task that has none
/// (15.11.2026). The button no longer stops at "choose a category and try
/// again": it opens a picker with this one already chosen, saves the
/// person's choice on the task and starts. Same pick as create_task
/// (lib/app-domain/auto-category.ts), from the task's own words. Null when
/// nothing could be picked; the picker then starts empty.
export async function suggestTaskCategoryAction(input: { taskId: string }): Promise<{ id: string; name: string } | null> {
  const user = await requireUser();
  const task = await prisma.task.findFirst({
    where: { id: input.taskId, deletedAt: null },
    select: { clientId: true, title: true, description: true, categoryId: true },
  });
  if (!task || task.categoryId) return null;
  const accessible = await listAccessibleClients(user);
  if (!accessible.some((c) => c.id === task.clientId)) return null;
  // A task opened from messages keeps them in its first comment, not in
  // the description, and they are most of what it is about.
  const lead = await prisma.taskComment.findFirst({
    where: { taskId: input.taskId, deletedAt: null },
    orderBy: { createdAt: "asc" },
    select: { body: true },
  });
  const pick = await pickCategoryForTask(user, task.clientId, [task.title, task.description ?? "", lead?.body ?? ""].join("\n"));
  return pick ? { id: pick.id, name: pick.name } : null;
}

/// "קדם עם קלוד והפעל טיימר" (3.11.2026): the timer half of the button.
///
/// Never asks and never runs anything in parallel: it starts a timer on
/// the task only when nothing else is running, and otherwise reports why
/// not, so Claude asks in the conversation as it always did. The rules
/// (one timer per client, a confirmed parallel) stay startTimer's: this
/// calls it without confirmParallel and reads its refusal, so a race with
/// another tab is settled under the same lock. See lib/advance-timer.ts.
export async function startTimerFromAdvanceAction(input: {
  taskId: string;
}): Promise<{ outcome: AdvanceTimerOutcome; error?: string }> {
  const user = await requireUser();
  try {
    const task = await prisma.task.findFirst({
      where: { id: input.taskId, deletedAt: null },
      select: { id: true, clientId: true, categoryId: true, title: true },
    });
    if (!task) return { outcome: "error", error: (await errorText())("taskNotFound") };
    if (!task.categoryId) return { outcome: "no_category" };

    await startTimer(user, {
      clientId: task.clientId,
      categoryId: task.categoryId,
      taskId: task.id,
      // As the task's own timer button: the title, which the client's
      // monthly report reads. Claude replaces it with a summary when it
      // stops the timer at the end of the conversation.
      note: task.title,
    });

    revalidatePath(`/app/tasks/${task.id}`);
    revalidatePath("/app/timer");
    revalidatePath("/app");
    return { outcome: "started" };
  } catch (err) {
    if (err instanceof SameClientTimerError) return { outcome: "running_on_client" };
    if (err instanceof ParallelTimerConfirmationRequiredError || err instanceof TimerLimitError) {
      return { outcome: "other_client" };
    }
    return { outcome: "error", error: await friendlyError(err) };
  }
}

/// A manual entry on this task (28.10.2026), for time the timer missed.
///
/// The "הזמן שלי" form with the client and the category taken from the
/// task, the way the timer button takes them: a task with no category
/// cannot be reported on here either. Every rule (overlap, backdating,
/// the future, access to the client) is createManualEntry's, unchanged.
/// The note defaults to the task's title on the screen, as the timer's
/// does, and the person may change it.
export async function createTaskManualEntryAction(
  _prev: ManualEntryFormState | undefined,
  formData: FormData
): Promise<ManualEntryFormState> {
  const user = await requireUser();
  const taskId = String(formData.get("taskId") || "");
  const date = String(formData.get("date") || "");
  const startTime = String(formData.get("startTime") || "");
  const endTime = String(formData.get("endTime") || "");
  if (!taskId || !date || !startTime || !endTime) {
    return { error: (await errorText())("dateAndTimesRequired") };
  }

  try {
    const task = await prisma.task.findFirst({
      where: { id: taskId, deletedAt: null },
      select: { id: true, clientId: true, categoryId: true },
    });
    if (!task) return { error: (await errorText())("taskNotFound") };
    if (!task.categoryId) {
      return { error: (await errorText())("noCategory") };
    }

    await createManualEntry(user, user.id, {
      clientId: task.clientId,
      categoryId: task.categoryId,
      taskId: task.id,
      startAt: combineWallClockTime(date, startTime),
      endAt: combineWallClockTime(date, endTime),
      note: String(formData.get("note") || ""),
      backdateReason: String(formData.get("backdateReason") || ""),
      allowOverlapOverride: formData.get("confirmOverlap") === "true",
      ...closedBankOptionsFrom(formData),
    });

    revalidatePath(`/app/tasks/${task.id}`);
    revalidatePath("/app/my-time");
    revalidatePath("/app/timer");
    return { ok: true };
  } catch (err) {
    if (err instanceof ClosedBankError) return { closedBank: await closedBankNoticeFrom(err) };
    if (err instanceof OverlapError && !err.sameClient) {
      return { overlapWarning: overlapWarningFrom(err) };
    }
    // entryError is my-time's (async, in the reader's language).
    return { error: (await domainErrorText(err)) ?? (await entryError(err)) };
  }
}

/// Stop the timer that is running on this task, from this task.
///
/// Only ever called when the running timer's own `taskId` is this task,
/// which the screen checks before it offers the button. Anything else is
/// the timer screen's job, where the stop can ask its own questions.
export async function stopTimerForTaskAction(input: { taskId: string; timeEntryId: string }) {
  const user = await requireUser();
  try {
    const entry = await stopTimer(user, input.timeEntryId);
    revalidatePath(`/app/tasks/${input.taskId}`);
    revalidatePath("/app/timer");
    revalidatePath("/app/timer");
    revalidatePath("/app");
    // 3.11.2026: see stopTimerAction.
    const crossed = await closedBankForStoppedEntry(entry);
    return { ok: true as const, closedBank: crossed ? { message: await stoppedAcrossClosureText(crossed) } : null };
  } catch (err) {
    return { ok: false as const, error: await friendlyError(err) };
  }
}

/// Tasks phase 3: say something on a task.
///
/// Revalidates this screen only. A comment changes nothing a list, the
/// portal or the home screen reads, and revalidating four paths for a
/// sentence is four re-renders nobody asked for.
export async function addTaskCommentAction(input: { taskId: string; body: string }) {
  const user = await requireUser();
  try {
    await addTaskComment(user, input.taskId, input.body);
    revalidatePath(`/app/tasks/${input.taskId}`);
    return { ok: true as const };
  } catch (err) {
    return { ok: false as const, error: await friendlyError(err) };
  }
}

/// "שיתוף" (29.11.2026): the task sent to a colleague from the sharer's own
/// WhatsApp number or mailbox. Every check is in shareTask, not here.
export async function shareTaskAction(input: { taskId: string; recipientId: string; channel: ShareChannel; note: string }) {
  const user = await requireUser();
  try {
    const sent = await shareTask(user, input);
    return { ok: true as const, ...sent };
  } catch (err) {
    return { ok: false as const, error: await friendlyError(err) };
  }
}

export async function deleteTaskCommentAction(input: { commentId: string }) {
  const user = await requireUser();
  try {
    const removed = await deleteTaskComment(user, input.commentId);
    revalidatePath(`/app/tasks/${removed.taskId}`);
    return { ok: true as const };
  } catch (err) {
    return { ok: false as const, error: await friendlyError(err) };
  }
}

/// Tasks phase 5: add a step to this task.
///
/// Through `createTask` like any other task, because that is what it is.
/// A step carries its own assignee, deadline and timer, and the only
/// thing it does not carry is a client of its own: that comes from the
/// parent, and `assertParentUsable` refuses anything else.
///
/// Deliberately thin. The drawer that creates a full task asks for
/// seven fields; this asks for one, because a step somebody stops to
/// fill in a form for is a step they do not write down. Everything else
/// is editable afterwards on the step's own screen.
export async function addTaskStepAction(input: { taskId: string; clientId: string; title: string }) {
  const user = await requireUser();
  try {
    await createTask(user, { clientId: input.clientId, title: input.title, parentId: input.taskId });
    revalidatePath(`/app/tasks/${input.taskId}`);
    revalidatePath("/app/tasks");
    return { ok: true as const };
  } catch (err) {
    return { ok: false as const, error: await friendlyError(err) };
  }
}

/// Tick a step, or untick it.
///
/// `updateTask` and not a direct write, so the close rule applies to a
/// step exactly as it applies to anything else: a step somebody made
/// client-visible still needs its outcome sentence before it closes.
export async function setTaskStepDoneAction(input: { stepId: string; parentId: string; done: boolean }) {
  const user = await requireUser();
  try {
    const outcome = await setStepDone(user, input.stepId, input.done);
    revalidatePath(`/app/tasks/${input.parentId}`);
    revalidatePath(`/app/tasks/${input.stepId}`);
    revalidatePath("/app/tasks");
    return { ok: true as const, outcome };
  } catch (err) {
    return { ok: false as const, error: await friendlyError(err) };
  }
}

/// 14.11.2026 (processes redesign, stage 3, "Run.dc.html"): when and how a
/// contact at the client approved a run's step; the step is then done.
export async function recordClientApprovalAction(input: { stepId: string; parentId: string; at: string; how: string; link?: string | null }) {
  const user = await requireUser();
  try {
    await recordClientApproval(user, input.stepId, { at: input.at, how: input.how, link: input.link ?? null });
    revalidatePath(`/app/tasks/${input.parentId}`);
    revalidatePath(`/app/tasks/${input.stepId}`);
    revalidatePath("/app/tasks");
    return { ok: true as const };
  } catch (err) {
    return { ok: false as const, error: await friendlyError(err) };
  }
}

/// Spec 4.5 (14.11.2026): a link to the evidence that a run's step was done.
export async function setStepEvidenceLinkAction(input: { stepId: string; parentId: string; link: string | null }) {
  const user = await requireUser();
  try {
    await setStepEvidenceLink(user, input.stepId, input.link);
    revalidatePath(`/app/tasks/${input.parentId}`);
    return { ok: true as const };
  } catch (err) {
    return { ok: false as const, error: await friendlyError(err) };
  }
}

/// "זו ריצה של..." (stage 3): mark this task as a run of a process, or not.
export async function setTaskProcessAction(input: { taskId: string; processId: string | null }) {
  const user = await requireUser();
  try {
    await setTaskProcess(user, input.taskId, input.processId);
    revalidatePath(`/app/tasks/${input.taskId}`);
    return { ok: true as const };
  } catch (err) {
    return { ok: false as const, error: await friendlyError(err) };
  }
}

/// Tasks phase 5: run one of the SOP book's procedures on this task.
export async function applyTaskTemplateAction(input: { taskId: string; templateId: string }) {
  const user = await requireUser();
  try {
    const { created } = await applyTaskTemplate(user, input.taskId, input.templateId);
    revalidatePath(`/app/tasks/${input.taskId}`);
    revalidatePath("/app/tasks");
    return { ok: true as const, created };
  } catch (err) {
    return { ok: false as const, error: await friendlyError(err) };
  }
}

/// "קדם עם קלוד" (10.10.2026): a person edits the plan on the screen.
///
/// Always a new, approved version: the person pressing save is the one
/// agreeing to it. `baseVersion` is the version the editor was opened on,
/// so an edit made while Claude saved a newer one is refused, not applied
/// over it (lib/app-domain/task-plans.ts).
export async function saveTaskPlanAction(input: {
  taskId: string;
  body: string;
  steps: string[];
  baseVersion: number;
}) {
  const user = await requireUser();
  try {
    const saved = await saveTaskPlan(user, input.taskId, {
      body: input.body,
      steps: input.steps,
      approved: true,
      baseVersion: input.baseVersion,
      origin: "APP",
    });
    revalidatePath(`/app/tasks/${input.taskId}`);
    // A task with no steps gets the plan's steps on save, and an open one
    // moves to in progress: both change what the task list shows.
    if (saved.stepsAppliedAt || saved.taskStarted) revalidatePath("/app/tasks");
    return { ok: true as const, version: saved.version, stepsAdded: saved.stepsAppliedAt !== null };
  } catch (err) {
    return { ok: false as const, error: await friendlyError(err) };
  }
}

/// A measurement: somebody copied the "קדם עם קלוד" prompt. Never fails
/// loudly; the copy already happened and that is what the person wanted.
export async function recordAdvancePromptCopiedAction(input: { taskId: string; mode: "plan" | "lessons" }) {
  try {
    const user = await requireUser();
    await recordAdvancePromptCopied(user, input.taskId, input.mode === "lessons" ? "lessons" : "plan");
  } catch (err) {
    console.error("[advance-with-claude] could not record the copy", err);
  }
  return { ok: true as const };
}

/// Agrees to a draft Claude saved without approval.
export async function approveTaskPlanAction(input: { taskId: string; version: number }) {
  const user = await requireUser();
  try {
    const approved = await approveTaskPlan(user, input.taskId, input.version);
    revalidatePath(`/app/tasks/${input.taskId}`);
    if (approved.stepsAppliedAt || approved.taskStarted) revalidatePath("/app/tasks");
    return { ok: true as const };
  } catch (err) {
    return { ok: false as const, error: await friendlyError(err) };
  }
}

/// Makes the plan's proposed steps the task's steps.
export async function applyPlanStepsAction(input: { taskId: string }) {
  const user = await requireUser();
  try {
    const result = await applyPlanSteps(user, input.taskId);
    revalidatePath(`/app/tasks/${input.taskId}`);
    revalidatePath("/app/tasks");
    return { ok: true as const, added: result.added.length, kept: result.kept.length, removed: result.removed.length };
  } catch (err) {
    return { ok: false as const, error: await friendlyError(err) };
  }
}

/// Attach a file to a task.
///
/// FormData rather than a JSON argument, because the bytes have to cross
/// as bytes: a base64 string in a Server Action argument is a third
/// larger and would push files under the 4.5MB request cap over it for
/// no reason.
///
/// The file is filed as a document of the task's CLIENT, through the
/// same path the client file screen uses, with `taskId` set. Not a new
/// table and not a new Drive folder: a file that came out of a task is a
/// document of that client's either way, and `ClientDocument.taskId` has
/// existed since the portal's own phase 3 waiting for this.
///
/// **Visibility is inherited from the task, not taken from the table's
/// default.** `ClientDocument.clientVisible` defaults to true, which is
/// right for a folder called "the client's documents" and wrong for a
/// screenshot somebody drops on an internal task. An internal task's
/// files stay internal; a promise's files are the client's, like the
/// promise.
export async function attachFileToTaskAction(form: FormData) {
  const user = await requireUser();
  try {
    const taskId = String(form.get("taskId") || "");
    const file = form.get("file");
    if (!taskId) return { ok: false as const, error: (await errorText())("missingTaskId") };
    if (!(file instanceof File) || file.size === 0) {
      return { ok: false as const, error: (await errorText())("noFile") };
    }
    if (file.size > MAX_DOCUMENT_BYTES) {
      return { ok: false as const, error: (await errorText())("fileTooLarge") };
    }

    const task = await prisma.task.findFirst({
      where: { id: taskId, deletedAt: null },
      select: { id: true, clientId: true, clientVisible: true },
    });
    if (!task) return { ok: false as const, error: (await errorText())("taskNotFound") };

    await addClientDocument(user, {
      clientId: task.clientId,
      // The file's own name is the title. Anything else would ask a
      // person to name a thing they have already named on their disk.
      title: file.name,
      kind: "OTHER",
      taskId: task.id,
      fileName: file.name,
      mimeType: file.type || "application/octet-stream",
      content: Buffer.from(await file.arrayBuffer()),
      clientVisible: task.clientVisible,
    });

    revalidatePath(`/app/tasks/${taskId}`);
    // The client's own file screen lists every document they have, and
    // this just added one to it.
    revalidatePath(`/app/clients/${task.clientId}`);
    if (task.clientVisible) revalidatePath("/app/portal");
    return { ok: true as const };
  } catch (err) {
    return { ok: false as const, error: await friendlyError(err) };
  }
}

/// Learning from runs (spec 5.4): the answer to "was anything in the
/// procedure wrong or missing?" on a closed run. `body` null: it held.
export async function recordRunLessonAction(input: { taskId: string; body: string | null }) {
  const user = await requireUser();
  try {
    await recordRunLesson(user, input.taskId, input.body);
    revalidatePath(`/app/tasks/${input.taskId}`);
    return { ok: true as const };
  } catch (err) {
    return { ok: false as const, error: await friendlyError(err) };
  }
}

/// P8 (3.11.2026): the answer to "is this a new vendor?" on the screen.
/// The domain checks access to the task's client and that it is still open.
export async function decideVendorCheckAction(input: { taskId: string; detectionId: string; decision: "OPEN_RUN" | "NOT_A_VENDOR"; vendor: string | null }) {
  const user = await requireUser();
  try {
    const out = await decideVendorCheck(user, input.detectionId, input.decision, input.vendor);
    revalidatePath(`/app/tasks/${input.taskId}`);
    if (out.runTaskId) revalidatePath(`/app/tasks/${out.runTaskId}`);
    return { ok: true as const, status: out.status };
  } catch (err) {
    return { ok: false as const, error: await friendlyError(err) };
  }
}

/// 4.11.2026: a line the client reads under this task on their portal
/// (TaskPortalNote). Written by hand; see lib/app-domain/task-portal-notes.ts.
export async function addTaskPortalNoteAction(input: { taskId: string; body: string }) {
  const user = await requireUser();
  try {
    await addTaskPortalNote(user, input.taskId, input.body);
    revalidatePath(`/app/tasks/${input.taskId}`);
    revalidatePath("/app/portal");
    return { ok: true as const };
  } catch (err) {
    return { ok: false as const, error: await friendlyError(err) };
  }
}

export async function removeTaskPortalNoteAction(input: { taskId: string; noteId: string }) {
  const user = await requireUser();
  try {
    await removeTaskPortalNote(user, input.noteId);
    revalidatePath(`/app/tasks/${input.taskId}`);
    revalidatePath("/app/portal");
    return { ok: true as const };
  } catch (err) {
    return { ok: false as const, error: await friendlyError(err) };
  }
}
