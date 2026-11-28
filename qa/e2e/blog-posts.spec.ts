import { test, expect } from "@playwright/test";
import { isRealConsoleError } from "./routes";

// One blog post in each language, reached the way a reader reaches it.
//
// The public-pages sweep (marketing.spec.ts) leaves /blog/[slug] out on
// purpose: it needs a real slug. This file does not hardcode one. It opens
// the blog list and follows the first post the list links to, so a post
// renamed or removed next month changes nothing here, and a list that
// links to a broken post turns this red.
//
// The post is reached by following a link, so the bracketed route never
// appears in this file as an address:
// @covers page:/[locale]/blog/[slug]

for (const locale of ["he", "en"] as const) {
  test(`/${locale}: the first post the blog list links to renders without faults`, async ({ page }) => {
    const errors: string[] = [];
    page.on("console", (m) => {
      if (m.type() === "error" && isRealConsoleError(m.text())) errors.push(m.text());
    });
    page.on("pageerror", (e) => errors.push(String(e)));

    await page.goto(`/${locale}/blog`, { waitUntil: "domcontentloaded" });
    const prefix = `/${locale}/blog/`;
    const hrefs = await page.locator(`a[href^="${prefix}"]`).evaluateAll((els) => els.map((el) => el.getAttribute("href") ?? ""));
    // A post's own address: one segment after /blog/, not a category or a page of the list.
    const post = hrefs.map((h) => h.split(/[?#]/)[0]).find((h) => /^\/(he|en)\/blog\/[^/]+$/.test(h));
    expect(post, `the /${locale}/blog list links to no post`).toBeTruthy();

    const response = await page.goto(post!, { waitUntil: "domcontentloaded" });
    expect(response?.status(), `${post} HTTP status`).toBe(200);
    await expect(page.locator("h1").first()).toBeVisible();
    await expect(page.locator("article, main").first()).toContainText(/\S/);
    expect(errors, `${post} console errors`).toEqual([]);
  });
}
