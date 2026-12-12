import { describe, expect, it } from "vitest";
import { cockpitKnowledge, parseSourceRef, sourceBucket, sourcesByFortnight, taskBucket } from "@/lib/client-cockpit";

describe("client cockpit", () => {
  const doc = {
    legend: [
      { code: "S3", title: "פגישת היכרות", details: "תמלול, 1.10.2026" },
      { code: "S9", title: "WhatsApp: נדב", details: "אדם" },
    ],
    sections: [
      { number: "6", title: "כללים", empty: "", items: [{ text: "כלל א", ref: "r1", sources: ["S3 50:00"], details: ["גרסה קודמת (הוחלפה 1.11): ישן", "למה: כי"] }] },
      { number: "4", title: "העדפות", empty: "", items: [{ text: "העדפה", status: "UNCERTAIN" as const, sources: ["S9"] }, { text: "" }] },
      { number: "13", title: "שאלות", empty: "", items: [{ text: "שאלה?" }] },
      { number: "16", title: "יומן", empty: "", items: [{ text: "לא נספר" }] },
    ],
  };

  it("counts items, statuses, history and citations, and leaves out the update log", () => {
    const r = cockpitKnowledge(doc);
    expect(r.counts).toEqual({ total: 3, confirmed: 1, uncertain: 1, questions: 1, withHistory: 1, timestamped: 1, citations: 2 });
    const rule = r.clusters.find((c) => c.key === "rules")!.items[0];
    expect(rule.sources).toEqual([{ code: "S3", at: "50:00", title: "פגישת היכרות", details: "תמלול, 1.10.2026" }]);
    expect(rule.history).toEqual(["גרסה קודמת (הוחלפה 1.11): ישן"]);
    expect(rule.notes).toEqual(["למה: כי"]);
    expect(r.topSources.map((s) => s.code)).toEqual(["S3", "S9"]);
  });

  it("reads source refs and buckets", () => {
    expect(parseSourceRef("S12 05:02")).toEqual({ code: "S12", at: "05:02" });
    expect(parseSourceRef("nonsense")).toBeNull();
    expect(sourceBucket({ kind: "PERSON", title: "WhatsApp: נדב" })).toBe("WHATSAPP");
    expect(sourceBucket({ kind: "TRANSCRIPT", title: "פגישה" })).toBe("MEETING");
    expect(taskBucket({ status: "OPEN", blockedOn: "CLIENT" })).toBe("CLIENT");
    expect(taskBucket({ status: "PENDING_APPROVAL", blockedOn: null })).toBe("APPROVAL");
  });

  it("puts dated sources in fortnights ending today, and leaves undated ones out", () => {
    const now = new Date(2026, 11, 12, 10);
    const b = sourcesByFortnight(
      [
        { occurredAt: new Date(2026, 11, 12, 9) },
        { occurredAt: null },
        { occurredAt: new Date(2026, 11, 1) },
        { occurredAt: new Date(2025, 0, 1) },
      ],
      now,
      3
    );
    expect(b.map((x) => x.count)).toEqual([0, 0, 2]);
  });
});
