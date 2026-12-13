import { describe, expect, it } from "vitest";
import {
  actionGroup,
  ageBucket,
  approverStats,
  cellKey,
  cellStatus,
  cellTier,
  decidedIndividually,
  isGood,
  outcomeOf,
  overallQuality,
  qualityCells,
  queueStats,
  taskBlock,
  weeklyFlow,
  wilsonLower,
  type QualityRow,
} from "@/lib/proposal-quality";

// Extraction quality (12.12.2026): the cell, the bar and the task block,
// shared by the manager screen "איכות החילוץ" and get_proposal_stats.

const row = (over: Partial<QualityRow> = {}): QualityRow => ({
  id: Math.random().toString(36).slice(2),
  target: "FACT",
  kind: "FACT.NOTE",
  action: "CREATE",
  level: "MEDIUM",
  state: "APPROVED",
  edited: false,
  attached: false,
  autoApplied: false,
  bulk: false,
  ...over,
});

describe("Wilson lower bound", () => {
  it("is zero with nothing decided and grows with the count at the same share", () => {
    expect(wilsonLower(0, 0)).toBe(0);
    expect(wilsonLower(9, 10)).toBeCloseTo(0.596, 3);
    expect(wilsonLower(90, 100)).toBeCloseTo(0.826, 3);
    expect(wilsonLower(30, 30)).toBeCloseTo(0.886, 3);
    expect(wilsonLower(29, 30)).toBeLessThan(0.85);
  });
});

describe("cells", () => {
  it("keys a cell by kind, action group and level", () => {
    expect(actionGroup("CREATE")).toBe("CREATE");
    expect(actionGroup("SUPERSEDE")).toBe("CHANGE");
    expect(actionGroup("CONTRADICT")).toBe("CHANGE");
    expect(cellKey({ kind: "FACT.FINANCE", action: "CONTRADICT", level: "HIGH" })).toBe("FACT.FINANCE|CHANGE|HIGH");
  });

  it("counts as good only approved, unedited and not already in the file; the denominator is a person one at a time", () => {
    expect(isGood(row())).toBe(true);
    expect(isGood(row({ edited: true }))).toBe(false);
    expect(isGood(row({ attached: true }))).toBe(false);
    expect(isGood(row({ state: "REJECTED" }))).toBe(false);
    expect(isGood(row({ state: "TASK" }))).toBe(false);
    expect(decidedIndividually(row())).toBe(true);
    expect(decidedIndividually(row({ autoApplied: true }))).toBe(false);
    expect(decidedIndividually(row({ bulk: true }))).toBe(false);
    expect(decidedIndividually(row({ state: "PENDING" }))).toBe(false);
    // Expired (stage 2): nobody decided it, so it is in no measure.
    expect(decidedIndividually(row({ state: "EXPIRED" }))).toBe(false);
  });

  it("gives each status at the bar's edges, AUTO first", () => {
    expect(cellStatus({ decided: 100, good: 100, tier: "AUTO" })).toBe("auto");
    // 13.12.2026, stage 5: no minimum count. The lower bound is the bar,
    // and "not enough" only while the upper bound can still reach it.
    expect(cellStatus({ decided: 0, good: 0, tier: "QUICK" })).toBe("notEnough");
    expect(cellStatus({ decided: 5, good: 5, tier: "QUICK" })).toBe("notEnough");
    expect(cellStatus({ decided: 22, good: 22, tier: "QUICK" })).toBe("passes");
    expect(cellStatus({ decided: 1, good: 0, tier: "QUICK" })).toBe("below");
    // 0.80 <= LB < 0.85
    expect(wilsonLower(46, 50)).toBeGreaterThanOrEqual(0.8);
    expect(wilsonLower(46, 50)).toBeLessThan(0.85);
    expect(cellStatus({ decided: 50, good: 46, tier: "QUICK" })).toBe("near");
    expect(cellStatus({ decided: 50, good: 35, tier: "QUICK" })).toBe("below");
  });

  it("reads today's tier of a clean proposal of the cell", () => {
    expect(cellTier("FACT.NOTE", "CREATE", "HIGH")).toBe("AUTO");
    expect(cellTier("FACT.NOTE", "CREATE", "MEDIUM")).toBe("QUICK");
    expect(cellTier("FACT.NOTE", "CREATE", "LOW")).toBe("INDIVIDUAL");
    expect(cellTier("CONTACT", "CHANGE", "HIGH")).toBe("AUTO");
    expect(cellTier("PROCESS", "CHANGE", "HIGH")).toBe("INDIVIDUAL");
    expect(cellTier("FACT.QUESTION", "CREATE", "HIGH")).toBe("QUICK");
  });

  it("builds cells without tasks, with volume, bulk, auto-applied errors, and passing-not-AUTO first", () => {
    const rows: QualityRow[] = [
      ...Array.from({ length: 40 }, () => row({ kind: "FACT.NOTE", level: "MEDIUM" })),
      row({ kind: "FACT.NOTE", level: "MEDIUM", state: "PENDING" }),
      row({ kind: "FACT.NOTE", level: "MEDIUM", bulk: true }),
      ...Array.from({ length: 10 }, (_, i) => row({ kind: "FACT.NOTE", level: "HIGH", autoApplied: true, autoError: i === 0 })),
      row({ kind: "CONTACT", action: "SUPERSEDE", level: "LOW", state: "REJECTED", levelComputed: true }),
      row({ target: "TASK", kind: "TASK", level: "HIGH" }),
      row({ kind: "FACT.NOTE", level: "LOW", state: "EXPIRED" }),
    ];
    const cells = qualityCells(rows);
    expect(cells.map((c) => c.key)).toEqual(["FACT.NOTE|CREATE|MEDIUM", "CONTACT|CHANGE|LOW", "FACT.NOTE|CREATE|HIGH"]);
    expect(cells[0]).toMatchObject({ decided: 40, good: 40, volume: 42, pending: 1, inBulk: 1, status: "passes", tier: "QUICK" });
    expect(cells[1]).toMatchObject({ decided: 1, good: 0, share: 0, status: "below", tier: "INDIVIDUAL", levelComputed: 1 });
    expect(cells[2]).toMatchObject({ decided: 0, autoApplied: 10, autoErrors: 1, autoErrorRate: 0.1, status: "auto", lowerBound: null });
  });

  it("splits the overall share HIGH against the rest, tasks left out", () => {
    const q = overallQuality([
      row({ level: "HIGH" }),
      row({ level: "HIGH", edited: true }),
      row({ level: "LOW" }),
      row({ level: "MEDIUM", state: "REJECTED" }),
      row({ target: "TASK", kind: "TASK", level: "HIGH", state: "REJECTED" }),
      row({ level: "HIGH", autoApplied: true }),
    ]);
    expect(q.all).toMatchObject({ decided: 4, good: 2 });
    expect(q.high).toMatchObject({ decided: 2, good: 1, share: 0.5 });
    expect(q.rest).toMatchObject({ decided: 2, good: 1 });
  });
});

