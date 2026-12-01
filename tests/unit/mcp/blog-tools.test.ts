import { beforeEach, describe, expect, it, vi } from "vitest";
import matter from "gray-matter";
import { createFakeAudit, createFakeRepo, createFakeTickets, FAKE_PNG, TINY_PNG, validPost } from "@/tests/helpers/blog-fakes";

// The blog tools on the Ankora MCP (lib/mcp/blog-tools.ts, 28.11.2026).
//
// lib/app-domain/blog-posts.ts and blog-images.ts run for real here, on an
// in-memory repository (tests/helpers/blog-fakes.ts), so each test sees
// exactly what was committed, in how many commits, and what was audited.
// What is held:
//
//   1. Only a person on BLOG_WRITERS can use the tools, at their level: a
//      draft-level writer cannot publish or touch a published post.
//   2. Saving never publishes, refuses on any style-guide error, and takes
//      the author from the connection, never from an argument.
//   3. A pair is one commit, each post naming the other in translationOf.
//   4. An idempotencyKey makes a retry write nothing.
//   5. An update right after a create finds the post (the build lags; the
//      branch does not), instead of 404.

const fake = vi.hoisted(() => ({ repo: null as never as ReturnType<typeof createFakeRepo>, audit: null as never as ReturnType<typeof createFakeAudit>, tickets: null as never as ReturnType<typeof createFakeTickets> }));
const auth = vi.hoisted(() => ({ actorFromAuthInfo: vi.fn() }));
const limits = vi.hoisted(() => ({ allowed: true }));

vi.mock("@/lib/github", () => ({
  isGithubConfigured: (...a: unknown[]) => (fake.repo.github.isGithubConfigured as (...x: unknown[]) => unknown)(...a),
  githubBranch: (...a: unknown[]) => (fake.repo.github.githubBranch as (...x: unknown[]) => unknown)(...a),
  getFile: (...a: unknown[]) => (fake.repo.github.getFile as (...x: unknown[]) => unknown)(...a),
  listFolder: (...a: unknown[]) => (fake.repo.github.listFolder as (...x: unknown[]) => unknown)(...a),
  commitFiles: (...a: unknown[]) => (fake.repo.github.commitFiles as (...x: unknown[]) => unknown)(...a),
  lastCommitFor: (...a: unknown[]) => (fake.repo.github.lastCommitFor as (...x: unknown[]) => unknown)(...a),
  filesChangedSince: (...a: unknown[]) => (fake.repo.github.filesChangedSince as (...x: unknown[]) => unknown)(...a),
  commitState: (...a: unknown[]) => (fake.repo.github.commitState as (...x: unknown[]) => unknown)(...a),
  putFile: (...a: unknown[]) => (fake.repo.github.putFile as (...x: unknown[]) => unknown)(...a),
  getFileSha: (...a: unknown[]) => (fake.repo.github.getFileSha as (...x: unknown[]) => unknown)(...a),
  deleteFile: (...a: unknown[]) => (fake.repo.github.deleteFile as (...x: unknown[]) => unknown)(...a),
}));
vi.mock("@/lib/app-auth/audit", () => ({ recordAudit: (p: never) => fake.audit.recordAudit(p) }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    auditEvent: { findMany: (q: never) => fake.audit.findMany(q) },
    mcpFileTicket: {
      create: (q: never) => fake.tickets.mcpFileTicket.create(q),
      findUnique: (q: never) => fake.tickets.mcpFileTicket.findUnique(q),
      updateMany: (q: never) => fake.tickets.mcpFileTicket.updateMany(q),
      update: (q: never) => fake.tickets.mcpFileTicket.update(q),
    },
  },
}));
vi.mock("@/lib/mcp/auth", () => auth);
vi.mock("@/lib/adminAuth", () => ({ isRequestAuthorized: vi.fn(async () => false) }));
vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: vi.fn(async () => (limits.allowed ? { allowed: true, retryAfterSeconds: 0 } : { allowed: false, retryAfterSeconds: 300 })),
  rateLimitResponse: vi.fn(async () => null),
  clientIpFrom: () => "127.0.0.1",
}));
vi.mock("@/lib/email-templates", () => ({ appBaseUrl: () => "https://www.ankora.co.il" }));
vi.mock("@/lib/app-domain/employee-lifecycle", () => ({ resolveInternalClient: vi.fn(async () => ({ id: "c-internal", name: "Ankora פנימי" })) }));

