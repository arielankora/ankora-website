import { describe, expect, it } from "vitest";
import { approvalTier, approvalTierCode, bulkApproveBlocker, revertBlocker, tierCellKey, type TierInput } from "@/lib/knowledge-proposals";
import { activeCellKeys, cellRevertible, promotionAt, promotionBlocker, readAutoCells, reviewWindowEnd, splitCellKey, writeAutoCells } from "@/lib/auto-cells";
import { autoReviewReason, autoReviewReasonCode, needsAutoReview } from "@/lib/auto-apply";
import { cellKey, cellTier } from "@/lib/proposal-quality";

// Stage 3 of extraction quality (12.12.2026): cells moved to automatic from
// the data. The rule (tierOf) stays pure: the promoted cells are passed in.

const SYSTEM = "SYSTEM|CREATE|HIGH";
const TEMP_NEW = "FACT.TEMPORARY|CREATE|HIGH";
const TEMP_CHANGE = "FACT.TEMPORARY|CHANGE|HIGH";
const PROMOTED = new Set([SYSTEM, TEMP_NEW, TEMP_CHANGE]);

const system = (over: Partial<TierInput> = {}): TierInput => ({ target: "SYSTEM", action: "CREATE", flags: [], payload: { systemName: "Mercury" }, level: "HIGH", ...over });
const temporary = (over: Partial<TierInput> = {}): TierInput => ({ target: "FACT", action: "CREATE", flags: [], payload: { kind: "TEMPORARY", body: "x", validUntil: "2027-01-01" }, level: "HIGH", ...over });

describe("tierOf with promoted cells", () => {
  it("a new system and temporary information of a promoted cell enter on their own, with the reason code", () => {
    expect(approvalTierCode({ ...system(), promoted: PROMOTED })).toEqual({ tier: "AUTO", code: "promotedCell" });
    expect(approvalTier({ ...system(), promoted: PROMOTED }).reason).toBe("משבצת שהועברה לאוטומטי");
    expect(approvalTierCode({ ...temporary(), promoted: PROMOTED })).toEqual({ tier: "AUTO", code: "promotedCell" });
    expect(approvalTierCode({ ...temporary({ action: "SUPERSEDE" }), promoted: PROMOTED })).toEqual({ tier: "AUTO", code: "promotedCell" });
  });

  it("without the set, or with another cell, the static rule holds", () => {
    expect(approvalTierCode(system())).toEqual({ tier: "QUICK", code: "needsPerson" });
    expect(approvalTierCode(temporary())).toEqual({ tier: "QUICK", code: "temporary" });
    expect(approvalTierCode(temporary({ action: "SUPERSEDE" }))).toEqual({ tier: "INDIVIDUAL", code: "changesExisting" });
    expect(approvalTierCode({ ...system(), promoted: new Set([TEMP_NEW]) }).tier).toBe("QUICK");
    // A promoted CREATE says nothing of updates of the same kind.
    expect(approvalTierCode({ ...temporary({ action: "SUPERSEDE" }), promoted: new Set([TEMP_NEW]) }).tier).toBe("INDIVIDUAL");
  });

  it("every check on the item itself still sends it to a person", () => {
    const p = { promoted: PROMOTED };
    expect(approvalTierCode({ ...system({ flags: [{ code: "R1", message: "x", block: true }] }), ...p }).code).toBe("blocked");
    expect(approvalTierCode({ ...system({ flags: [{ code: "DUPLICATE", message: "x" }] }), ...p }).code).toBe("maybeInFile");
    expect(approvalTierCode({ ...system({ flags: [{ code: "SIMILAR", message: "x" }] }), ...p }).code).toBe("maybeInFile");
    expect(approvalTierCode({ ...system({ payload: { systemName: "x", doNotDisclose: "the CFO" } }), ...p }).code).toBe("doNotDisclose");
    expect(approvalTierCode({ ...system({ payload: { systemName: "x", clientVisible: true } }), ...p }).code).toBe("clientVisible");
    expect(approvalTierCode({ ...system({ payload: { systemName: "x", sensitivity: "SENSITIVE" } }), ...p })).toEqual({ tier: "QUICK", code: "sensitive" });
    expect(approvalTierCode({ ...system({ flags: [{ code: "R6", message: "x" }] }), ...p }).code).toBe("sensitive");
    expect(approvalTierCode({ ...temporary({ level: "LOW" }), promoted: new Set(["FACT.TEMPORARY|CREATE|LOW"]) }).code).toBe("lowLevel");
    // An update: the same checks as a simple update.
    const update = (over: Partial<TierInput>) => approvalTierCode({ ...temporary({ action: "SUPERSEDE", ...over }), ...p });
    expect(update({ flags: [{ code: "SIMILAR", message: "x" }] }).code).toBe("changesExisting");
    expect(update({ payload: { kind: "TEMPORARY", sensitivity: "SENSITIVE" } }).code).toBe("changesExisting");
    expect(update({ payload: { kind: "TEMPORARY", clientVisible: true } }).code).toBe("changesExisting");
    expect(update({ payload: { kind: "TEMPORARY", doNotDisclose: "x" } }).code).toBe("changesExisting");
    // A contradiction is always a person's call.
    expect(approvalTierCode({ ...temporary({ action: "CONTRADICT" }), ...p }).code).toBe("changesExisting");
  });

  it("only a high level, and only what 'ביטול' can take back, even when a cell says otherwise", () => {
    expect(approvalTierCode({ ...system({ level: "MEDIUM" }), promoted: new Set(["SYSTEM|CREATE|MEDIUM"]) }).tier).toBe("QUICK");
    // No undo for a new request type, a task, a domain, a date or a process.
    for (const target of ["REQUEST_TYPE", "TASK", "DOMAIN", "DATE", "PROCESS", "POLICY"] as const) {
      const key = `${target}|CREATE|HIGH`;
      expect(approvalTierCode({ target, action: "CREATE", flags: [], payload: {}, level: "HIGH", promoted: new Set([key]) }).tier).not.toBe("AUTO");
    }
    // A change of a process or a rule is undone by hand.
    expect(approvalTierCode({ target: "PROCESS", action: "SUPERSEDE", flags: [], payload: {}, level: "HIGH", promoted: new Set(["PROCESS|CHANGE|HIGH"]) }).tier).toBe("INDIVIDUAL");
  });

  it("a promoted update may be approved with others, as AUTO is", () => {
    expect(bulkApproveBlocker(temporary({ action: "SUPERSEDE" }))).toBe("משנה פריט שכבר בתיק");
    expect(bulkApproveBlocker({ ...temporary({ action: "SUPERSEDE" }), promoted: PROMOTED })).toBeNull();
  });

  it("tierCellKey is the measure's cellKey", () => {
    expect(tierCellKey(system())).toBe(SYSTEM);
    expect(tierCellKey(temporary({ action: "SUPERSEDE" }))).toBe(TEMP_CHANGE);
    expect(cellKey({ kind: "FACT.TEMPORARY", action: "CONTRADICT", level: "HIGH" })).toBe(TEMP_CHANGE);
    expect(cellTier("SYSTEM", "CREATE", "HIGH")).toBe("QUICK");
    expect(cellTier("SYSTEM", "CREATE", "HIGH", PROMOTED)).toBe("AUTO");
  });
});