describe("outcomes and approvers", () => {
  it("tells already handled from already in the file", () => {
    expect(outcomeOf({ target: "TASK", state: "APPROVED", edited: false, attached: true, resultId: null })).toBe("alreadyDone");
    expect(outcomeOf({ target: "TASK", state: "APPROVED", edited: false, attached: true, resultId: "t1" })).toBe("alreadyInFile");
    expect(outcomeOf({ target: "FACT", state: "APPROVED", edited: false, attached: true, resultId: null })).toBe("alreadyInFile");
    expect(outcomeOf({ target: "FACT", state: "TASK", edited: false, attached: false })).toBe("toTask");
  });

  it("counts each person's decisions, leaves auto-applied out, and their checks apart", () => {
    const at = (h: number) => new Date(Date.UTC(2026, 11, 1, h));
    const base = { target: "FACT", edited: false, attached: false, autoApplied: false, bulk: false, createdAt: at(0) };
    const out = approverStats(
      [
        { ...base, state: "APPROVED", decidedById: "a", decidedAt: at(2) },
        { ...base, state: "REJECTED", decidedById: "a", decidedAt: at(4), bulk: true },
        { ...base, state: "APPROVED", decidedById: "a", decidedAt: at(10), edited: true },
        { ...base, state: "APPROVED", decidedById: "bot", decidedAt: at(0), autoApplied: true },
        { ...base, state: "PENDING", decidedById: null, decidedAt: null },
      ],
      { reviewedOkBy: ["b", "b"], revertedBy: ["a"] }
    );
    expect(out).toEqual([
      { person: "a", decisions: 3, outcomes: { asIs: 1, edited: 1, alreadyInFile: 0, alreadyDone: 0, rejected: 1, toTask: 0, expired: 0 }, individually: 2, inBulk: 1, medianHoursToDecision: 4, reviewedOk: 0, reverts: 1 },
      { person: "b", decisions: 0, outcomes: { asIs: 0, edited: 0, alreadyInFile: 0, alreadyDone: 0, rejected: 0, toTask: 0, expired: 0 }, individually: 0, inBulk: 0, medianHoursToDecision: null, reviewedOk: 2, reverts: 0 },
    ]);
  });
});

