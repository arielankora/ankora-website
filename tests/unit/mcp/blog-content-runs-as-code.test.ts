import { beforeEach, describe, expect, it, vi } from "vitest";
import matter from "gray-matter";
import { renderToStaticMarkup } from "react-dom/server";
import { MDXRemote } from "next-mdx-remote-client/rsc";
import { createFakeAudit, createFakeRepo, createFakeTickets, validPost } from "@/tests/helpers/blog-fakes";

// QA level 3, 29.11.2026: what a blog post's body becomes on the public page.
//
// app/[locale]/blog/[slug]/page.tsx renders a post's body with
// next-mdx-remote-client's MDXRemote, with no options. That is MDX, not
// Markdown: `{...}` in the body is a JavaScript expression, and an
// `export const` line is a JavaScript statement, both run on the server
// when the page is rendered (at build time, for a published post). They see
// process.env.
//
// The style check that every blog_save_post / blog_save_post_pair runs
// (lib/blog-check.mjs) refuses HTML and JSX tags, but not braces or
// export/import lines. So a body that passes the check and is saved through
// the Ankora MCP can:
//
//   1. print a server environment variable into the public page, and
//   2. with an innocent placeholder like "{name}", throw while rendering,
//      which fails the prerender of the page, and with it the deploy.
//
// Since #663 the body is written by Claude through the MCP, often from
// outside sources, so the text is not only typed by the two writers.
//
// Each case is it.fails: it passes while the gap is open, and flips (and
// must lose `.fails`) once a post that saves cleanly also renders as text.
// Either fix closes it: the check refusing `{`, `}` and import/export lines,
// or the page rendering the body as Markdown (mdxOptions format "md").

const fake = vi.hoisted(() => ({ repo: null as never as ReturnType<typeof createFakeRepo>, audit: null as never as ReturnType<typeof createFakeAudit>, tickets: null as never as ReturnType<typeof createFakeTickets> }));
const auth = vi.hoisted(() => ({ actorFromAuthInfo: vi.fn() }));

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
  checkRateLimit: vi.fn(async () => ({ allowed: true, retryAfterSeconds: 0 })),
  rateLimitResponse: vi.fn(async () => null),
  clientIpFrom: () => "127.0.0.1",
}));
vi.mock("@/lib/email-templates", () => ({ appBaseUrl: () => "https://www.ankora.co.il" }));
vi.mock("@/lib/app-domain/employee-lifecycle", () => ({ resolveInternalClient: vi.fn(async () => ({ id: "c-internal", name: "Ankora פנימי" })) }));

import { registerBlogTools } from "@/lib/mcp/blog-tools";

type Handler = (args: unknown, ctx: unknown) => Promise<{ content: { type: string; text: string }[]; isError?: boolean }>;
const tools = new Map<string, Handler>();
registerBlogTools({ registerTool: (name: string, _config: unknown, handler: Handler) => void tools.set(name, handler) } as never);

const ARIEL = { id: "u-ariel", email: "ariel@ankora.co.il", role: "ADMIN", status: "ACTIVE", tokenVersion: 0 };
const CTX = { http: { authInfo: { token: "verified" } } };
const HE = "cold-email-micro-campaigns";
const EN = "cold-email-micro-campaigns-en";
const PROBE = "qa-probe-value-7d1c";

/// Saves an English body through blog_save_post_pair, as Claude would, and returns what it answered.
async function savePairWithEnglishBody(body: string) {
  const en = validPost("en", EN);
  const r = await tools.get("blog_save_post_pair")!({ he: validPost("he", HE), en: { ...en, content: `${en.content}\n${body}\n` } }, CTX);
  return { isError: !!r.isError, text: r.content[0].text };
}

/// The committed English body, rendered the way the public page renders it.
async function renderCommittedEnglish(): Promise<string> {
  const raw = fake.repo.files.get(`content/blog/en/${EN}.mdx`)!;
  const element = await MDXRemote({ source: matter(raw).content, components: {} });
  return renderToStaticMarkup(element as never);
}

beforeEach(() => {
  fake.repo = createFakeRepo();
  fake.audit = createFakeAudit();
  fake.tickets = createFakeTickets();
  vi.stubEnv("BLOG_WRITERS", "ariel@ankora.co.il:ariel:publish");
  vi.stubEnv("QA_BLOG_PROBE", PROBE);
  auth.actorFromAuthInfo.mockReturnValue(ARIEL);
});

describe("a saved post's body renders as text, not as code", () => {
  it("renders a plain body (the harness itself works)", async () => {
    const saved = await savePairWithEnglishBody("A plain closing line.");
    expect(saved.isError).toBe(false);
    expect(await renderCommittedEnglish()).toContain("A plain closing line.");
  });

  it.fails("does not print a server environment variable written as {process.env.X}", async () => {
    const saved = await savePairWithEnglishBody("Closing line {process.env.QA_BLOG_PROBE}.");
    expect(saved.isError, saved.text).toBe(false);
    expect(await renderCommittedEnglish()).not.toContain(PROBE);
  });

  it.fails("does not run an export line", async () => {
    const saved = await savePairWithEnglishBody("export const probe = process.env.QA_BLOG_PROBE\n\nClosing line {probe}.");
    expect(saved.isError, saved.text).toBe(false);
    expect(await renderCommittedEnglish()).not.toContain(PROBE);
  });

  it.fails("does not throw on a placeholder in braces, which would fail the page's prerender", async () => {
    const saved = await savePairWithEnglishBody("Write {name} where the client's name goes.");
    expect(saved.isError, saved.text).toBe(false);
    await expect(renderCommittedEnglish()).resolves.toContain("{name}");
  });
});
