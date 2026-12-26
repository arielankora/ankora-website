import { describe, expect, it } from "vitest";
import { LABEL_MAX_PX, labelWidthPx, timelineRows } from "@/lib/timeline-rows";

describe("rows of the labels on the 90-day line", () => {
  it("keeps labels that do not touch on one row", () => {
    const { rowOf, rows } = timelineRows([
      { id: "a", offset: 0.05, text: "ביטוח 26.12" },
      { id: "b", offset: 0.6, text: "חוזה 18.2" },
    ]);
    expect(rows).toBe(1);
    expect([rowOf.get("a"), rowOf.get("b")]).toEqual([0, 0]);
  });

  it("puts a label that would cover the one before it on the next row, whatever their order", () => {
    const { rowOf, rows } = timelineRows([
      { id: "late", offset: 0.2, text: "חידוש ביטוח המשרד 9.1" },
      { id: "early", offset: 0.07, text: "יום ההולדת של רותם 28.12" },
    ]);
    expect(rows).toBe(2);
    expect([rowOf.get("early"), rowOf.get("late")]).toEqual([0, 1]);
  });

  it("goes back to the first row once there is room, and gives three on one day a row each", () => {
    const same = ["a", "b", "c"].map((id) => ({ id, offset: 0.1, text: "אותו יום 1.1" }));
    const { rowOf, rows } = timelineRows([...same, { id: "d", offset: 0.9, text: "רחוק 15.3" }]);
    expect(rows).toBe(3);
    expect(rowOf.get("d")).toBe(0);
  });

  it("has one row with no labels, and never counts a label wider than it is drawn", () => {
    expect(timelineRows([]).rows).toBe(1);
    expect(labelWidthPx("א".repeat(200))).toBe(LABEL_MAX_PX);
  });
});