describe("revertBlocker for a new system and temporary information", () => {
  const ok = { state: "APPROVED", action: "CREATE", target: "SYSTEM", attached: false, resultId: "r1", revertedAt: null };
  it("a new system is taken out (what points at it is checked when it is, planCreateUndo)", () => {
    expect(revertBlocker(ok)).toBeNull();
    expect(revertBlocker({ ...ok, attached: true })).toContain("כבר היה בתיק");
    expect(revertBlocker({ ...ok, revertedAt: new Date() })).toBe("ההצעה כבר בוטלה.");
  });
  it("a new temporary fact and its update are taken back like any fact", () => {
    expect(revertBlocker({ ...ok, target: "FACT" })).toBeNull();
    expect(revertBlocker({ ...ok, target: "FACT", action: "SUPERSEDE" })).toBeNull();
  });
  it("a new request type still is not", () => {
    expect(revertBlocker({ ...ok, target: "REQUEST_TYPE" })).toContain("ישות משפטית או מערכת");
  });
});

describe("the setting and the promotion rule", () => {
  const at = new Date("2026-12-12T10:00:00Z");
  it("reads back what it writes, and leaves out what is malformed", () => {
    const cells = [{ key: SYSTEM, promotedAt: at, promotedById: null, note: "אושר", demotedAt: null, demotedById: null }];
    expect(readAutoCells(writeAutoCells(cells))).toEqual(cells);
    expect(readAutoCells({ cells: [{ key: "nonsense", promotedAt: at.toISOString() }, { key: SYSTEM }, null] })).toEqual([]);
    expect(readAutoCells(null)).toEqual([]);
    expect(splitCellKey(TEMP_CHANGE)).toEqual({ kind: "FACT.TEMPORARY", action: "CHANGE", level: "HIGH" });
  });

  it("a cell sent back is not in force, and moving it again counts from the new move", () => {
    const later = new Date("2026-12-20T00:00:00Z");
    const cells = [
      { key: SYSTEM, promotedAt: at, promotedById: null, note: null, demotedAt: new Date("2026-12-15T00:00:00Z"), demotedById: "u1" },
      { key: SYSTEM, promotedAt: later, promotedById: "u1", note: null, demotedAt: null, demotedById: null },
    ];
    expect([...activeCellKeys(cells)]).toEqual([SYSTEM]);
    expect(activeCellKeys(cells.slice(0, 1)).size).toBe(0);
    expect(promotionAt(cells, SYSTEM, new Date("2026-12-13T00:00:00Z"))?.promotedAt).toEqual(at);
    expect(promotionAt(cells, SYSTEM, new Date("2026-12-16T00:00:00Z"))).toBeNull();
    expect(promotionAt(cells, SYSTEM, new Date("2026-12-21T00:00:00Z"))?.promotedAt).toEqual(later);
    expect(reviewWindowEnd(at).toISOString()).toBe("2026-12-26T10:00:00.000Z");
  });

  it("only a passing cell at a high level, of a kind 'ביטול' takes back, may be moved", () => {
    const cell = { key: SYSTEM, kind: "SYSTEM", action: "CREATE" as const, level: "HIGH" as const, status: "passes", tier: "QUICK" };
    expect(promotionBlocker(cell, new Set())).toBeNull();
    expect(promotionBlocker(cell, new Set([SYSTEM]))).toBe("promoted");
    expect(promotionBlocker({ ...cell, tier: "AUTO", status: "auto" }, new Set())).toBe("auto");
    expect(promotionBlocker({ ...cell, key: "SYSTEM|CREATE|MEDIUM", level: "MEDIUM" }, new Set())).toBe("notHigh");
    expect(promotionBlocker({ ...cell, key: "REQUEST_TYPE|CREATE|HIGH", kind: "REQUEST_TYPE" }, new Set())).toBe("noRevert");
    expect(promotionBlocker({ ...cell, key: "PROCESS|CHANGE|HIGH", kind: "PROCESS", action: "CHANGE", tier: "INDIVIDUAL" }, new Set())).toBe("noRevert");
    expect(promotionBlocker({ ...cell, status: "near" }, new Set())).toBe("belowBar");
    expect(promotionBlocker({ ...cell, status: "notEnough" }, new Set())).toBe("belowBar");
    expect(cellRevertible("FACT.TEMPORARY", "CHANGE")).toBe(true);
    expect(cellRevertible("TASK", "CREATE")).toBe(false);
    expect(cellRevertible("DATE", "CREATE")).toBe(false);
  });
});

