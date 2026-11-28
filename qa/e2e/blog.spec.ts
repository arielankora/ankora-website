import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import matter from "gray-matter";

// The public blog, post by post: /he/blog/[slug] and /en/blog/[slug]
// (28.11.2026).
//
// The marketing sweep (marketing.spec.ts) renders /he/blog and /en/blog,
// but it cannot reach a post: a dynamic route needs a real slug. Posts are
// now written by Claude through the Ankora MCP (lib/mcp/blog-tools.ts), a
// pair at a time, so what a visitor would see breaking is exactly what this
// checks: every published post renders, carries its schema, links its
// translation both ways (hreflang and the language toggle), and a draft or
// an unknown slug stays a 404.
//
// The list comes from content/blog in this checkout, so a post published
// tomorrow is checked tomorrow with no edit here.

type Post = { locale: "he" | "en"; slug: string; title: string; draft: boolean; translationOf: string | null; coverImage: string | null };

function readPosts(): Post[] {
  const root = path.resolve(__dirname, "../../content/blog");
  const out: Post[] = [];
  for (const locale of ["he", "en"] as const) {
    const dir = path.join(root, locale);
    if (!fs.existsSync(dir)) continue;
    for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".mdx"))) {
      const { data } = matter(fs.readFileSync(path.join(dir, file), "utf8"));
      out.push({
        locale,
        slug: file.replace(/\.mdx$/, ""),
        title: String(data.title ?? ""),
        draft: !!data.draft,
        translationOf: typeof data.translationOf === "string" ? data.translationOf : null,
        coverImage: typeof data.coverImage === "string" ? data.coverImage : null,
      });
    }
  }
  return out;
}

const POSTS = readPosts();
const PUBLISHED = POSTS.filter((p) => !p.draft);
const DRAFTS = POSTS.filter((p) => p.draft);
const other = (l: Post["locale"]) => (l === "he" ? "en" : "he");

/// The same pairing rule as getBlogTranslationPairs (lib/blog.ts): one side
/// naming the other is enough, and both must be published.
function counterpart(p: Post): Post | null {
  const o = other(p.locale);
  const named = p.translationOf ? PUBLISHED.find((q) => q.locale === o && q.slug === p.translationOf) : undefined;
  if (named) return named;
  return PUBLISHED.find((q) => q.locale === o && q.translationOf === p.slug) ?? null;
}

test.describe("/he/blog/[slug] and /en/blog/[slug]", () => {
  test("there are published posts to check", () => {
    expect(PUBLISHED.length).toBeGreaterThan(0);
  });

  for (const post of PUBLISHED) {
    const url = `/${post.locale}/blog/${post.slug}`;

    test(`${url} renders, with its title, schema and cover`, async ({ page }) => {
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(String(e)));
      const res = await page.goto(url, { waitUntil: "domcontentloaded" });
      expect(res?.status(), `${url} status`).toBe(200);
      await expect(page.locator("h1").first()).toHaveText(post.title);
      expect(await page.locator("html").getAttribute("dir")).toBe(post.locale === "he" ? "rtl" : "ltr");

      const schema = await page.locator('script[type="application/ld+json"]').allTextContents();
      expect(schema.some((s) => s.includes('"BlogPosting"')), `${url} has BlogPosting schema`).toBe(true);

      const canonical = await page.locator('link[rel="canonical"]').getAttribute("href");
      expect(canonical, `${url} canonical`).toMatch(new RegExp(`${url}$`));

      if (post.coverImage && post.coverImage.startsWith("/")) {
        const cover = await page.request.get(post.coverImage);
        expect(cover.status(), `${post.coverImage} loads`).toBe(200);
      }
      expect(errors, `${url} page errors`).toEqual([]);
    });

    const pair = counterpart(post);
    if (pair) {
      test(`${url} links its translation both ways`, async ({ page }) => {
        await page.goto(url);
        const target = `/${pair.locale}/blog/${pair.slug}`;
        const alternate = await page.locator(`link[rel="alternate"][hreflang="${pair.locale}"]`).getAttribute("href");
        expect(alternate, `${url} hreflang ${pair.locale}`).toMatch(new RegExp(`${target}$`));

        // The header's language toggle goes to the translated post, not the blog index.
        const toggle = page.locator(`[role="group"][aria-label="Language"] a[hreflang="${pair.locale}"]`).first();
        await expect(toggle).toHaveAttribute("href", target);
        await toggle.click();
        await expect(page).toHaveURL(new RegExp(`${target}$`));
        await expect(page.locator("h1").first()).toHaveText(pair.title);
      });
    }
  }

  for (const draft of DRAFTS) {
    test(`/${draft.locale}/blog/${draft.slug} is a draft and stays off the site`, async ({ page }) => {
      const res = await page.goto(`/${draft.locale}/blog/${draft.slug}`);
      expect(res?.status()).toBe(404);
      const list = await page.request.get(`/${draft.locale}/blog`);
      expect(await list.text()).not.toContain(`/${draft.locale}/blog/${draft.slug}"`);
    });
  }

  test("an unknown slug is a 404, not an error", async ({ page }) => {
    const res = await page.goto("/en/blog/this-post-does-not-exist-anywhere");
    expect(res?.status()).toBe(404);
  });

  for (const locale of ["he", "en"] as const) {
    test(`/${locale}/blog lists every published post of its language`, async ({ page }) => {
      await page.goto(`/${locale}/blog`);
      const hrefs = await page.locator(`a[href^="/${locale}/blog/"]`).evaluateAll((as) => as.map((a) => a.getAttribute("href")));
      for (const p of PUBLISHED.filter((x) => x.locale === locale)) {
        expect(hrefs, `/${locale}/blog links ${p.slug}`).toContain(`/${locale}/blog/${p.slug}`);
      }
    });
  }
});
