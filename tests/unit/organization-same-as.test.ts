import { describe, expect, it } from "vitest";
import { COMPANY_PROFILES } from "@/lib/founders";
import { organizationNode } from "@/lib/schema";

// Organization.sameAs is how answer engines and knowledge graphs match the
// site's Ankora to the same company elsewhere (lib/schema.ts).
describe("Organization sameAs", () => {
  it("names the official profiles, in both languages", () => {
    for (const locale of ["he", "en"] as const) {
      expect(organizationNode(locale).sameAs).toEqual([
        "https://www.linkedin.com/company/ankora-israel/",
        "https://www.wikidata.org/wiki/Q142354600",
        "https://clutch.co/profile/ankora-0",
        "https://www.google.com/maps?cid=17992431216317692852",
        "https://www.trustpilot.com/review/ankora.co.il",
        "https://www.d.co.il/80394382/48660/",
        "https://easy.co.il/page/10167834",
      ]);
    }
  });

  it("keeps LinkedIn first, since the footer links COMPANY_PROFILES[0]", () => {
    expect(COMPANY_PROFILES[0]).toBe("https://www.linkedin.com/company/ankora-israel/");
  });
});
