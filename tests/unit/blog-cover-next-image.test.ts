import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// The blog post cover goes through next/image (like the blog index cards), so
// it is served resized and in a modern format. A raw <img> was flagged by the
// weekly SEO site audit on every blog post.
describe("blog post cover image", () => {
  const src = readFileSync(join(process.cwd(), "app/[locale]/blog/[slug]/page.tsx"), "utf8");

  it("uses next/image", () => {
    expect(src).toContain('import Image from "next/image"');
    expect(src).toMatch(/<Image\s[^>]*src=\{post\.coverImage\}/);
  });

  it("does not render a raw img element", () => {
    expect(src).not.toMatch(/<img[\s>]/);
  });
});
