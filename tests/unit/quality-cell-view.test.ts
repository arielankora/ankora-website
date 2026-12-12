import { describe, expect, it } from "vitest";
import { groupCellsByKind } from "@/lib/quality-cell-groups";
import { cellHidden, cellViewParams, DEFAULT_CELL_VIEW, nextSort, parseCellView, shownGroups, type ViewCellRow, type ViewGroupRow } from "@/lib/quality-cell-view";
import type { CellStatus } from "@/lib/proposal-quality";

// "איכות החילוץ", the cells table by kind (12.12.2026, Ariel): totals per
// kind, hiding empty and small cells, filters, sorting, and the address.

type In = { key: string; kind: string; decided: number; good: number; volume: number; pending: number; inBulk: number; autoApplied: number; autoErrors: number; status: CellStatus };
const cell = (key: string, o: Partial<In> = {}): In => ({ key, kind: key.split("|")[0], decided: 0, good: 0, volume: 0, pending: 0, inBulk: 0, autoApplied: 0, autoErrors: 0, status: "notEnough", ...o });

const row = (key: string, o: Partial<ViewCellRow> = {}): ViewCellRow => {
  const [, action, level] = key.split("|");
  return { key, action: action as "CREATE", level: level as "HIGH", status: "notEnough", decided: 10, pending: 0, share: 0.9, lowerBound: 0.7, volume: 10, autoErrorRate: null, promoted: false, ...o };
};
const group = (kind: string, label: string, cells: ViewCellRow[], o: Partial<ViewGroupRow> = {}): ViewGroupRow => ({ kind, label, best: "notEnough", decided: 0, share: null, lowerBound: null, volume: 0, autoErrorRate: null, cells, ...o });

describe("groupCellsByKind", () => {
  it("sums a kind across actions and levels, with the best status and how many cells have it", () => {
    const [contact, ...rest] = groupCellsByKind([
      cell("CONTACT|CREATE|HIGH", { decided: 40, good: 39, volume: 45, pending: 5, status: "passes" }),
      cell("CONTACT|CHANGE|HIGH", { decided: 35, good: 34, volume: 35, status: "passes" }),
      cell("CONTACT|CREATE|LOW", { decided: 2, good: 1, volume: 3, pending: 1, autoApplied: 4, autoErrors: 1, status: "near" }),
      cell("SYSTEM|CREATE|HIGH", { status: "auto", autoApplied: 3 }),
    ]);
    expect(contact).toMatchObject({ kind: "CONTACT", decided: 77, good: 74, volume: 83, pending: 6, autoApplied: 4, autoErrors: 1, autoErrorRate: 0.25, best: "passes", bestCount: 2 });
    expect(contact.share).toBeCloseTo(74 / 77);
    expect(contact.lowerBound).toBeGreaterThan(0.85);
    expect(contact.cellKeys).toHaveLength(3);
    expect(rest[0]).toMatchObject({ kind: "SYSTEM", best: "auto", bestCount: 1, share: null, lowerBound: null });
  });

  it("ranks the statuses: passes, near, automatic, below, not enough", () => {
    expect(groupCellsByKind([cell("A|CREATE|HIGH", { status: "below" }), cell("A|CHANGE|HIGH", { status: "auto" })])[0].best).toBe("auto");
    expect(groupCellsByKind([cell("A|CREATE|HIGH", { status: "auto" }), cell("A|CHANGE|HIGH", { status: "near" })])[0].best).toBe("near");
    expect(groupCellsByKind([cell("A|CREATE|HIGH", { status: "notEnough" }), cell("A|CHANGE|HIGH", { status: "below" })])[0].best).toBe("below");
  });
});

describe("the view in the address", () => {
  it("reads what it knows and drops the rest", () => {
    expect(parseCellView({ status: "near,passes,bogus", level: "HIGH", action: "CHANGE", q: "איש", sort: "lowerBound", dir: "asc", small: "1", days: "30" })).toEqual({
      status: ["near", "passes"],
      level: "HIGH",
      action: "CHANGE",
      q: "איש",
      sort: "lowerBound",
      dir: "asc",
      small: true,
    });
    expect(parseCellView({ level: "x", action: "DELETE", sort: "kind", dir: "up" })).toEqual(DEFAULT_CELL_VIEW);
  });

  it("writes nothing for the default view, and reads back what it wrote", () => {
    expect(Object.values(cellViewParams(DEFAULT_CELL_VIEW)).every((v) => v === null)).toBe(true);
    const view = { status: ["auto" as const, "passes" as const], level: "MEDIUM" as const, action: "CREATE" as const, q: " ספק ", sort: "volume" as const, dir: "asc" as const, small: true };
    const params = Object.fromEntries(Object.entries(cellViewParams(view)).flatMap(([k, v]) => (v === null ? [] : [[k, v]])));
    expect(params.status).toBe("passes,auto");
    expect(parseCellView(params)).toEqual({ ...view, status: ["passes", "auto"], q: "ספק" });
  });

  it("a click on a column: from the biggest, then flipped, then back to the default", () => {
    expect(nextSort({ sort: null, dir: "desc" }, "decided")).toEqual({ sort: "decided", dir: "desc" });
    expect(nextSort({ sort: "decided", dir: "desc" }, "decided")).toEqual({ sort: "decided", dir: "asc" });
    expect(nextSort({ sort: "decided", dir: "asc" }, "decided")).toEqual({ sort: null, dir: "desc" });
    expect(nextSort({ sort: "decided", dir: "asc" }, "share")).toEqual({ sort: "share", dir: "desc" });
  });
});

