import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  approvalTier,
  approvalTierCode,
  AUTO_FACT_KINDS,
  AUTO_SUPERSEDE_TARGETS,
  bulkApproveBlocker,
  isSimpleTarget,
  PAYLOADS,
  PROMOTED_CELL_REASON,
  revertBlocker,
  revertibleKind,
  STATIC_AUTO_CELLS,
  TARGET_LABELS,
  tierCellKey,
  type ApprovalTier,
  type ProposalTargetLike,
  type TierInput,
  type TierReasonCode,
} from "@/lib/knowledge-proposals";
import {
  AUTO_BAR,
  automaticKeys,
  cellEligible,
  cellEvidence,
  cellGroup,
  cellRevertible,
  cleanNeeded,
  decideCell,
  defaultCells,
  effectiveAuto,
  evidenceEvents,
  evidenceOf,
  legacyMovedCells,
  manualCell,
  manualReasonText,
  readManualReason,
  reviewWindowEnd,
  splitCellKey,
  trialStretches,
  trialUntil,
  wilsonUpper,
  type EvidenceRow,
} from "@/lib/auto-cells";
import { autoReviewReason, autoReviewReasonCode, needsAutoReview, wilsonLower } from "@/lib/auto-apply";
import { cellKey, cellTier } from "@/lib/proposal-quality";

// Stage 5 of extraction quality (13.12.2026): one rule, from the data, for
// every cell. The tier (tierOf) stays pure: the automatic cells are passed in.

const SYSTEM = "SYSTEM|CREATE|HIGH";
const TEMP_NEW = "FACT.TEMPORARY|CREATE|HIGH";
const TEMP_CHANGE = "FACT.TEMPORARY|CHANGE|HIGH";
const MOVED = [SYSTEM, TEMP_NEW, TEMP_CHANGE];
const DAY_ONE = new Set([...STATIC_AUTO_CELLS, ...MOVED]);
const PROMOTED = DAY_ONE;

const system = (over: Partial<TierInput> = {}): TierInput => ({ target: "SYSTEM", action: "CREATE", flags: [], payload: { systemName: "Mercury" }, level: "HIGH", ...over });
const temporary = (over: Partial<TierInput> = {}): TierInput => ({ target: "FACT", action: "CREATE", flags: [], payload: { kind: "TEMPORARY", body: "x", validUntil: "2027-01-01" }, level: "HIGH", ...over });
const note = (over: Partial<TierInput> = {}): TierInput => ({ target: "FACT", action: "CREATE", flags: [], payload: { kind: "NOTE", body: "x" }, level: "HIGH", ...over });