import { registerBlogTools, BLOG_TOOL_NAMES } from "@/lib/mcp/blog-tools";
import { TOOL_ANNOTATIONS } from "@/lib/mcp/annotations";

type Handler = (args: unknown, ctx: unknown) => Promise<{ content: { type: string; text: string }[]; isError?: boolean }>;
const tools = new Map<string, { config: Record<string, unknown>; handler: Handler }>();
registerBlogTools({ registerTool: (name: string, config: Record<string, unknown>, handler: Handler) => void tools.set(name, { config, handler }) } as never);

const ARIEL = { id: "u-ariel", email: "ariel@ankora.co.il", role: "ADMIN", status: "ACTIVE", tokenVersion: 0 };
const HADAS = { id: "u-hadas", email: "hadas@ankora.co.il", role: "ANKORA_EMPLOYEE", status: "ACTIVE", tokenVersion: 0 };
const SHIRA = { id: "u-shira", email: "shira@ankora.co.il", role: "ADMIN", status: "ACTIVE", tokenVersion: 0 };
const CTX = { http: { authInfo: { token: "verified" } } };

async function call(name: string, args: unknown) {
  const r = await tools.get(name)!.handler(args, CTX);
  const text = r.content[0].text;
  let json: Record<string, any> | null = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* prose */
  }
  return { isError: !!r.isError, text, json: json as Record<string, any> };
}
const as = (actor: object) => auth.actorFromAuthInfo.mockReturnValue(actor);

const HE = "cold-email-micro-campaigns";
const EN = "cold-email-micro-campaigns-en";
const pairArgs = (extra: object = {}) => ({ he: validPost("he", HE), en: validPost("en", EN), ...extra });
const fileOf = (locale: string, slug: string) => fake.repo.files.get(`content/blog/${locale}/${slug}.mdx`);
const front = (locale: string, slug: string) => matter(fileOf(locale, slug)!).data;

beforeEach(() => {
  fake.repo = createFakeRepo();
  fake.audit = createFakeAudit();
  fake.tickets = createFakeTickets();
  limits.allowed = true;
  vi.stubEnv("BLOG_WRITERS", "ariel@ankora.co.il:ariel:publish,hadas@ankora.co.il:hadas:draft");
  as(ARIEL);
});

describe("registration", () => {
  it("registers the ten blog tools, each with its annotations", () => {
    expect([...tools.keys()].sort()).toEqual([...BLOG_TOOL_NAMES].sort());
    for (const [name, { config }] of tools) expect(config.annotations, name).toEqual(TOOL_ANNOTATIONS[name as keyof typeof TOOL_ANNOTATIONS]);
  });

  it("marks publishing and unpublishing destructive, and no write idempotent", () => {
    expect(TOOL_ANNOTATIONS.blog_publish.destructiveHint).toBe(true);
    expect(TOOL_ANNOTATIONS.blog_unpublish.destructiveHint).toBe(true);
    for (const n of ["blog_save_post", "blog_save_post_pair", "blog_start_image_upload", "blog_upload_image", "blog_publish", "blog_unpublish"] as const) {
      expect(TOOL_ANNOTATIONS[n].idempotentHint, n).toBe(false);
      expect(TOOL_ANNOTATIONS[n].readOnlyHint, n).toBe(false);
    }
  });
});

