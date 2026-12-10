// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { keywordPagesHe } from "@/content/keyword-pages/he";

// 10.12.2026: Google Search Console reported /en/personal-secretary,
// /en/virtual-secretary and /en/household-management under "Page with
// redirect". They came from the language toggle on the Hebrew-only
// search-term pages, which swapped the locale segment and linked a URL
// that only redirects. The toggle now links the redirect's target.

let pathname = "/he";
vi.mock("next/navigation", () => ({ usePathname: () => pathname }));

import { LanguageToggle } from "@/components/layout/LanguageToggle";

const pairs = Object.fromEntries(
  Object.values(keywordPagesHe).map((p) => [`he/${p.slug}`, p.enFallback])
);

afterEach(cleanup);

describe("LanguageToggle on pages that exist in one language", () => {
  for (const page of Object.values(keywordPagesHe)) {
    it(`links /he/${page.slug} straight to ${page.enFallback}`, () => {
      pathname = `/he/${page.slug}`;
      render(<LanguageToggle locale="he" pagePairs={pairs} />);
      expect(screen.getByText("EN").getAttribute("href")).toBe(page.enFallback);
    });
  }

  it("still swaps the locale on a page that exists in both languages", () => {
    pathname = "/he/pricing";
    render(<LanguageToggle locale="he" pagePairs={pairs} />);
    expect(screen.getByText("EN").getAttribute("href")).toBe("/en/pricing");
  });
});
