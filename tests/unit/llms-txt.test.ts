import { describe, expect, it } from "vitest";
import { cleanTitle, metadataTitle, pageUrl, renderLlmsTxt } from "@/lib/llms-txt";

describe("llms.txt", () => {
  it("strips the Ankora brand from page titles, either side", () => {
    expect(cleanTitle("תמחור | Ankora")).toBe("תמחור");
    expect(cleanTitle("Ankora | Personal Operations Management")).toBe("Personal Operations Management");
    expect(cleanTitle("About Ankora")).toBe("About Ankora");
  });

  it("reads every shape a Metadata title can have", () => {
    expect(metadataTitle({ title: "A" })).toBe("A");
    expect(metadataTitle({ title: { absolute: "B" } })).toBe("B");
    expect(metadataTitle({ title: { default: "C", template: "%s | Ankora" } })).toBe("C");
    expect(metadataTitle({})).toBeNull();
  });

  it("renders the llmstxt.org layout and skips empty sections", () => {
    const txt = renderLlmsTxt({
      summaries: ["שורה  ראשונה\nעם רווחים"],
      sections: [
        { heading: "השירות (עברית)", links: [{ url: pageUrl("he", "/pricing"), title: "תמחור", description: "רק זמן\nעבודה" }] },
        { heading: "Empty", links: [] },
      ],
    });
    expect(txt).toBe(
      "# Ankora\n\n> שורה ראשונה עם רווחים\n\n## השירות (עברית)\n\n- [תמחור](https://www.ankora.co.il/he/pricing): רק זמן עבודה\n",
    );
  });
});