describe("access", () => {
  it("refuses an Ankora user who is not on BLOG_WRITERS, in Ankora's words, and writes nothing", async () => {
    as(SHIRA);
    for (const name of BLOG_TOOL_NAMES) {
      const r = await call(name, { locale: "he", slug: HE, ...pairArgs(), confirm: true, contentType: "png", contentBase64: TINY_PNG.toString("base64") });
      expect(r.isError, name).toBe(true);
      expect(r.text, name).toContain("You do not have blog access in Ankora");
      expect(r.text, name).not.toContain("unexpected");
    }
    expect(fake.repo.commits).toEqual([]);
  });

  it("refuses everyone when BLOG_WRITERS is unset", async () => {
    vi.stubEnv("BLOG_WRITERS", "");
    expect((await call("blog_list_posts", {})).text).toContain("You do not have blog access");
  });

  it("does not let a draft-level writer publish or unpublish", async () => {
    await call("blog_save_post_pair", pairArgs());
    as(HADAS);
    for (const name of ["blog_publish", "blog_unpublish"]) {
      const r = await call(name, { locale: "he", slug: HE, pair: true, confirm: true });
      expect(r.isError).toBe(true);
      expect(r.text).toContain("your blog level is draft");
    }
    expect(front("he", HE).draft).toBe(true);
    expect(fake.repo.commits).toHaveLength(1);
  });

  it("does not let a draft-level writer change a published post", async () => {
    await call("blog_save_post_pair", pairArgs());
    await call("blog_publish", { locale: "he", slug: HE, pair: true, confirm: true });
    const before = fileOf("he", HE);
    as(HADAS);
    const r = await call("blog_save_post", { locale: "he", post: { ...validPost("he", HE), title: "כותרת אחרת לגמרי לפוסט" } });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("is published, and your blog level (draft) cannot change a published post");
    expect(fileOf("he", HE)).toBe(before);
  });

  it("lets a draft-level writer save and update drafts, with their own name", async () => {
    as(HADAS);
    const r = await call("blog_save_post_pair", pairArgs());
    expect(r.isError).toBe(false);
    expect(front("he", HE).author).toBe("הדס וינוגורה");
    expect(front("en", EN).author).toBe("Hadas Vinogura");
  });

  it("stops a writer who writes too much in a short time", async () => {
    limits.allowed = false;
    const r = await call("blog_save_post_pair", pairArgs());
    expect(r.text).toContain("too many blog writes");
    expect(fake.repo.commits).toEqual([]);
  });
});

describe("blog_save_post_pair", () => {
  it("saves both languages as drafts in ONE commit, naming each other in translationOf", async () => {
    const r = await call("blog_save_post_pair", pairArgs());
    expect(r.isError).toBe(false);
    expect(fake.repo.commits).toHaveLength(1);
    expect(fake.repo.commits[0].files.map((f) => f.path).sort()).toEqual([`content/blog/en/${EN}.mdx`, `content/blog/he/${HE}.mdx`]);
    expect(front("he", HE)).toMatchObject({ draft: true, translationOf: EN, author: "אריאל אוטניק" });
    expect(front("en", EN)).toMatchObject({ draft: true, translationOf: HE, author: "Ariel Utnik" });
    expect(r.json.posts.map((p: { adminUrl: string }) => p.adminUrl)).toEqual([
      `https://www.ankora.co.il/he/admin/posts/edit?locale=he&slug=${HE}`,
      `https://www.ankora.co.il/he/admin/posts/edit?locale=en&slug=${EN}`,
    ]);
  });

  it("ignores an author passed in the arguments", async () => {
    await call("blog_save_post_pair", { he: { ...validPost("he", HE), author: "Someone Else" }, en: validPost("en", EN) });
    expect(front("he", HE).author).toBe("אריאל אוטניק");
  });

  it("refuses the whole pair on any style-guide error, listing them, and writes nothing", async () => {
    const r = await call("blog_save_post_pair", { he: { ...validPost("he", HE), excerpt: "א".repeat(160) }, en: { ...validPost("en", EN), title: "Wow \u2014 great" } });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("he.excerpt: 160 characters, the limit is 155");
    expect(r.text).toContain("en.*: em dash or en dash");
    expect(r.text).not.toContain("unexpected");
    expect(fake.repo.commits).toEqual([]);
  });

  it("writes an audit entry per post: who, which post, title, draft flag, commit", async () => {
    await call("blog_save_post_pair", pairArgs());
    expect(fake.audit.rows.map((r) => [r.action, r.entityId])).toEqual([
      ["blog_post.save", `he/${HE}`],
      ["blog_post.save", `en/${EN}`],
    ]);
    expect(fake.audit.rows[0]).toMatchObject({ actorId: ARIEL.id, after: { person: "ariel", draft: true, commit: fake.repo.commits[0].sha } });
  });

  it("returns the same result and writes nothing for the same idempotencyKey", async () => {
    const first = await call("blog_save_post_pair", pairArgs({ idempotencyKey: "cold-email-2026-11-28" }));
    const second = await call("blog_save_post_pair", pairArgs({ idempotencyKey: "cold-email-2026-11-28" }));
    expect(fake.repo.commits).toHaveLength(1);
    expect(second.json.replayed).toBe(true);
    expect(second.json.posts).toEqual(first.json.posts);
    expect(fake.repo.files.size).toBe(2);
  });

  it("refuses a key reused for a different post", async () => {
    await call("blog_save_post_pair", pairArgs({ idempotencyKey: "cold-email-2026-11-28" }));
    const r = await call("blog_save_post", { locale: "he", post: validPost("he", "another-post-entirely"), idempotencyKey: "cold-email-2026-11-28" });
    expect(r.text).toContain("was already used today");
    expect(fake.repo.commits).toHaveLength(1);
  });

  it("commits nothing when the same content is saved again", async () => {
    await call("blog_save_post_pair", pairArgs());
    const again = await call("blog_save_post_pair", pairArgs());
    expect(fake.repo.commits).toHaveLength(1);
    expect(again.json.commit).toBeNull();
  });
});

