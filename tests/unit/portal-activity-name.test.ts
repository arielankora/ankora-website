import { describe, expect, it } from "vitest";
import { portalActivityName, type ActivityNameTask } from "@/lib/app-domain/portal-activity-name";

const task = (over: Partial<ActivityNameTask> = {}): ActivityNameTask => ({
  title: "ורטו - חוב",
  clientTitle: null,
  clientVisible: true,
  status: "IN_PROGRESS",
  deletedAt: null,
  ...over,
});

describe("portalActivityName", () => {
  it("no task: null, so the caller shows the category", () => {
    expect(portalActivityName(null)).toBeNull();
    expect(portalActivityName(undefined)).toBeNull();
  });

  it("a task the client does not see never names the row", () => {
    expect(portalActivityName(task({ clientVisible: false }))).toBeNull();
  });

  it("a visible task: clientTitle when set, the title otherwise", () => {
    expect(portalActivityName(task({ clientTitle: "גביית חוב מספק" }))).toBe("גביית חוב מספק");
    expect(portalActivityName(task({ clientTitle: "   " }))).toBe("ורטו - חוב");
    expect(portalActivityName(task())).toBe("ורטו - חוב");
  });

  it("archived or deleted tasks are not named, as on every portal screen", () => {
    expect(portalActivityName(task({ status: "ARCHIVED" }))).toBeNull();
    expect(portalActivityName(task({ deletedAt: new Date() }))).toBeNull();
  });

  it("a subtask is named by its top-level task, and follows its visibility", () => {
    const parent = task({ title: "פנימי", clientTitle: "הכנת דוח שנתי" });
    expect(
      portalActivityName({
        ...task({ title: "תת-משימה", clientVisible: false }),
        parent,
      }),
    ).toBe("הכנת דוח שנתי");
    expect(
      portalActivityName({
        ...task({ title: "תת-משימה" }),
        parent: task({ title: "פנימי", clientVisible: false }),
      }),
    ).toBeNull();
  });

  it("hiddenFromAi wins over visibility", () => {
    expect(portalActivityName(task({ clientTitle: "גלוי" }), true)).toBeNull();
  });
});
