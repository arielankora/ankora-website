import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { daysToDone, openedTaskId, summarizeFollowThrough, taskOutcomeOf, type FollowThroughSummary, type TaskOutcome, type TaskOutcomeInput } from "@/lib/task-follow-through";

// 12.12.2026: the reads behind lib/task-follow-through.ts. No permission
// check here: the callers (get_proposal_stats, the extraction quality
// screen) are managers only and check it themselves. Counts and states
// only, never a title.

/// The tasks these ids name, as the outcome reads them. A task that is
/// gone is missing from the map (CANCELLED).
export async function tasksForOutcome(ids: string[]): Promise<Map<string, TaskOutcomeInput>> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return new Map();
  const rows = await prisma.task.findMany({
    where: { id: { in: unique } },
    select: { id: true, status: true, completedAt: true, deletedAt: true, createdAt: true },
  });
  return new Map(rows.map((t) => [t.id, t]));
}

/// Per proposal that opened a task: what became of the task.
export async function taskOutcomesFor(
  proposals: { id: string; target: string; state: string; attached: boolean; resultId: string | null }[]
): Promise<Map<string, { outcome: TaskOutcome; daysToDone: number | null }>> {
  const opened = proposals.flatMap((p) => {
    const taskId = openedTaskId(p);
    return taskId ? [[p.id, taskId] as const] : [];
  });
  const tasks = await tasksForOutcome(opened.map(([, t]) => t));
  return new Map(
    opened.map(([proposalId, taskId]) => {
      const task = tasks.get(taskId) ?? null;
      return [proposalId, { outcome: taskOutcomeOf(task), daysToDone: daysToDone(task) }];
    })
  );
}

/// Task proposals matching `where` (target TASK is added), counted by how
/// they ended and what became of the tasks they opened: for the stage 1
/// extraction quality screen.
export async function taskProposalFollowThrough(where: Prisma.KnowledgeProposalWhereInput = {}, now: Date = new Date()): Promise<FollowThroughSummary> {
  const rows = await prisma.knowledgeProposal.findMany({
    where: { AND: [where, { target: "TASK" }] },
    select: { target: true, state: true, attached: true, resultId: true, createdAt: true },
  });
  const tasks = await tasksForOutcome(rows.flatMap((r) => (openedTaskId(r) ? [openedTaskId(r)!] : [])));
  return summarizeFollowThrough(rows, tasks, now);
}
