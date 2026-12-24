import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { keywordPagesHe } from "@/content/keyword-pages/he";
import { keywordPagesEn } from "@/content/keyword-pages/en";

// The Hebrew-only search-term pages (content/keyword-pages). They are static copy, so
// what can break is the copy itself: a link to a page that does not exist, a search
// snippet Google cuts off, an empty FAQ (the FAQPage schema would be empty), or a dash
// the site's writing rules forbid.

const ROOT = process.cwd();
const routeExists = (href: string) =>
  fs.existsSync(path.join(ROOT, "app", "[locale]", ...href.split("/").filter(Boolean), "page.tsx"));

const pages = Object.values(keywordPagesHe);
const enPages = Object.values(keywordPagesEn).filter((p) => p !== undefined);

describe("keyword pages", () => {
  it.each(pages.map((p) => [p.slug, p] as const))("%s has a route, a FAQ and a usable snippet", (slug, p) => {
    expect(p.slug).toBe(slug);
    expect(routeExists(`/${slug}`)).toBe(true);
    expect(p.faq.length).toBeGreaterThan(0);
    expect(p.metaDescription.length).toBeLessThanOrEqual(160);
    expect(p.metaTitle.endsWith("| Ankora")).toBe(true);
  });

  it.each(pages.map((p) => [p.slug, p] as const))("%s links only to pages that exist", (_slug, p) => {
    const hrefs = [
      ...p.related.map((r) => r.href),
      ...p.sections.flatMap((s) => (s.link ? [s.link.href] : [])),
    ];
    for (const href of hrefs) expect(routeExists(href), href).toBe(true);
    expect(p.enFallback.startsWith("/en/")).toBe(true);
    expect(routeExists(p.enFallback.slice("/en".length))).toBe(true);
  });

  it.each(enPages.map((p) => [p.slug, p] as const))("English %s matches a Hebrew page and links only to pages that exist", (slug, p) => {
    expect(p.slug).toBe(slug);
    expect(keywordPagesHe[slug]).toBeDefined();
    expect(p.faq.length).toBeGreaterThan(0);
    expect(p.metaDescription.length).toBeLessThanOrEqual(160);
    expect(p.metaTitle.endsWith("| Ankora")).toBe(true);
    const hrefs = [
      ...p.related.map((r) => r.href),
      ...p.sections.flatMap((s) => (s.link ? [s.link.href] : [])),
    ];
    for (const href of hrefs) expect(routeExists(href), href).toBe(true);
  });

  it("uses no em-dash or en-dash anywhere", () => {
    const text = JSON.stringify(keywordPagesHe) + JSON.stringify(keywordPagesEn);
    expect(text).not.toMatch(/[–—]/);
  });
});
