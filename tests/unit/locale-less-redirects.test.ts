import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createRequire } from "node:module";
import nextConfig from "../../next.config.mjs";

// The matcher Next uses for redirects. It ships without type declarations,
// so it is loaded through require with the one signature the test needs.
const { pathToRegexp } = createRequire(import.meta.url)("next/dist/compiled/path-to-regexp") as {
  pathToRegexp: (path: string, keys: unknown[], options: object) => RegExp;
};

// A bare marketing path (/technology) used to fall through to app/[locale] and
// return 404, and Google had indexed four of them. Every public page folder now
// redirects from its bare path to the Hebrew page.

type Redirect = { source: string; destination: string; statusCode?: number };

describe("locale-less marketing redirects", () => {
  it("redirects every public page folder to its Hebrew page", async () => {
    const redirects = (await nextConfig.redirects!()) as Redirect[];
    const pages = fs
      .readdirSync(path.join(process.cwd(), "app", "[locale]"), { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith("[") && d.name !== "admin")
      .map((d) => d.name);

    expect(pages).toContain("technology");
    for (const page of pages) {
      const r = redirects.find((x) => x.source === `/${page}`);
      expect(r, page).toBeDefined();
      expect(r!.destination).toBe(`/he/${page}`);
      expect(r!.statusCode).toBe(301);
    }
  });

  it("redirects pages under a folder but leaves files in public/ alone", async () => {
    // Regression: /blog/:rest* also caught public/blog/*.png, so every
    // blog image redirected to /he/blog/... and returned 404 (7.12.2026).
    const redirects = (await nextConfig.redirects!()) as Redirect[];
    const nested = redirects.find((x) => x.source.startsWith("/blog/"))!;
    const re = pathToRegexp(nested.source, [], { strict: true, sensitive: false, delimiter: "/" });
    expect(re.test("/blog/we-need-ankora")).toBe(true);
    expect(re.test("/blog/a/b")).toBe(true);
    expect(re.test("/blog/esta-1787158840831.jpg")).toBe(false);
    expect(re.test("/blog/we-need-ankora-1796110022422.png")).toBe(false);
  });

  it("never touches the product app, the API or locale paths", async () => {
    const redirects = (await nextConfig.redirects!()) as Redirect[];
    for (const r of redirects) {
      expect(r.source.startsWith("/app")).toBe(false);
      expect(r.source.startsWith("/api")).toBe(false);
      expect(r.source === "/admin" || r.source.startsWith("/admin/")).toBe(false);
    }
  });
});
