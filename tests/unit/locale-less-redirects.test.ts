import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import nextConfig from "../../next.config.mjs";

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

  it("never touches the product app, the API or locale paths", async () => {
    const redirects = (await nextConfig.redirects!()) as Redirect[];
    for (const r of redirects) {
      expect(r.source.startsWith("/app")).toBe(false);
      expect(r.source.startsWith("/api")).toBe(false);
      expect(r.source === "/admin" || r.source.startsWith("/admin/")).toBe(false);
    }
  });
});