describe("tierOf with the automatic cells", () => {
  it("a new system and temporary information of an automatic cell enter on their own, with the reason code", () => {
    expect(approvalTierCode({ ...system(), autoCells: PROMOTED })).toEqual({ tier: "AUTO", code: "promotedCell" });
    expect(approvalTier({ ...system(), autoCells: PROMOTED }).reason).toBe(PROMOTED_CELL_REASON);
    expect(approvalTierCode({ ...temporary(), autoCells: PROMOTED })).toEqual({ tier: "AUTO", code: "promotedCell" });
    expect(approvalTierCode({ ...temporary({ action: "SUPERSEDE" }), autoCells: PROMOTED })).toEqual({ tier: "AUTO", code: "promotedCell" });
  });

  it("without the set, the static cells; with another set, only its cells", () => {
    expect(approvalTierCode(system())).toEqual({ tier: "QUICK", code: "needsPerson" });
    expect(approvalTierCode(temporary())).toEqual({ tier: "QUICK", code: "temporary" });
    expect(approvalTierCode(temporary({ action: "SUPERSEDE" }))).toEqual({ tier: "INDIVIDUAL", code: "changesExisting" });
    expect(approvalTierCode(note())).toEqual({ tier: "AUTO", code: "simpleHigh" });
    expect(approvalTierCode(note({ action: "SUPERSEDE" }))).toEqual({ tier: "AUTO", code: "simpleUpdateHigh" });
    expect(approvalTierCode({ ...system(), autoCells: new Set([TEMP_NEW]) }).tier).toBe("QUICK");
    // An automatic CREATE says nothing of updates of the same kind.
    expect(approvalTierCode({ ...temporary({ action: "SUPERSEDE" }), autoCells: new Set([TEMP_NEW]) }).tier).toBe("INDIVIDUAL");
    // A static cell that went back to a person.
    expect(approvalTierCode({ ...note(), autoCells: new Set() })).toEqual({ tier: "QUICK", code: "manualCell" });
    expect(approvalTierCode({ ...note({ action: "SUPERSEDE" }), autoCells: new Set() })).toEqual({ tier: "INDIVIDUAL", code: "changesExisting" });
  });

  it("every check on the item itself still sends it to a person", () => {
    const p = { autoCells: PROMOTED };
    expect(approvalTierCode({ ...system({ flags: [{ code: "R1", message: "x", block: true }] }), ...p }).code).toBe("blocked");
    expect(approvalTierCode({ ...system({ flags: [{ code: "DUPLICATE", message: "x" }] }), ...p }).code).toBe("maybeInFile");
    expect(approvalTierCode({ ...system({ flags: [{ code: "SIMILAR", message: "x" }] }), ...p }).code).toBe("maybeInFile");
    expect(approvalTierCode({ ...system({ payload: { systemName: "x", doNotDisclose: "the CFO" } }), ...p }).code).toBe("doNotDisclose");
    expect(approvalTierCode({ ...system({ payload: { systemName: "x", clientVisible: true } }), ...p }).code).toBe("clientVisible");
    expect(approvalTierCode({ ...system({ payload: { systemName: "x", sensitivity: "SENSITIVE" } }), ...p })).toEqual({ tier: "QUICK", code: "sensitive" });
    expect(approvalTierCode({ ...system({ flags: [{ code: "R6", message: "x" }] }), ...p }).code).toBe("sensitive");
    // An update: the same checks as a simple update.
    const update = (over: Partial<TierInput>) => approvalTierCode({ ...temporary({ action: "SUPERSEDE", ...over }), ...p });
    expect(update({ flags: [{ code: "SIMILAR", message: "x" }] }).code).toBe("changesExisting");
    expect(update({ payload: { kind: "TEMPORARY", sensitivity: "SENSITIVE" } }).code).toBe("changesExisting");
    expect(update({ payload: { kind: "TEMPORARY", clientVisible: true } }).code).toBe("changesExisting");
    expect(update({ payload: { kind: "TEMPORARY", doNotDisclose: "x" } }).code).toBe("changesExisting");
    // A contradiction is always a person's call.
    expect(approvalTierCode({ ...temporary({ action: "CONTRADICT" }), ...p }).code).toBe("changesExisting");
  });

  it("every level may be automatic when its own cell is", () => {
    expect(approvalTierCode({ ...temporary({ level: "LOW" }), autoCells: new Set(["FACT.TEMPORARY|CREATE|LOW"]) }).tier).toBe("AUTO");
    expect(approvalTierCode({ ...system({ level: "MEDIUM" }), autoCells: new Set(["SYSTEM|CREATE|MEDIUM"]) }).tier).toBe("AUTO");
    expect(approvalTierCode({ ...note({ level: "MEDIUM", action: "SUPERSEDE" }), autoCells: new Set(["FACT.NOTE|CHANGE|MEDIUM"]) }).tier).toBe("AUTO");
    // Not the high cell for a medium item.
    expect(approvalTierCode({ ...system({ level: "MEDIUM" }), autoCells: PROMOTED }).tier).toBe("QUICK");
    expect(approvalTierCode({ ...temporary({ level: "LOW" }), autoCells: PROMOTED }).code).toBe("lowLevel");
  });

  it("only what 'ביטול' can take back, and never a task, a domain, a process or a rule, even when a cell says otherwise", () => {
    for (const target of ["REQUEST_TYPE", "TASK", "DOMAIN", "DATE", "PROCESS", "POLICY"] as const) {
      const key = `${target}|CREATE|HIGH`;
      expect(approvalTierCode({ target, action: "CREATE", flags: [], payload: {}, level: "HIGH", autoCells: new Set([key]) }).tier).not.toBe("AUTO");
    }
    expect(approvalTierCode({ target: "PROCESS", action: "SUPERSEDE", flags: [], payload: {}, level: "HIGH", autoCells: new Set(["PROCESS|CHANGE|HIGH"]) }).tier).toBe("INDIVIDUAL");
    expect(approvalTierCode({ target: "POLICY", action: "SUPERSEDE", flags: [], payload: {}, level: "HIGH", autoCells: new Set(["POLICY|CHANGE|HIGH"]) }).tier).toBe("INDIVIDUAL");
  });

  it("an automatic update may be approved with others, as AUTO is", () => {
    expect(bulkApproveBlocker(temporary({ action: "SUPERSEDE" }))).toBe("משנה פריט שכבר בתיק");
    expect(bulkApproveBlocker({ ...temporary({ action: "SUPERSEDE" }), autoCells: PROMOTED })).toBeNull();
  });

  it("tierCellKey is the measure's cellKey", () => {
    expect(tierCellKey(system())).toBe(SYSTEM);
    expect(tierCellKey(temporary({ action: "SUPERSEDE" }))).toBe(TEMP_CHANGE);
    expect(cellKey({ kind: "FACT.TEMPORARY", action: "CONTRADICT", level: "HIGH" })).toBe(TEMP_CHANGE);
    expect(cellTier("SYSTEM", "CREATE", "HIGH")).toBe("QUICK");
    expect(cellTier("SYSTEM", "CREATE", "HIGH", PROMOTED)).toBe("AUTO");
  });
});