describe("which cells and kinds are shown", () => {
  it("hides empty cells always and small ones unless asked; a moved cell always shows", () => {
    expect(cellHidden(row("A|CREATE|HIGH", { decided: 0, pending: 0 }), { small: true })).toBe(true);
    expect(cellHidden(row("A|CREATE|HIGH", { decided: 0, pending: 2 }), { small: true })).toBe(false);
    expect(cellHidden(row("A|CREATE|HIGH", { decided: 4 }), { small: false })).toBe(true);
    expect(cellHidden(row("A|CREATE|HIGH", { decided: 5 }), { small: false })).toBe(false);
    expect(cellHidden(row("A|CREATE|HIGH", { decided: 0, pending: 0, promoted: true }), { small: false })).toBe(false);
  });

  it("filters the cells by status, level and action, and a kind by its name", () => {
    const groups = [
      group("CONTACT", "איש קשר", [row("CONTACT|CREATE|HIGH", { status: "passes" }), row("CONTACT|CHANGE|MEDIUM", { status: "below" }), row("CONTACT|CREATE|LOW", { decided: 2 })], { best: "passes" }),
      group("SYSTEM", "מערכת", [row("SYSTEM|CREATE|HIGH", { status: "auto" })], { best: "auto" }),
    ];
    const all = shownGroups(groups, DEFAULT_CELL_VIEW);
    expect(all.map((g) => g.kind)).toEqual(["CONTACT", "SYSTEM"]);
    expect(all[0].shown.map((c) => c.key)).toEqual(["CONTACT|CREATE|HIGH", "CONTACT|CHANGE|MEDIUM"]);
    expect(all[0].hidden).toBe(1);

    expect(shownGroups(groups, { ...DEFAULT_CELL_VIEW, status: ["auto"] }).map((g) => g.kind)).toEqual(["SYSTEM"]);
    const change = shownGroups(groups, { ...DEFAULT_CELL_VIEW, action: "CHANGE" });
    expect(change.map((g) => g.kind)).toEqual(["CONTACT"]);
    expect(change[0].shown.map((c) => c.key)).toEqual(["CONTACT|CHANGE|MEDIUM"]);
    expect(shownGroups(groups, { ...DEFAULT_CELL_VIEW, level: "LOW" })[0]).toMatchObject({ kind: "CONTACT", shown: [], hidden: 1 });
    expect(shownGroups(groups, { ...DEFAULT_CELL_VIEW, q: "מערכ" }).map((g) => g.kind)).toEqual(["SYSTEM"]);
    expect(shownGroups(groups, { ...DEFAULT_CELL_VIEW, q: "system" }).map((g) => g.kind)).toEqual(["SYSTEM"]);
  });

  it("sorts by default by the best status and then the volume, and by a column with empty values last", () => {
    const groups = [
      group("A", "א", [row("A|CREATE|HIGH")], { best: "below", volume: 100, decided: 50, autoErrorRate: null }),
      group("B", "ב", [row("B|CREATE|HIGH")], { best: "auto", volume: 5, decided: 10, autoErrorRate: 0.1 }),
      group("C", "ג", [row("C|CREATE|HIGH")], { best: "passes", volume: 20, decided: 40, autoErrorRate: 0 }),
      group("D", "ד", [row("D|CREATE|HIGH")], { best: "passes", volume: 60, decided: 30, autoErrorRate: null }),
    ];
    expect(shownGroups(groups, DEFAULT_CELL_VIEW).map((g) => g.kind)).toEqual(["D", "C", "B", "A"]);
    expect(shownGroups(groups, { ...DEFAULT_CELL_VIEW, sort: "decided" }).map((g) => g.kind)).toEqual(["A", "C", "D", "B"]);
    expect(shownGroups(groups, { ...DEFAULT_CELL_VIEW, sort: "decided", dir: "asc" }).map((g) => g.kind)).toEqual(["B", "D", "C", "A"]);
    expect(shownGroups(groups, { ...DEFAULT_CELL_VIEW, sort: "autoErrorRate", dir: "asc" }).map((g) => g.kind)).toEqual(["C", "B", "D", "A"]);
  });
});
