import { describe, expect, it } from "vitest";
import { itemLine, toMarkdown, type ClientFileDoc } from "@/lib/client-file-document";

describe("itemLine", () => {
  it("writes the line, its details, its status and its sources, in that order", () => {
    expect(
      itemLine({
        text: "Mercury",
        details: ["בנק של Inc", null, "  "],
        status: "UNCERTAIN",
        toResolve: "אישור מהמנכ״ל",
        sources: ["S1 08:13", "S3"],
      })
    ).toBe("Mercury (בנק של Inc) **לא ודאי: אישור מהמנכ״ל** [S1 08:13, S3]");
  });

  it("says nothing about a confirmed item's status, and always about what not to tell", () => {
    expect(itemLine({ text: "גיא", status: "CONFIRMED", doNotDisclose: "עובדי הלקוח" })).toBe("גיא **לא לספר: עובדי הלקוח**");
  });
});

describe("toMarkdown", () => {
  const doc: ClientFileDoc = {
    clientName: "NUX",
    generatedAt: new Date("2026-10-14T09:00:00Z"),
    audience: "ai",
    sections: [
      { number: "3", title: "אנשים ויחסים", empty: "אין.", items: [{ text: "שני\nהלוי", sources: ["S1"] }] },
      {
        number: "4",
        title: "העדפות",
        empty: "אין.",
        items: [
          { text: "WhatsApp קודם", group: "תקשורת" },
          { text: "Google Docs", group: "מסמכים" },
        ],
      },
      { number: "13", title: "שאלות פתוחות", empty: "אין שאלות פתוחות.", items: [] },
    ],
    legend: [{ code: "S1", title: "Nextage & Ankora", details: "הקלטה, 12.10.2026" }],
  };

  it("keeps the order, groups by topic, says when a section is empty, and ends with the legend", () => {
    const md = toMarkdown(doc);
    expect(md).toContain("# תיק לקוח: NUX");
    expect(md).toContain("גרסה ל-Claude");
    expect(md).toContain("- שני הלוי [S1]");
    expect(md.indexOf("## 3. אנשים ויחסים")).toBeLessThan(md.indexOf("## 4. העדפות"));
    expect(md).toContain("### תקשורת");
    expect(md).toContain("### מסמכים");
    expect(md).toContain("## 13. שאלות פתוחות\n\nאין שאלות פתוחות.");
    expect(md.trimEnd().endsWith("- **S1**: Nextage & Ankora (הקלטה, 12.10.2026)")).toBe(true);
  });

  describe("Claude's version says each thing once", () => {
    const uncertain = { text: "Mercury", details: ["בנק של Inc"], status: "UNCERTAIN" as const, toResolve: "אישור מהמנכ״ל", sources: ["S1 08:13"], owner: "אנה", ref: "m1" };
    const full: ClientFileDoc = {
      clientName: "NUX",
      generatedAt: new Date("2026-10-14T09:00:00Z"),
      audience: "ai",
      sections: [
        { number: "8", title: "כספים", empty: "אין.", items: [uncertain, { text: "כרטיס חברה", owner: "אנה", sources: ["S2"] }, { text: "מע״מ", owner: "הדס" }] },
        { number: "15", title: "ממתין לאישור וסתירות", empty: "אין.", items: [{ ...uncertain, details: ["כספים", ...uncertain.details] }] },
        {
          number: "16",
          title: "יומן עדכונים",
          empty: "אין.",
          items: [
            ...Array.from({ length: 7 }, (_, n) => ({ text: `אצווה ${n + 1}`, sources: [`S${n + 3}`], group: "אצוות מהחילוץ" })),
            { text: "1.12.2026: אישור הצעה לתיק הלקוח", group: "שינויים בתיק" },
          ],
        },
      ],
      legend: Array.from({ length: 10 }, (_, n) => ({ code: `S${n + 1}`, title: `מקור ${n + 1}`, details: "" })),
    };
    const md = toMarkdown(full);

    it("names section 15's items with their section and id, and leaves the rest to that section", () => {
      expect(md).toContain("- Mercury (כספים) **לא ודאי** (id: m1)");
      expect(md.match(/אישור מהמנכ״ל/g)).toHaveLength(1);
    });

    it("names a long item in section 15 by its first words; its own section has it in full (9.12.2026)", () => {
      const long = { text: `הלקוח מעדיף לקבל עדכון קצר בוואטסאפ ${"ולא מסמך ארוך שקשה לקרוא בטלפון ".repeat(4)}ENDMARK`, status: "UNCERTAIN" as const, ref: "n1" };
      const out = toMarkdown({
        ...full,
        sections: [
          { number: "4", title: "העדפות", empty: "אין.", items: [long] },
          { number: "15", title: "ממתין לאישור וסתירות", empty: "אין.", items: [{ ...long, details: ["העדפות"] }] },
        ],
      });
      expect(out.match(/ENDMARK/g)).toHaveLength(1);
      expect(out).toMatch(/- הלקוח מעדיף לקבל עדכון קצר בוואטסאפ[^\n]{0,60}… \(העדפות\) \*\*לא ודאי\*\* \(id: n1\)/);
    });

    it("says the owner most items share once, and only the others on their item", () => {
      expect(md).toContain("בעלים של כל פריט: אנה");
      expect(md).not.toContain("בעלים: אנה");
      expect(md).toContain("{בעלים: הדס}");
    });

    it("keeps the latest batches of the log and drops the audit lines", () => {
      expect(md).toContain("אצווה 5");
      expect(md).not.toContain("אצווה 6");
      expect(md).not.toContain("אישור הצעה לתיק הלקוח");
    });

    it("lists only the sources the file cites", () => {
      expect(md).toContain("**S1**");
      expect(md).toContain("**S7**");
      expect(md).not.toContain("**S8**");
      expect(md).not.toContain("**S10**");
    });

    it("leaves the staff version whole", () => {
      const staff = toMarkdown({ ...full, audience: "staff" });
      expect(staff).toContain("{בעלים: אנה}");
      expect(staff).toContain("אצווה 7");
      expect(staff).toContain("**S10**");
      expect(staff.match(/אישור מהמנכ״ל/g)).toHaveLength(2);
    });
  });
});