// The tier rule as it stood before 13.12.2026 (origin/main, stage 3), copied
// here so day one is shown to give the same tiers.
function oldTier(p: TierInput & { promoted?: ReadonlySet<string> }): { tier: ApprovalTier; code: TierReasonCode; reason: string } {
  const cleanUpdate = () => {
    if (p.action !== "SUPERSEDE" || p.level !== "HIGH") return false;
    if (p.flags.some((f) => f.block || f.code === "DUPLICATE" || f.code === "SIMILAR" || f.code === "R6")) return false;
    if (p.payload.sensitivity === "SENSITIVE") return false;
    if (typeof p.payload.doNotDisclose === "string" && p.payload.doNotDisclose.trim()) return false;
    if (p.payload.clientVisible === true) return false;
    return true;
  };
  const promotedAuto = () => {
    if (!p.promoted?.size || p.level !== "HIGH") return false;
    if (p.action !== "CREATE" && p.action !== "SUPERSEDE") return false;
    if (p.target === "TASK" || p.target === "DOMAIN") return false;
    if (!p.promoted.has(tierCellKey(p))) return false;
    return revertibleKind(p.target, p.action);
  };
  const isAutoSupersede = () => {
    if (p.action !== "SUPERSEDE") return false;
    if (!AUTO_SUPERSEDE_TARGETS.includes(p.target)) return false;
    if (p.target === "FACT" && !(AUTO_FACT_KINDS as readonly string[]).includes(String(p.payload.kind))) return false;
    if (!cleanUpdate()) return false;
    return revertibleKind(p.target, "SUPERSEDE");
  };
  const one = (code: TierReasonCode, reason: string) => ({ tier: "INDIVIDUAL" as const, reason, code });
  if (p.flags.some((f) => f.block)) return one("blocked", "יש בה משהו שחוסם אישור");
  if (p.action !== "CREATE") {
    if (isAutoSupersede()) return { tier: "AUTO", reason: "עדכון פשוט לפריט שבתיק, ברמת בדיקה גבוהה", code: "simpleUpdateHigh" };
    if (cleanUpdate() && promotedAuto()) return { tier: "AUTO", reason: PROMOTED_CELL_REASON, code: "promotedCell" };
    return one("changesExisting", "משנה פריט שכבר בתיק");
  }
  if (p.flags.some((f) => f.code === "DUPLICATE" || f.code === "SIMILAR")) return one("maybeInFile", "ייתכן שכבר בתיק");
  if (typeof p.payload.doNotDisclose === "string" && p.payload.doNotDisclose.trim()) return one("doNotDisclose", "יש בה מה לא לספר");
  if (p.payload.clientVisible === true) return one("clientVisible", "גלוי ללקוח");
  if (p.target === "TASK") return one("taskForOther", "משימה נפתחת לאדם אחר");
  if (p.target === "DOMAIN") return one("domain", "דומיין משנה אילו פגישות שייכות ללקוח");
  if (p.level === "LOW") return one("lowLevel", "רמת בדיקה נמוכה");
  if (p.flags.some((f) => f.code === "R6") || p.payload.sensitivity === "SENSITIVE") return { tier: "QUICK", reason: "מידע רגיש", code: "sensitive" };
  const simple = isSimpleTarget(p.target, p.payload);
  if (simple && p.level === "HIGH") return { tier: "AUTO", reason: "פריט חדש ופשוט, ברמת בדיקה גבוהה", code: "simpleHigh" };
  if (promotedAuto()) return { tier: "AUTO", reason: PROMOTED_CELL_REASON, code: "promotedCell" };
  if (simple) return { tier: "QUICK", reason: "רמת בדיקה בינונית", code: "medium" };
  if (p.target === "FACT" && p.payload.kind === "QUESTION") return { tier: "QUICK", reason: "שאלה פתוחה", code: "openQuestion" };
  if (p.target === "FACT" && p.payload.kind === "TEMPORARY") return { tier: "QUICK", reason: "מידע זמני", code: "temporary" };
  return { tier: "QUICK", reason: `${TARGET_LABELS[p.target]}: לא נכנס בלי אדם`, code: "needsPerson" };
}