describe("blog_save_post", () => {
  it("creates a draft, and an update right after finds it (no 404 while the deploy runs)", async () => {
    const created = await call("blog_save_post", { locale: "en", post: validPost("en", EN) });
    expect(created.json.posts[0]).toMatchObject({ created: true, draft: true });
    // This build has never seen the post: only the branch has it.
    const updated = await call("blog_save_post", { locale: "en", post: { ...validPost("en", EN), title: "A better title for the post" } });
    expect(updated.isError).toBe(false);
    expect(updated.json.posts[0]).toMatchObject({ created: false, changed: true, draft: true });
    expect(front("en", EN).title).toBe("A better title for the post");
    expect(fake.repo.commits).toHaveLength(2);
  });

  it("keeps translationOf and the cover when an update leaves them out", async () => {
    await call("blog_save_post_pair", { he: { ...validPost("he", HE), coverImage: `/blog/${HE}-1764300000000.png` }, en: validPost("en", EN) });
    await call("blog_save_post", { locale: "he", post: { ...validPost("he", HE), title: "כותרת חדשה ומדויקת יותר" } });
    expect(front("he", HE)).toMatchObject({ translationOf: EN, coverImage: `/blog/${HE}-1764300000000.png` });
  });

  it("refuses a long title without seoTitle, in the style guide's words, and writes nothing", async () => {
    const r = await call("blog_save_post", { locale: "en", post: { ...validPost("en", EN), title: "A title that is far too long to fit in a search result" } });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("en.seoTitle: missing");
    expect(r.text).not.toMatch(/unexpected/i);
    expect(fake.repo.commits).toEqual([]);
  });

  it("sets seoTitle, keeps it when an update or a publish leaves it out, and removes it on null", async () => {
    await call("blog_save_post", { locale: "en", post: { ...validPost("en", EN), seoTitle: "Short title for search" } });
    expect(front("en", EN).seoTitle).toBe("Short title for search");
    await call("blog_save_post", { locale: "en", post: { ...validPost("en", EN), title: "A better title for the post" } });
    expect(front("en", EN)).toMatchObject({ title: "A better title for the post", seoTitle: "Short title for search" });
    await call("blog_publish", { locale: "en", slug: EN, confirm: true });
    expect(front("en", EN)).toMatchObject({ draft: false, seoTitle: "Short title for search" });
    const got = await call("blog_get_post", { locale: "en", slug: EN });
    expect(got.json.seoTitle).toBe("Short title for search");
    expect(got.json.fieldNotes.seoTitle).toBeTruthy();
    await call("blog_save_post", { locale: "en", post: { ...validPost("en", EN), title: "A better title for the post", seoTitle: null } });
    expect("seoTitle" in front("en", EN)).toBe(false);
  });

  it("keeps a published post published when a publish-level writer corrects it", async () => {
    await call("blog_save_post_pair", pairArgs());
    await call("blog_publish", { locale: "he", slug: HE, pair: true, confirm: true });
    const r = await call("blog_save_post", { locale: "en", post: { ...validPost("en", EN), title: "A corrected title for the post" } });
    expect(r.json.posts[0].draft).toBe(false);
    expect(front("en", EN).draft).toBe(false);
  });

  it("refuses a cover that is not an uploaded blog image path", async () => {
    for (const coverImage of ["https://evil.example/x.png", "/blog/../../etc/passwd", "/blog/x.svg"]) {
      const r = await call("blog_save_post", { locale: "en", post: { ...validPost("en", EN), coverImage } });
      expect(r.isError, coverImage).toBe(true);
      expect(r.text).toContain("coverImage must be the path");
    }
    expect(fake.repo.commits).toEqual([]);
  });
});

