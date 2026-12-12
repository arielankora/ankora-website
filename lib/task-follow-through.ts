// 12.12.2026, stage 2 of the extraction quality plan: what became of the
// task a task proposal opened. Approving a task proposal says the
// extraction found work; whether the task was then done says the work was
// real. Pure: lib/app-domain/task-follow-through.ts reads the rows, and
// get_proposal_stats and the extraction quality screen read this.

export type TaskOutcome = "DONE" | "OPEN" | "CANCELLED";

export type TaskOutcomeInput = {
  status: string;
  completedAt: Date | null;
  deletedAt: Date | null;
  createdAt: Date;
};

const DAY_MS = 24 * 60 * 60 * 1000;

/// DONE: the task was finished (DONE, or archived after it was finished).
/// OPEN: still open, waiting for approval included. CANCELLED: deleted,
/// archived without being finished, or no longer there at all (null).
export function taskOutcomeOf(task: TaskOutcomeInput | null): TaskOutcome {
  if (!task || task.deletedAt) return "CANCELLED";
  if (task.status === "DONE") return "DONE";
  if (task.status === "ARCHIVED") return task.completedAt ? "DONE" : "CANCELLED";
  return "OPEN";
}

/// Days from the task opening to its completion, to one decimal; null
/// unless it is DONE with a completion date.
export function daysToDone(task: TaskOutcomeInput | null): number | null {
  if (!task || taskOutcomeOf(task) !== "DONE" || !task.completedAt) return null;
  return Math.max(0, Math.round(((task.completedAt.getTime() - task.createdAt.getTime()) / DAY_MS) * 10) / 10);
}

/// The task a proposal opened, or null: an approved task proposal that
/// was not closed as "כבר טופלה", or any proposal turned into a task
/// (state TASK).
export function openedTaskId(p: { target: string; state: string; attached: boolean; resultId: string | null }): string | null {
  if (!p.resultId) return null;
  if (p.state === "TASK") return p.resultId;
  if (p.target === "TASK" && p.state === "APPROVED" && !p.attached) return p.resultId;
  return null;
}

export type FollowThroughRow = {
  target: string;
  state: string;
  attached: boolean;
  resultId: string | null;
  createdAt: Date;
};

export type FollowThroughSummary = {
  /// Task proposals counted.
  total: number;
  /// Approved and opened a task, by what became of it.
  opened: number;
  outcomes: Record<TaskOutcome, number>;
  /// Median days from opening to completion, over the DONE ones.
  medianDaysToDone: number | null;
  /// Closed as "כבר טופלה": done already or part of another task.
  alreadyDone: number;
  rejected: number;
  /// Closed with no decision after TASK_PROPOSAL_TTL_DAYS. Not rejected.
  expired: number;
  /// Still waiting, by age in days.
  pending: { total: number; under1Day: number; days1to7: number; days7to14: number; over14Days: number };
};

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : Math.round(((s[mid - 1] + s[mid]) / 2) * 10) / 10;
}

/// Counts over task proposals: `tasks` holds the tasks they opened, by id.
export function summarizeFollowThrough(rows: FollowThroughRow[], tasks: Map<string, TaskOutcomeInput>, now: Date = new Date()): FollowThroughSummary {
  const out: FollowThroughSummary = {
    total: 0,
    opened: 0,
    outcomes: { DONE: 0, OPEN: 0, CANCELLED: 0 },
    medianDaysToDone: null,
    alreadyDone: 0,
    rejected: 0,
    expired: 0,
    pending: { total: 0, under1Day: 0, days1to7: 0, days7to14: 0, over14Days: 0 },
  };
  const days: number[] = [];
  for (const r of rows) {
    if (r.target !== "TASK") continue;
    out.total++;
    if (r.state === "PENDING") {
      out.pending.total++;
      const age = (now.getTime() - r.createdAt.getTime()) / DAY_MS;
      if (age < 1) out.pending.under1Day++;
      else if (age < 7) out.pending.days1to7++;
      else if (age <= 14) out.pending.days7to14++;
      else out.pending.over14Days++;
      continue;
    }
    if (r.state === "REJECTED") {
      out.rejected++;
      continue;
    }
    if (r.state === "EXPIRED") {
      out.expired++;
      continue;
    }
    if (r.state === "APPROVED" && r.attached) {
      out.alreadyDone++;
      continue;
    }
    const taskId = openedTaskId(r);
    if (!taskId) continue;
    out.opened++;
    const task = tasks.get(taskId) ?? null;
    out.outcomes[taskOutcomeOf(task)]++;
    const d = daysToDone(task);
    if (d !== null) days.push(d);
  }
  out.medianDaysToDone = median(days);
  return out;
}