describe("day one: the tiers of before", () => {
  const targets = Object.keys(PAYLOADS) as ProposalTargetLike[];
  const factKinds = [...AUTO_FACT_KINDS, "TEMPORARY", "QUESTION", "OTHER", undefined];
  const flagSets: TierInput["flags"][] = [
    [],
    [{ code: "R1", message: "x", block: true }],
    [{ code: "DUPLICATE", message: "x" }],
    [{ code: "SIMILAR", message: "x" }],
    [{ code: "R6", message: "x" }],
    [{ code: "R17", message: "x" }],
  ];
  const extras: Record<string, unknown>[] = [{}, { sensitivity: "SENSITIVE" }, { doNotDisclose: "the CFO" }, { doNotDisclose: "  " }, { clientVisible: true }];

  it("over every target, action, level, flag and payload, with the seeded cells", () => {
    let n = 0;
    for (const target of targets)
      for (const kind of target === "FACT" ? factKinds : [undefined])
        for (const action of ["CREATE", "SUPERSEDE", "CONTRADICT"] as const)
          for (const level of ["HIGH", "MEDIUM", "LOW"] as const)
            for (const flags of flagSets)
              for (const extra of extras) {
                const payload = { ...(kind ? { kind } : {}), ...extra };
                const input: TierInput = { target, action, flags, payload, level };
                const before = oldTier({ ...input, promoted: new Set(MOVED) });
                const now = approvalTier({ ...input, autoCells: DAY_ONE });
                expect({ ...approvalTierCode({ ...input, autoCells: DAY_ONE }), reason: now.reason }, JSON.stringify(input)).toEqual(before);
                // A reader that passes no set: the static cells only, as before with no moved cell.
                expect(approvalTierCode(input), JSON.stringify(input)).toEqual((({ tier, code }) => ({ tier, code }))(oldTier(input)));
                n++;
              }
    expect(n).toBeGreaterThan(2000);
  });

  it("the migration seeds exactly the static cells", () => {
    const sql = readFileSync(join(process.cwd(), "prisma/migrations/20261213090000_auto_cells_state/migration.sql"), "utf8");
    const seeded = [...sql.matchAll(/'([A-Z_.]+\|(?:CREATE|CHANGE)\|HIGH)'/g)].map((m) => m[1]);
    expect(new Set(seeded)).toEqual(new Set(STATIC_AUTO_CELLS));
    expect(seeded.length).toBe(STATIC_AUTO_CELLS.length);
    expect(STATIC_AUTO_CELLS.every(cellEligible)).toBe(true);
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

describe("cells: keys, eligibility, state", () => {
  const now = new Date("2026-12-13T10:00:00Z");
  it("reads a key back, or null", () => {
    expect(splitCellKey(TEMP_CHANGE)).toEqual({ kind: "FACT.TEMPORARY", action: "CHANGE", level: "HIGH" });
    expect(splitCellKey("nonsense")).toBeNull();
    expect(splitCellKey("SYSTEM|CREATE|HIGH|x")).toBeNull();
  });

  it("only what 'ביטול' takes back, never a task, a domain, a process or a rule, at every level", () => {
    for (const level of ["HIGH", "MEDIUM", "LOW"]) {
      expect(cellEligible(`SYSTEM|CREATE|${level}`)).toBe(true);
      expect(cellEligible(`FACT.QUESTION|CREATE|${level}`)).toBe(true);
      expect(cellEligible(`FACT.NOTE|CHANGE|${level}`)).toBe(true);
      for (const t of ["TASK", "DOMAIN", "PROCESS", "POLICY"]) {
        expect(cellEligible(`${t}|CREATE|${level}`)).toBe(false);
        expect(cellEligible(`${t}|CHANGE|${level}`)).toBe(false);
      }
      expect(cellEligible(`REQUEST_TYPE|CREATE|${level}`)).toBe(false);
      expect(cellEligible(`DATE|CREATE|${level}`)).toBe(false);
    }
    expect(cellRevertible("FACT.TEMPORARY", "CHANGE")).toBe(true);
    expect(cellRevertible("TASK", "CREATE")).toBe(false);
    expect(cellEligible("nonsense")).toBe(false);
  });

  it("the starting state: the static cells and the moved ones, the moved in their trial", () => {
    const cells = defaultCells([{ key: SYSTEM, promotedAt: now }], now);
    expect(automaticKeys(cells)).toEqual(new Set([...STATIC_AUTO_CELLS, SYSTEM]));
    const sys = cells.find((c) => c.key === SYSTEM)!;
    expect(sys.source).toBe("MOVED");
    expect(trialUntil(sys, now)?.toISOString()).toBe("2026-12-27T10:00:00.000Z");
    expect(trialUntil(cells.find((c) => c.key === STATIC_AUTO_CELLS[0])!, now)).toBeNull();
    expect(reviewWindowEnd(now).toISOString()).toBe("2026-12-27T10:00:00.000Z");
  });

  it("stage 3's setting: the cells in force, nothing malformed", () => {
    const at = "2026-12-12T21:19:05.472Z";
    expect(legacyMovedCells({ cells: [{ key: SYSTEM, promotedAt: at }, { key: TEMP_NEW, promotedAt: at, demotedAt: at }, { key: "nonsense", promotedAt: at }, { key: SYSTEM }, null] })).toEqual([{ key: SYSTEM, promotedAt: new Date(at) }]);
    expect(legacyMovedCells(null)).toEqual([]);
  });

  it("a manager's hold wins, and a cell that may not be automatic never is", () => {
    const c = manualCell(SYSTEM);
    expect(effectiveAuto(c)).toBe(false);
    expect(effectiveAuto({ ...c, override: "FORCE_AUTO" })).toBe(true);
    expect(effectiveAuto({ ...c, auto: true, override: "FORCE_MANUAL" })).toBe(false);
    expect(effectiveAuto({ ...manualCell("TASK|CREATE|HIGH"), auto: true, override: "FORCE_AUTO" })).toBe(false);
  });

  it("why a cell went back, in words, and read back from the row", () => {
    expect(manualReasonText({ code: "belowBar", bad: 3, total: 20 })).toBe("3 מתוך 20 נדחו או נערכו");
    expect(manualReasonText({ code: "kindPause", errors: 3, counted: 30 })).toContain("3 טעויות מתוך 30");
    expect(readManualReason({ code: "belowBar", bad: 3, total: 20 })).toEqual({ code: "belowBar", bad: 3, total: 20 });
    expect(readManualReason({ code: "nonsense" })).toBeNull();
    expect(readManualReason(null)).toBeNull();
  });
});

describe("evidence", () => {
  const now = new Date("2026-12-13T10:00:00Z");
  const days = (n: number) => new Date(now.getTime() - n * 86_400_000);
  const row = (over: Partial<EvidenceRow>): EvidenceRow => ({
    target: "SYSTEM",
    kind: "SYSTEM",
    action: "CREATE",
    level: "HIGH",
    state: "APPROVED",
    edited: false,
    attached: false,
    autoApplied: false,
    bulk: false,
    decidedAt: days(1),
    autoReviewedAt: null,
    autoErrorAt: null,
    ...over,
  });

  it("good: approved as it came, alone; or entered on its own and marked fine", () => {
    const ev = evidenceEvents([
      row({}),
      row({ autoApplied: true, decidedAt: days(5), autoReviewedAt: days(2) }),
    ]);
    expect(ev).toEqual([
      { cell: SYSTEM, good: true, at: days(1) },
      { cell: SYSTEM, good: true, at: days(2) },
    ]);
  });

  it("bad: rejected, edited, made a task, 'כבר בתיק', or an error after entering on its own", () => {
    const ev = evidenceEvents([
      row({ state: "REJECTED" }),
      row({ edited: true }),
      row({ state: "CONVERTED_TO_TASK" }),
      row({ attached: true }),
      row({ autoApplied: true, autoReviewedAt: days(3), autoErrorAt: days(2) }),
    ]);
    expect(ev.map((e) => e.good)).toEqual([false, false, false, false, false]);
    expect(ev[4].at).toEqual(days(2));
  });

  it("not evidence: decided together, waiting, expired, a task, an auto item not looked at yet", () => {
    expect(evidenceEvents([row({ bulk: true }), row({ state: "PENDING", decidedAt: null }), row({ state: "EXPIRED" }), row({ target: "TASK", kind: "TASK" }), row({ autoApplied: true })])).toEqual([]);
  });

  it("a change counts in the CHANGE cell; only the last 90 days, and from a pause on", () => {
    const ev = evidenceEvents([row({ action: "SUPERSEDE" }), row({ action: "CONTRADICT", state: "REJECTED" }), row({ decidedAt: days(91) }), row({ decidedAt: days(10) })]);
    expect(cellEvidence(ev, "SYSTEM|CHANGE|HIGH", now)).toMatchObject({ good: 1, bad: 1 });
    expect(cellEvidence(ev, SYSTEM, now)).toMatchObject({ good: 1, bad: 0 });
    expect(cellEvidence(ev, SYSTEM, now, days(5))).toMatchObject({ good: 0, bad: 0 });
  });

  it("Wilson bounds: lower and upper on either side of the share, 0 and 1 with nothing known", () => {
    expect(wilsonLower(0, 0)).toBe(0);
    expect(wilsonUpper(0, 0)).toBe(1);
    expect(wilsonLower(22, 22)).toBeGreaterThanOrEqual(AUTO_BAR);
    expect(wilsonLower(21, 21)).toBeLessThan(AUTO_BAR);
    expect(wilsonUpper(17, 20)).toBeGreaterThan(0.85);
    expect(wilsonUpper(17, 20)).toBeLessThan(1);
    expect(wilsonUpper(10, 20)).toBeLessThan(AUTO_BAR);
    for (const [g, t] of [[5, 10], [40, 50], [99, 100]]) {
      expect(wilsonLower(g, t)).toBeLessThan(g / t);
      expect(wilsonUpper(g, t)).toBeGreaterThan(g / t);
    }
    expect(evidenceOf(3, 1)).toEqual({ good: 3, bad: 1, lowerBound: wilsonLower(3, 4), upperBound: wilsonUpper(3, 4) });
  });

  it("clean decisions still needed to reach the bar", () => {
    expect(cleanNeeded(0, 0)).toBe(22);
    expect(cleanNeeded(22, 0)).toBe(0);
    expect(cleanNeeded(10, 0)).toBe(12);
    const k = cleanNeeded(30, 3)!;
    expect(wilsonLower(30 + k, 33 + k)).toBeGreaterThanOrEqual(AUTO_BAR);
    expect(wilsonLower(30 + k - 1, 33 + k - 1)).toBeLessThan(AUTO_BAR);
    expect(cleanNeeded(0, 500, 100)).toBeNull();
  });
});

describe("the rule: up, down, and nothing in between", () => {
  const manual = manualCell(SYSTEM);
  const auto = { ...manual, auto: true };
  it("up at a lower bound at the bar", () => {
    expect(decideCell(manual, evidenceOf(22, 0))).toEqual({ change: "PROMOTE" });
    expect(decideCell(manual, evidenceOf(21, 0))).toBeNull();
    expect(decideCell(manual, evidenceOf(0, 0))).toBeNull();
  });
  it("down at an upper bound below the bar, with the numbers", () => {
    expect(decideCell(auto, evidenceOf(10, 10))).toEqual({ change: "DEMOTE", reason: { code: "belowBar", bad: 10, total: 20 } });
    expect(decideCell(auto, evidenceOf(0, 0))).toBeNull();
  });
  it("hysteresis: between the bounds, a cell keeps its state", () => {
    const mid = evidenceOf(17, 3);
    expect(mid.lowerBound).toBeLessThan(AUTO_BAR);
    expect(mid.upperBound).toBeGreaterThanOrEqual(AUTO_BAR);
    expect(decideCell(manual, mid)).toBeNull();
    expect(decideCell(auto, mid)).toBeNull();
  });
  it("a manager's hold: the rule leaves it", () => {
    expect(decideCell({ ...manual, override: "FORCE_MANUAL" }, evidenceOf(100, 0))).toBeNull();
    expect(decideCell({ ...auto, override: "FORCE_AUTO" }, evidenceOf(0, 100))).toBeNull();
  });
  it("a cell that may not be automatic never goes up, and goes down if it is", () => {
    expect(decideCell(manualCell("TASK|CREATE|HIGH"), evidenceOf(100, 0))).toBeNull();
    expect(decideCell({ ...manualCell("PROCESS|CHANGE|HIGH"), auto: true }, evidenceOf(100, 0))).toEqual({ change: "DEMOTE", reason: { code: "notEligible" } });
  });
  it("the screen's groups", () => {
    expect(cellGroup(auto, evidenceOf(0, 0)).group).toBe("auto");
    expect(cellGroup(manual, evidenceOf(5, 0))).toEqual({ group: "onTheWay", why: null });
    expect(cellGroup(manual, evidenceOf(5, 10))).toEqual({ group: "manual", why: { code: "belowBar", bad: 10, total: 15 } });
    expect(cellGroup({ ...manual, override: "FORCE_MANUAL" }, evidenceOf(30, 0)).why).toEqual({ code: "forcedManual" });
    expect(cellGroup({ ...manual, reason: { code: "kindPause", errors: 3, counted: 30 } }, evidenceOf(5, 0)).group).toBe("manual");
    expect(cellGroup(manualCell("TASK|CREATE|HIGH"), evidenceOf(0, 0)).why).toEqual({ code: "notEligible" });
  });
});

describe("each moved cell has its own first days", () => {
  const promotedAt = new Date("2026-12-12T10:00:00Z");
  it("the stretches come from the moves in order", () => {
    const at = (d: string) => new Date(`2026-12-${d}T00:00:00Z`);
    expect(
      trialStretches([
        { key: SYSTEM, change: "DEMOTE", at: at("15") },
        { key: SYSTEM, change: "PROMOTE", at: at("12") },
        { key: SYSTEM, change: "PROMOTE", at: at("20") },
        { key: TEMP_NEW, change: "DEMOTE", at: at("13") },
      ]),
    ).toEqual([
      { key: SYSTEM, promotedAt: at("12"), demotedAt: at("15") },
      { key: SYSTEM, promotedAt: at("20"), demotedAt: null },
    ]);
  });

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
    expect(needsAutoReview({ ...inside, cell: TEMP_NEW }, ctx)).toBe(false);
    expect(needsAutoReview({ ...inside, cell: null }, ctx)).toBe(false);
  });
});
