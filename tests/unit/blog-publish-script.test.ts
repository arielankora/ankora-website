import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { TINY_PNG, validPost } from "@/tests/helpers/blog-fakes";

// tools/blog-agent/publish.mjs, the fallback path since the blog moved to the
// Ankora MCP (28.11.2026). Run for real against a local server standing in
// for www.ankora.co.il, to hold what it sends: the token as a bearer, the
// covers first, the Hebrew post, then the English one naming it, drafts by
// default, and state.json so a second run writes nothing twice.

const SCRIPT = path.resolve(__dirname, "../../tools/blog-agent/publish.mjs");
const TOKEN = "t".repeat(48);
const dirs: string[] = [];

afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

type Seen = { method: string; url: string; auth: string | undefined; body: Record<string, any> };

async function withServer(fn: (base: string, seen: Seen[]) => Promise<void>) {
  const seen: Seen[] = [];
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const body = raw ? JSON.parse(raw) : {};
      seen.push({ method: req.method!, url: req.url!, auth: req.headers.authorization, body });
      res.setHeader("content-type", "application/json");
      if (req.url === "/api/admin/upload-image") return res.end(JSON.stringify({ ok: true, url: `/blog/${body.slug}-1764300000000.png` }));
      res.end(JSON.stringify({ ok: true }));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as { port: number };
  try {
    await fn(`http://127.0.0.1:${port}`, seen);
  } finally {
    server.close();
  }
}

function bundle(): { dir: string; tokenFile: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "blog-bundle-"));
  dirs.push(dir);
  fs.writeFileSync(path.join(dir, "post.json"), JSON.stringify({ he: validPost("he", "cold-email-he"), en: validPost("en", "cold-email-en") }));
  fs.writeFileSync(path.join(dir, "cover-he.png"), TINY_PNG);
  fs.writeFileSync(path.join(dir, "cover-en.png"), TINY_PNG);
  const tokenFile = path.join(dir, ".token");
  fs.writeFileSync(tokenFile, TOKEN, { mode: 0o600 });
  return { dir, tokenFile };
}

function run(dir: string, tokenFile: string, base: string, extra: string[] = []): Promise<{ code: number | null; out: string }> {
  // No proxy for a local server; the script re-runs itself through one otherwise.
  const env = { ...process.env, BLOG_AGENT_TOKEN_FILE: tokenFile, BLOG_AGENT_BASE_URL: base, HTTPS_PROXY: "", https_proxy: "", HTTP_PROXY: "", http_proxy: "" };
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [SCRIPT, dir, ...extra], { env });
    let out = "";
    child.stdout.on("data", (c) => (out += c));
    child.stderr.on("data", (c) => (out += c));
    child.on("close", (code) => resolve({ code, out }));
  });
}

describe("publish.mjs", () => {
  it("uploads both covers and saves the pair as drafts, Hebrew first, paired both ways", async () => {
    await withServer(async (base, seen) => {
      const { dir, tokenFile } = bundle();
      const r = await run(dir, tokenFile, base);
      expect(r.code, r.out).toBe(0);
      expect(seen.map((s) => `${s.method} ${s.url}`)).toEqual([
        "POST /api/admin/upload-image",
        "POST /api/admin/posts",
        "POST /api/admin/upload-image",
        "POST /api/admin/posts",
      ]);
      expect(seen.every((s) => s.auth === `Bearer ${TOKEN}`)).toBe(true);
      expect(seen[1].body).toMatchObject({ locale: "he", slug: "cold-email-he", draft: true, translationOf: "cold-email-en", coverImage: "/blog/cold-email-he-1764300000000.png" });
      expect(seen[3].body).toMatchObject({ locale: "en", slug: "cold-email-en", draft: true, translationOf: "cold-email-he" });
      expect(r.out).not.toContain(TOKEN);
    });
  });

  it("writes nothing twice on a second run: covers are kept, posts are updated", async () => {
    await withServer(async (base, seen) => {
      const { dir, tokenFile } = bundle();
      await run(dir, tokenFile, base);
      seen.length = 0;
      const r = await run(dir, tokenFile, base);
      expect(r.code, r.out).toBe(0);
      expect(seen.map((s) => `${s.method} ${s.url}`)).toEqual(["PUT /api/admin/posts/he/cold-email-he", "PUT /api/admin/posts/en/cold-email-en"]);
    });
  });

  it("asks to publish only with --publish", async () => {
    await withServer(async (base, seen) => {
      const { dir, tokenFile } = bundle();
      await run(dir, tokenFile, base, ["--publish"]);
      expect(seen.filter((s) => s.url === "/api/admin/posts").every((s) => s.body.draft === false)).toBe(true);
    });
  });

  it("stops with a clear message when there is no token file", async () => {
    const { dir } = bundle();
    const r = await run(dir, path.join(dir, "missing-token"), "http://127.0.0.1:9");
    expect(r.code).toBe(2);
    expect(r.out).toContain("No token found");
  });
});