describe("blog_publish and blog_unpublish", () => {
  it("publishes a pair in one commit and returns at once with live: false and how to wait", async () => {
    await call("blog_save_post_pair", pairArgs());
    const r = await call("blog_publish", { locale: "en", slug: EN, pair: true, confirm: true });
    expect(r.isError).toBe(false);
    expect(fake.repo.commits).toHaveLength(2);
    expect(fake.repo.commits[1].files).toHaveLength(2);
    expect(front("he", HE).draft).toBe(false);
    expect(front("en", EN).draft).toBe(false);
    expect(r.json.live).toBe(false);
    expect(r.json.next).toContain("blog_status with waitSeconds");
    expect(r.json.posts.map((p: { publicUrl: string }) => p.publicUrl)).toEqual([`https://www.ankora.co.il/he/blog/${HE}`, `https://www.ankora.co.il/en/blog/${EN}`]);
    expect(fake.audit.rows.filter((a) => a.action === "blog_post.publish")).toHaveLength(2);
  });

  it("publishes one language when pair is left out", async () => {
    await call("blog_save_post_pair", pairArgs());
    await call("blog_publish", { locale: "en", slug: EN, confirm: true });
    expect(front("en", EN).draft).toBe(false);
    expect(front("he", HE).draft).toBe(true);
  });

  it("needs confirm: true", async () => {
    await call("blog_save_post_pair", pairArgs());
    const r = await call("blog_publish", { locale: "he", slug: HE, pair: true, confirm: false });
    expect(r.isError).toBe(true);
    expect(front("he", HE).draft).toBe(true);
  });

  it("says plainly when the post does not exist", async () => {
    const r = await call("blog_publish", { locale: "he", slug: "no-such-post-here", confirm: true });
    expect(r.text).toContain("there is no he/no-such-post-here post");
  });

  it("unpublishes back to a draft without deleting anything", async () => {
    await call("blog_save_post_pair", pairArgs());
    await call("blog_publish", { locale: "he", slug: HE, pair: true, confirm: true });
    await call("blog_unpublish", { locale: "he", slug: HE, pair: true, confirm: true });
    expect(front("he", HE).draft).toBe(true);
    expect(front("en", EN).draft).toBe(true);
    expect(fake.repo.files.size).toBe(2);
  });
});

