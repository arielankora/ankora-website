import { describe, expect, it } from "vitest";
import { cleanFaq, cleanTranslationOf, coverPositionClass, slugify, FAQ_MAX_ITEMS, BLOG_CATEGORY_SLUGS } from "@/lib/blog-shared";
import { BLOG_CATEGORIES } from "@/lib/blog-check.mjs";

// lib/blog-shared.ts (28.11.2026 coverage pass): the pure helpers the admin
// screen, the admin routes and the Ankora MCP's blog tools all lean on.

describe("slugify", () => {
  it("keeps Latin letters and digits, joined by single hyphens", () => {
    expect(slugify("  Is Cold Email Dead? 6 Campaigns!  ")).toBe("is-cold-email-dead-6-campaigns");
    expect(slugify("Ariel's \"notes\"")).toBe("ariels-notes");
  });

  it("falls back to a short ASCII slug for a title with no Latin at all", () => {
    expect(slugify("האימייל הקר מת")).toMatch(/^post-[a-z0-9]+$/);
  });

  it("caps the slug at 80 characters", () => {
    expect(slugify("a".repeat(200)).length).toBe(80);
  });
});

describe("cleanTranslationOf", () => {
  it("accepts a slug and nothing else", () => {
    expect(cleanTranslationOf(" cold-email-he ")).toBe("cold-email-he");
    expect(cleanTranslationOf("../../README")).toBeNull();
    expect(cleanTranslationOf("Cold Email")).toBeNull();
    expect(cleanTranslationOf(42)).toBeNull();
    expect(cleanTranslationOf("a".repeat(121))).toBeNull();
  });
});

describe("cleanFaq", () => {
  it("keeps complete pairs only, trimmed, and at most eight", () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ q: ` q${i} `, a: ` a${i} ` }));
    const out = cleanFaq([{ q: "no answer" }, null, "text", ...many]);
    expect(out).toHaveLength(FAQ_MAX_ITEMS);
    expect(out[0]).toEqual({ q: "q0", a: "a0" });
  });

  it("drops an answer that runs too long instead of cutting it", () => {
    expect(cleanFaq([{ q: "q", a: "x".repeat(1201) }])).toEqual([]);
    expect(cleanFaq("not a list")).toEqual([]);
  });
});

describe("coverPositionClass", () => {
  it("maps the three positions, and anything else to center", () => {
    expect(coverPositionClass("top")).toBe("object-top");
    expect(coverPositionClass("bottom")).toBe("object-bottom");
    expect(coverPositionClass("center")).toBe("object-center");
    expect(coverPositionClass(null)).toBe("object-center");
  });
});

describe("categories", () => {
  it("are the same six for the site and the style-guide check", () => {
    expect([...BLOG_CATEGORIES]).toEqual([...BLOG_CATEGORY_SLUGS]);
  });
});
