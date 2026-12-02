import { describe, expect, it } from "vitest";
import { COMPANY_PROFILES } from "@/lib/founders";
import { organizationNode } from "@/lib/schema";

// Organization.sameAs is how answer engines and knowledge graphs match the
// site's Ankora to the same company elsewhere (lib/schema.ts).
describe("Organization sameAs", () => {
  it("names the LinkedIn page and the Wikidata entity, in both languages", () => {
    for (const locale of ["he", "en"] as const) {
      expect(organizationNode(locale).sameAs).toEqual([
        "https://www.linkedin.com/company/ankora-israel/",
        "https://www.wikidata.org/wiki/Q142354600",
      ]);
    }
  });

  it("keeps LinkedIn first, since the footer links COMPANY_PROFILES[0]", () => {
    expect(COMPANY_PROFILES[0]).toBe("https://www.linkedin.com/company/ankora-israel/");
  });
});
