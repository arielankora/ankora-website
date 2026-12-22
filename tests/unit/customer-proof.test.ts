import { describe, expect, it } from "vitest";
import {
  KEYWORD_PAGE_PROOF,
  PAGE_PROOF,
  POST_PROOF,
  STORY_PROOF,
  STRIP_SLUGS,
  type ProofCopy,
} from "@/content/customer-stories/proof";
import { getStoryBySlug } from "@/lib/customer-stories";
import { getAllPosts } from "@/lib/blog";

/** Every quote text inside a story, wherever it sits. */
function quotes(node: unknown): string[] {
  if (!node || typeof node !== "object") return [];
  return Object.entries(node).flatMap(([key, value]) =>
    key === "quote" && value && typeof value === "object" && "text" in value
      ? [String(value.text)]
      : quotes(value)
  );
}

function strings(node: unknown): string[] {
  if (typeof node === "string") return [node];
  return node && typeof node === "object" ? Object.values(node).flatMap(strings) : [];
}

const entries: [string, string, Record<"he" | "en", ProofCopy>][] = [
  ...Object.entries(STORY_PROOF).map(([slug, copy]) => [`story ${slug}`, slug, copy] as [string, string, typeof copy]),
  ...Object.entries(PAGE_PROOF).map(
    ([name, copy]) => [`page ${name}`, copy.slug, copy] as [string, string, Record<"he" | "en", ProofCopy>]
  ),
];

describe("customer proof says only what the published story says", () => {
  for (const locale of ["he", "en"] as const) {
    it.each(entries)(`${locale}: %s`, (_name, slug, copy) => {
      const story = getStoryBySlug(locale, slug);
      expect(story, `${slug} is published`).toBeDefined();
      const { quote, figure } = copy[locale];
      expect(quotes(story).some((text) => text.includes(quote)), `not a quote in ${slug}: ${quote}`).toBe(true);
      if (figure) {
        expect(strings(story).some((text) => text.includes(figure.evidence)), figure.evidence).toBe(true);
      }
    });
  }
});

describe("customer proof placements", () => {
  it("the home page strip names published company stories with a portrait", () => {
    for (const locale of ["he", "en"] as const) {
      for (const slug of STRIP_SLUGS) {
        const story = getStoryBySlug(locale, slug);
        expect(story?.image, `${locale} ${slug}`).toBeDefined();
        expect(story?.customerCompany, `${locale} ${slug}`).toBeTruthy();
      }
    }
  });

  it("names only posts that exist", () => {
    const slugs = [...getAllPosts("he"), ...getAllPosts("en")].map((p) => p.slug);
    expect(Object.keys(POST_PROOF).filter((slug) => !slugs.includes(slug))).toEqual([]);
  });

  it("household-management has no business quote", () => {
    expect(KEYWORD_PAGE_PROOF).not.toHaveProperty("household-management");
  });
});
