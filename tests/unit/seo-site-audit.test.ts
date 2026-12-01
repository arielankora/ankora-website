import { describe, expect, it } from "vitest";
import { parsePage, parseSitemap, robotsAccess, visibleText } from "../../scripts/seo/site-audit.mjs";

const page = (head: string, body: string) => `<!doctype html><html lang="he"><head>${head}</head><body>${body}</body></html>`;

const goodHead = [
  "<title>ניהול תפעול אישי למנהלים ובעלי עסקים | אנקורה</title>",
  '<meta name="description" content="אנקורה מנהלת את התפעול האישי של מנהלים ובעלי עסקים: יומן, מיילים, ספקים ובירוקרטיה, עם צוות קבוע ושקיפות מלאה.">',
  '<link rel="canonical" href="https://www.ankora.co.il/he">',
  '<link rel="alternate" hreflang="he" href="https://www.ankora.co.il/he">',
  '<link rel="alternate" hreflang="en" href="https://www.ankora.co.il/en">',
  '<link rel="alternate" hreflang="x-default" href="https://www.ankora.co.il/he">',
  '<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Organization","founder":{"@type":"Person"}},{"@type":["WebSite"]}]}</script>',
].join("");

describe("site-audit parsePage", () => {
  it("reads title, description, canonical, hreflang, h1 and JSON-LD types", () => {
    const words = Array.from({ length: 320 }, (_, i) => `מילה${i}`).join(" ");
    const r = parsePage(page(goodHead, `<h1>כותרת</h1><p>${words}</p><img src="/_next/image?url=x" alt="תיאור">`), "https://www.ankora.co.il/he");
    expect(r.titleLength).toBe(r.title?.length);
    expect(r.canonical).toBe("https://www.ankora.co.il/he");
    expect(Object.keys(r.hreflang).sort()).toEqual(["en", "he", "x-default"]);
    expect(r.h1).toEqual(["כותרת"]);
    expect(r.jsonLd.types).toEqual(["Organization", "Person", "WebSite"]);
    expect(r.words).toBeGreaterThanOrEqual(320);
    expect(r.images).toEqual({ total: 1, missingAlt: 0, emptyAlt: 0, notOptimized: 0 });
    expect(r.issues).toEqual([]);
  });

  it("flags what a crawler would trip on", () => {
    const head = '<title>קצר</title><link rel="canonical" href="https://www.ankora.co.il/he/other"><meta name="robots" content="noindex">';
    const r = parsePage(page(head, '<h1>א</h1><h1>ב</h1><img src="/hero.jpg"><script>var hidden = "a b c d e"</script>'), "https://www.ankora.co.il/he/x");
    const kinds = r.issues.join(" | ");
    expect(kinds).toContain("title: 3 chars");
    expect(kinds).toContain("description: missing");
    expect(kinds).toContain("canonical: points to https://www.ankora.co.il/he/other");
    expect(kinds).toContain("hreflang: no he");
    expect(kinds).toContain("h1: 2 found");
    expect(kinds).toContain("json-ld: none");
    expect(kinds).toContain("img: 1 without alt");
    expect(kinds).toContain("img: 1 not served through next/image");
    expect(kinds).toContain("robots meta: noindex");
  });

  it("does not count script text as words", () => {
    expect(visibleText("<body><script>alpha beta</script><p>gamma</p></body>")).toBe("gamma");
  });
});

describe("site-audit sitemap and robots", () => {
  it("lists sitemap locations", () => {
    expect(parseSitemap("<urlset><url><loc> https://a.co/he </loc></url><url><loc>https://a.co/en?x=1&amp;y=2</loc></url></urlset>")).toEqual([
      "https://a.co/he",
      "https://a.co/en?x=1&y=2",
    ]);
  });

  it("resolves AI crawler access from the most specific group", () => {
    const txt = "User-agent: *\nAllow: /\nDisallow: /app/\n\nUser-agent: GPTBot\nDisallow: /\n\nSitemap: https://a.co/sitemap.xml\n";
    const r = robotsAccess(txt, ["GPTBot", "ClaudeBot"]);
    expect(r.bots).toEqual({ GPTBot: "blocked", ClaudeBot: "allowed (via *)" });
    expect(r.sitemaps).toEqual(["https://a.co/sitemap.xml"]);
  });
});
