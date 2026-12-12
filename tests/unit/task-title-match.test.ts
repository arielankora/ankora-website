import { describe, expect, it } from "vitest";
import { findTaskTitleMatches, taskTitleSimilarity, taskTitlesSimilar, taskTitleWords } from "@/lib/task-title-match";

// 12.12.2026: "אולי כבר קיימת משימה" (lib/task-title-match.ts).

describe("task title similarity", () => {
  it("drops small words and punctuation", () => {
    expect(taskTitleWords("לשלוח את החוזה, של אורן!")).toEqual(["לשלוח", "החוזה", "אורן"]);
  });

  it("finds the same task written otherwise", () => {
    expect(taskTitlesSimilar("לשלוח לדקלה את טבלת השכר", "שליחת טבלת השכר לדקלה")).toBe(true);
    expect(taskTitlesSimilar("לשלוח לאורן את החוזה", "לשלוח את החוזה לאורן")).toBe(true);
    // Prefix letters: "ולחוזה" is "חוזה".
    expect(taskTitlesSimilar("לחתום על החוזה עם הספק", "חתימה על חוזה ספק")).toBe(true);
    expect(taskTitlesSimilar("Send the payroll table to Dikla", "send payroll table to dikla")).toBe(true);
    expect(taskTitlesSimilar("חידוש ביטוח", "חידוש ביטוח")).toBe(true);
  });

  it("leaves different tasks apart", () => {
    expect(taskTitlesSimilar("לשלוח חשבונית", "לשלוח חוזה")).toBe(false);
    expect(taskTitlesSimilar("לקבוע פגישה עם אורן", "לשלוח לאורן את החוזה")).toBe(false);
    expect(taskTitlesSimilar("", "לשלוח חוזה")).toBe(false);
    expect(taskTitleSimilarity("לבדוק", "לשלוח").score).toBe(0);
  });

  it("lists the most alike first, up to the limit", () => {
    const tasks = [
      { id: "a", name: "לקבוע פגישה עם אורן" },
      { id: "b", name: "לשלוח לדקלה טבלת שכר" },
      { id: "c", name: "לשלוח לדקלה את טבלת השכר של נובמבר" },
    ];
    expect(findTaskTitleMatches("לשלוח לדקלה את טבלת השכר", tasks).map((m) => m.id)).toEqual(["b", "c"]);
    expect(findTaskTitleMatches("לשלוח לדקלה את טבלת השכר", tasks, 1)).toEqual([{ id: "b", name: "לשלוח לדקלה טבלת שכר" }]);
  });
});