describe("blog_upload_image (inline)", () => {
  it("stores a real PNG under /blog/<slug>-<ts>.png", async () => {
    const r = await call("blog_upload_image", { slug: HE, locale: "he", contentBase64: TINY_PNG.toString("base64") });
    expect(r.isError).toBe(false);
    expect(r.json.path).toMatch(new RegExp(`^/blog/${HE}-\\d{13}\\.png$`));
    expect(fake.repo.files.has(`public${r.json.path}`)).toBe(true);
    expect(fake.audit.rows.at(-1)).toMatchObject({ action: "blog_image.upload", entityId: `he/${HE}` });
  });

  it("refuses a file that is not an image by its bytes, whatever it is called", async () => {
    const r = await call("blog_upload_image", { slug: HE, locale: "he", contentBase64: FAKE_PNG.toString("base64") });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("not a valid JPEG, PNG or WebP image");
    expect(fake.repo.commits).toEqual([]);
  });

  it("sends anything over 1.5MB to the ticket instead", async () => {
    const big = Buffer.concat([TINY_PNG, Buffer.alloc(1.6 * 1024 * 1024)]);
    const r = await call("blog_upload_image", { slug: HE, locale: "he", contentBase64: big.toString("base64") });
    expect(r.text).toContain("Use blog_start_image_upload");
  });
});

describe("blog_check_post", () => {
  it("returns the CLI's report, and never saves", async () => {
    const r = await call("blog_check_post", { he: { ...validPost("he", HE), excerpt: "א".repeat(156) }, en: validPost("en", EN) });
    expect(r.json.ok).toBe(false);
    expect(r.json.report).toContain("ERROR  he.excerpt: 156 characters, the limit is 155");
    expect(fake.repo.commits).toEqual([]);
  });
});

describe("blog_list_posts and blog_get_post", () => {
  it("list what is on the branch, deployed or not", async () => {
    await call("blog_save_post_pair", pairArgs());
    const list = await call("blog_list_posts", { status: "draft" });
    expect(list.json.posts.map((p: { locale: string; slug: string; live: boolean }) => `${p.locale}/${p.slug}:${p.live}`).sort()).toEqual([`en/${EN}:false`, `he/${HE}:false`]);
    const got = await call("blog_get_post", { locale: "he", slug: HE });
    expect(got.json).toMatchObject({ found: true, draft: true, live: false, translationOf: EN });
    expect(got.json.fieldNotes.live).toBeTruthy();
  });

  it("say not found instead of failing", async () => {
    expect((await call("blog_get_post", { locale: "en", slug: "nothing-here-yet" })).json.found).toBe(false);
  });
});

describe("blog_status", () => {
  it("reports a write that is not deployed yet, and the deploy's state", async () => {
    await call("blog_save_post_pair", pairArgs());
    const deployedBefore = "0000000";
    vi.stubGlobal("fetch", vi.fn(async (url: string) => (String(url).endsWith("/api/health") ? Response.json({ ok: true, commit: deployedBefore }) : new Response("nf", { status: 404 }))));
    try {
      const r = await call("blog_status", { locale: "he", slug: HE, pair: true });
      expect(r.json.ready).toBe(false);
      expect(r.json.posts.map((p: { live: boolean }) => p.live)).toEqual([false, false]);
      expect(r.json.posts[0].deploy).toEqual({ state: "pending", description: "Deployment is building" });
      expect(r.json.languageToggle).toBe(false);
      expect(r.json.next).toContain("waitSeconds");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("reports both live with the language toggle once the site serves the publish commit", async () => {
    await call("blog_save_post_pair", pairArgs());
    await call("blog_publish", { locale: "he", slug: HE, pair: true, confirm: true });
    const deployed = fake.repo.commits.at(-1)!.sha;
    const page = (other: string) => `<html><link rel="alternate" hrefLang="x" href="https://www.ankora.co.il${other}"/></html>`;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const u = String(url);
        if (u.endsWith("/api/health")) return Response.json({ ok: true, commit: deployed.slice(0, 7) });
        if (u.endsWith(`/he/blog/${HE}`)) return new Response(page(`/en/blog/${EN}`));
        if (u.endsWith(`/en/blog/${EN}`)) return new Response(page(`/he/blog/${HE}`));
        return new Response("nf", { status: 404 });
      })
    );
    try {
      const r = await call("blog_status", { locale: "he", slug: HE, pair: true, waitSeconds: 0 });
      expect(r.json.ready).toBe(true);
      expect(r.json.languageToggle).toBe(true);
      expect(r.json.posts.map((p: { live: boolean; publicPage: { status: number } }) => [p.live, p.publicPage.status])).toEqual([
        [true, 200],
        [true, 200],
      ]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