describe("each promoted cell has its own first days", () => {
  const promotedAt = new Date("2026-12-12T10:00:00Z");
  // Auto-apply's own first days long over, the item not in the sample.
  const ctx = { firstEnabledAt: new Date("2026-11-03T00:00:00Z"), guideApprovals: [], supersedeEnabledAt: new Date("2026-11-28T00:00:00Z"), promotedCells: [{ key: SYSTEM, promotedAt }] };
  const outOfSample = (() => {
    for (let i = 0; ; i++) if (!needsAutoReview({ id: `p${i}`, decidedAt: new Date("2026-12-30T00:00:00Z") }, ctx)) return `p${i}`;
  })();
  it("every item of it is looked at for 14 days from its move, then the sample", () => {
    const inside = { id: outOfSample, decidedAt: new Date("2026-12-20T00:00:00Z"), cell: SYSTEM };
    expect(needsAutoReview(inside, ctx)).toBe(true);
    expect(autoReviewReason(inside, ctx)).toContain("משבצת שהועברה לאוטומטי");
    expect(autoReviewReasonCode(inside, ctx)).toEqual({ code: "firstDays", days: 14 });
    expect(needsAutoReview({ ...inside, decidedAt: new Date("2026-12-27T00:00:00Z") }, ctx)).toBe(false);
    // Another cell, or no cell: the usual rules.
    expect(needsAutoReview({ ...inside, cell: TEMP_NEW }, ctx)).toBe(false);
    expect(needsAutoReview({ ...inside, cell: null }, ctx)).toBe(false);
  });
});