describe("queue", () => {
  const now = new Date("2026-12-12T12:00:00Z");
  const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000);

  it("buckets by age at the edges", () => {
    expect(ageBucket(daysAgo(7), now)).toBe("d0_7");
    expect(ageBucket(daysAgo(8), now)).toBe("d8_14");
    expect(ageBucket(daysAgo(21), now)).toBe("d15_21");
    expect(ageBucket(daysAgo(22), now)).toBe("over21");
  });

  it("counts pending by age, client and level, and the weekly flow", () => {
    const q = queueStats(
      [
        { clientId: "c1", createdAt: daysAgo(1), level: "HIGH" },
        { clientId: "c1", createdAt: daysAgo(30), level: "LOW" },
        { clientId: "c2", createdAt: daysAgo(10), level: "LOW" },
      ],
      [
        { createdAt: daysAgo(1), decidedAt: null, autoApplied: false, state: "PENDING" },
        { createdAt: daysAgo(2), decidedAt: daysAgo(1), autoApplied: false, state: "APPROVED" },
        { createdAt: daysAgo(2), decidedAt: daysAgo(2), autoApplied: true, state: "APPROVED" },
        { createdAt: daysAgo(80), decidedAt: daysAgo(9), autoApplied: false, state: "REJECTED" },
      ],
      now
    );
    expect(q.byAge).toEqual({ d0_7: 1, d8_14: 1, d15_21: 0, over21: 1 });
    expect(q.byLevel).toEqual({ HIGH: 1, MEDIUM: 0, LOW: 2 });
    expect(q.byClient).toEqual([
      { clientId: "c1", pending: 2, oldestDays: 30 },
      { clientId: "c2", pending: 1, oldestDays: 10 },
    ]);
    expect(q.weeks).toHaveLength(8);
    expect(q.weeks[7]).toMatchObject({ intake: 3, humanDecisions: 1, autoApplied: 1 });
    expect(q.weeks[6]).toMatchObject({ intake: 0, humanDecisions: 1 });
    expect(weeklyFlow([], now)[0].weekStart).toEqual(daysAgo(56));
  });
});

describe("task block", () => {
  const now = new Date("2026-12-12T12:00:00Z");
  const t = (over: Record<string, unknown>) => ({ target: "TASK", state: "PENDING", edited: false, attached: false, resultId: null, createdAt: now, ...over });

  it("counts only tasks, with the reject rate and how long the pending wait", () => {
    const b = taskBlock(
      [
        t({ createdAt: new Date(now.getTime() - 3 * 86_400_000) }),
        t({ createdAt: new Date(now.getTime() - 25 * 86_400_000) }),
        t({ state: "APPROVED", resultId: "task1" }),
        t({ state: "APPROVED", attached: true }),
        t({ state: "REJECTED" }),
        t({ state: "REJECTED" }),
        t({ state: "EXPIRED" }),
        { ...t({ state: "APPROVED" }), target: "FACT" },
      ],
      now
    );
    expect(b).toMatchObject({ total: 7, pending: 2, decided: 4, rejectRate: 0.5, oldestPendingDays: 25, medianPendingDays: 14 });
    expect(b.outcomes).toMatchObject({ asIs: 1, alreadyDone: 1, rejected: 2, expired: 1 });
    expect(b.pendingByAge).toEqual({ d0_7: 1, d8_14: 0, d15_21: 0, over21: 1 });
  });

  it("takes extra fields without changing its own (stage 2: expiry, follow-through)", () => {
    const b = taskBlock([t({})], now, { expired: 3, followThrough: { done: 1 } });
    expect(b).toMatchObject({ total: 1, pending: 1, expired: 3, followThrough: { done: 1 } });
    expect(taskBlock([], now)).toMatchObject({ total: 0, rejectRate: null, oldestPendingDays: null, medianPendingDays: null });
  });
});
