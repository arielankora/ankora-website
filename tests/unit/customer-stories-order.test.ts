import { describe, expect, it } from "vitest";
import {
  HOME_STORIES,
  STORY_ORDER,
  getAllStories,
  getFeaturedStories,
  getStoriesForSolution,
} from "@/lib/customer-stories";

const slugs = (list: { slug: string }[]) => list.map((s) => s.slug);

describe("customer story order", () => {
  for (const locale of ["he", "en"] as const) {
    it(`${locale}: follows STORY_ORDER, and the first story is the home page one`, () => {
      const all = slugs(getAllStories(locale));
      const listed = STORY_ORDER.filter((slug) => all.includes(slug));
      expect(all.slice(0, listed.length)).toEqual(listed);
      expect(slugs(getFeaturedStories(locale))).toEqual([all[0]]);
    });

    it(`${locale}: the founders page leads with its own story, then the usual order`, () => {
      expect(slugs(getStoriesForSolution(locale, "/solutions/founders"))).toEqual(["grantor", "maya-akerman-sebbag"]);
      expect(slugs(getStoriesForSolution(locale, "/solutions/companies"))).toEqual(["nux", "grantor"]);
      expect(slugs(getStoriesForSolution(locale, "/solutions/executives"))).toEqual(["rimed", "gilad-komorov"]);
    });
  }

  it("names only stories that exist", () => {
    const known = slugs(getAllStories("he"));
    expect(slugs(getFeaturedStories("he", 99))).toEqual(HOME_STORIES);
    expect(STORY_ORDER.filter((slug) => !known.includes(slug))).toEqual([]);
  });
});
