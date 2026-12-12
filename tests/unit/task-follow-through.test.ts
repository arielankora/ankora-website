import { describe, expect, it } from "vitest";
import { daysToDone, openedTaskId, summarizeFollowThrough, taskOutcomeOf, type TaskOutcomeInput } from "@/lib/task-follow-through";

// 12.12.2026: what became of the task a task proposal opened
// (lib/task-follow-through.ts).

const NOW = new Date("2026-12-12T12:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const ago = (days: number) => new Date(NOW.getTime() - days * DAY);
const task = (t: Partial<TaskOutcomeInput>): TaskOutcomeInput => ({ status: "OPEN", completedAt: null, deletedAt: null, createdAt: ago(10), ...t });

describe("task outcome", () => {
  it("maps the task's status", () => {
    expect(taskOutcomeOf(task({ status: "DONE", completedAt: ago(1) }))).toBe("DONE");
    expect(taskOutcomeOf(task({ status: "ARCHIVED", completedAt: ago(1) }))).toBe("DONE");
    expect(taskOutcomeOf(task({ status: "ARCHIVED" }))).toBe("CANCELLED");
    expect(taskOutcomeOf(task({ status: "IN_PROGRESS" }))).toBe("OPEN");
    expect(taskOutcomeOf(task({ status: "PENDING_APPROVAL" }))).toBe("OPEN");
    expect(taskOutcomeOf(task({ status: "DONE", completedAt: ago(1), deletedAt: ago(0) }))).toBe("CANCELLED");
    expect(taskOutcomeOf(null)).toBe("CANCELLED");
  });

  it("counts days to completion for a finished task only", () => {
    expect(daysToDone(task({ status: "DONE", createdAt: ago(10), completedAt: ago(7.5) }))).toBe(2.5);
    expect(daysToDone(task({ status: "OPEN" }))).toBeNull();
  });

  it("knows which proposals opened a task", () => {
    expect(openedTaskId({ target: "TASK", state: "APPROVED", attached: false, resultId: "t1" })).toBe("t1");
    expect(openedTaskId({ target: "TASK", state: "APPROVED", attached: true, resultId: null })).toBeNull();
    expect(openedTaskId({ target: "FACT", state: "TASK", attached: false, resultId: "t2" })).toBe("t2");
    expect(openedTaskId({ target: "FACT", state: "APPROVED", attached: false, resultId: "f1" })).toBeNull();
  });

  it("summarises task proposals, expired apart from rejected", () => {
    const tasks = new Map<string, TaskOutcomeInput>([
      ["t1", task({ status: "DONE", createdAt: ago(10), completedAt: ago(8) })],
      ["t2", task({ status: "DONE", createdAt: ago(10), completedAt: ago(6) })],
      ["t3", task({ status: "OPEN" })],
    ]);
    const row = (state: string, extra: Partial<{ attached: boolean; resultId: string | null; createdAt: Date; target: string }> = {}) => ({
      target: "TASK",
      state,
      attached: false,
      resultId: null,
      createdAt: ago(20),
      ...extra,
    });
    const s = summarizeFollowThrough(
      [
        row("APPROVED", { resultId: "t1" }),
        row("APPROVED", { resultId: "t2" }),
        row("APPROVED", { resultId: "t3" }),
        row("APPROVED", { resultId: "gone" }),
        row("APPROVED", { attached: true }),
        row("REJECTED"),
        row("EXPIRED"),
        row("EXPIRED"),
        row("PENDING", { createdAt: ago(0.5) }),
        row("PENDING", { createdAt: ago(2) }),
        row("PENDING", { createdAt: ago(10) }),
        row("PENDING", { createdAt: ago(20) }),
        row("PENDING", { target: "FACT" }),
      ],
      tasks,
      NOW
    );
    expect(s).toEqual({
      total: 12,
      opened: 4,
      outcomes: { DONE: 2, OPEN: 1, CANCELLED: 1 },
      medianDaysToDone: 3,
      alreadyDone: 1,
      rejected: 1,
      expired: 2,
      pending: { total: 4, under1Day: 1, days1to7: 1, days7to14: 1, over14Days: 1 },
    });
  });
});
