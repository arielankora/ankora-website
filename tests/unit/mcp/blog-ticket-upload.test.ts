import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeAudit, createFakeRepo, createFakeTickets, FAKE_PNG, TINY_PNG } from "@/tests/helpers/blog-fakes";

// blog_start_image_upload end to end (28.11.2026): the tool issues a
// one-time address, and the file goes to the real route,
// app/api/mcp/files/[ticket], the way `curl -sS -T cover.png <url>` sends it.
// The route, redeemUploadTicket and blog-images run for real; the database,
// GitHub and the audit log are in memory (tests/helpers/blog-fakes.ts).

const fake = vi.hoisted(() => ({ repo: null as never as ReturnType<typeof createFakeRepo>, audit: null as never as ReturnType<typeof createFakeAudit>, tickets: null as never as ReturnType<typeof createFakeTickets>, owner: null as Record<string, unknown> | null }));
const auth = vi.hoisted(() => ({ actorFromAuthInfo: vi.fn() }));

vi.mock("@/lib/github", () => ({
  isGithubConfigured: () => true,
  commitFiles: (...a: unknown[]) => (fake.repo.github.commitFiles as (...x: unknown[]) => unknown)(...a),
  getFile: (...a: unknown[]) => (fake.repo.github.getFile as (...x: unknown[]) => unknown)(...a),
  listFolder: async () => [],
  lastCommitFor: async () => null,
  filesChangedSince: async () => null,
  commitState: async () => null,
  putFile: async () => ({}),
}));
vi.mock("@/lib/app-auth/audit", () => ({ recordAudit: (p: never) => fake.audit.recordAudit(p) }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    auditEvent: { findMany: (q: never) => fake.audit.findMany(q) },
    user: { findUnique: async () => fake.owner },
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
// The documents half of the route is not under test here.
vi.mock("@/lib/app-domain/client-documents", () => ({ MAX_DOCUMENT_BYTES: 4 * 1024 * 1024, DriveNotConfiguredError: class extends Error {}, addClientDocument: vi.fn() }));
vi.mock("@/lib/google-drive", () => ({ clientDocumentsFolder: () => null, downloadFileFromDrive: vi.fn() }));
vi.mock("@/lib/document-text", () => ({ extractDocumentText: vi.fn() }));
vi.mock("@/lib/app-domain/ai-exclusion-db", () => ({ isDocumentAiExcluded: vi.fn(async () => false) }));
vi.mock("@/lib/app-domain/clients", () => ({ listAccessibleClients: vi.fn(async () => []) }));

import { registerBlogTools } from "@/lib/mcp/blog-tools";
import { PUT } from "@/app/api/mcp/files/[ticket]/route";
import { BLOG_IMAGE_TICKET, MAX_BLOG_IMAGE_BYTES, MAX_INLINE_BLOG_IMAGE_BYTES } from "@/lib/app-domain/blog-images";

type Handler = (args: unknown, ctx: unknown) => Promise<{ content: { text: string }[]; isError?: boolean }>;
const tools = new Map<string, Handler>();
registerBlogTools({ registerTool: (name: string, _c: unknown, h: Handler) => void tools.set(name, h) } as never);

const ARIEL = { id: "u-ariel", email: "ariel@ankora.co.il", role: "ADMIN", status: "ACTIVE", tokenVersion: 0, deletedAt: null };
const SLUG = "cold-email-micro-campaigns";

async function issue() {
  const r = await tools.get("blog_start_image_upload")!({ slug: SLUG, locale: "he", contentType: "png" }, { http: { authInfo: {} } });
  expect(r.isError).toBeFalsy();
  return JSON.parse(r.content[0].text) as { uploadUrl: string; command: string; expiresAt: string };
}

async function curlT(uploadUrl: string, body: Buffer) {
  const ticket = uploadUrl.split("/").pop()!;
  const req = new Request(uploadUrl, { method: "PUT", body: new Uint8Array(body), headers: { "content-length": String(body.byteLength) } });
  const res = await PUT(req, { params: Promise.resolve({ ticket }) });
  return { status: res.status, json: (await res.json()) as Record<string, any> };
}

beforeEach(() => {
  fake.repo = createFakeRepo();
  fake.audit = createFakeAudit();
  fake.tickets = createFakeTickets();
  fake.owner = ARIEL;
  auth.actorFromAuthInfo.mockReturnValue(ARIEL);
  vi.stubEnv("BLOG_WRITERS", "ariel@ankora.co.il:ariel:publish");
});

describe("blog image upload through a one-time address", () => {
  it("has the limits the tools describe: 4MB by address, 1.5MB inline", () => {
    expect(MAX_BLOG_IMAGE_BYTES).toBe(4 * 1024 * 1024);
    expect(MAX_INLINE_BLOG_IMAGE_BYTES).toBe(1.5 * 1024 * 1024);
    expect(BLOG_IMAGE_TICKET).toBe("blog-image");
  });

  it("issues an address for curl -T, stored only as a hash, for 15 minutes", async () => {
    const t = await issue();
    expect(t.uploadUrl).toMatch(/^https:\/\/www\.ankora\.co\.il\/api\/mcp\/files\/ank_fil_[A-Za-z0-9_-]{43}$/);
    expect(t.command).toBe(`curl -sS -T <file> ${t.uploadUrl}`);
    const row = fake.tickets.rows[0];
    expect(row).toMatchObject({ purpose: BLOG_IMAGE_TICKET, userId: ARIEL.id, fileName: SLUG, title: "he", clientId: "c-internal" });
    expect(row.tokenHash).not.toContain(t.uploadUrl.split("/").pop());
    const minutes = (new Date(t.expiresAt).getTime() - Date.now()) / 60000;
    expect(minutes).toBeGreaterThan(14);
    expect(minutes).toBeLessThanOrEqual(15);
  });

  it("stores a small PNG and answers with its path; the address then works no more", async () => {
    const t = await issue();
    const first = await curlT(t.uploadUrl, TINY_PNG);
    expect(first.status).toBe(201);
    expect(first.json.path).toMatch(new RegExp(`^/blog/${SLUG}-\\d{13}\\.png$`));
    expect(fake.repo.files.get(`public${first.json.path}`)).toBe(`base64:${TINY_PNG.toString("base64")}`);
    expect(fake.audit.rows.at(-1)).toMatchObject({ action: "blog_image.upload", actorId: ARIEL.id, after: { via: "mcp-ticket" } });

    const again = await curlT(t.uploadUrl, TINY_PNG);
    expect(again.status).toBe(410);
    expect(fake.repo.commits).toHaveLength(1);
  });

  it("refuses a fake PNG by its bytes, stores nothing, and leaves the address usable", async () => {
    const t = await issue();
    const bad = await curlT(t.uploadUrl, FAKE_PNG);
    expect(bad.status).toBe(400);
    expect(bad.json.error).toContain("not a valid JPEG, PNG or WebP image");
    expect(fake.repo.commits).toEqual([]);

    const good = await curlT(t.uploadUrl, TINY_PNG);
    expect(good.status).toBe(201);
  });

  it("refuses an image over 4MB before reading it", async () => {
    const t = await issue();
    const big = Buffer.concat([TINY_PNG, Buffer.alloc(4 * 1024 * 1024)]);
    expect((await curlT(t.uploadUrl, big)).status).toBe(413);
    expect(fake.repo.commits).toEqual([]);
  });

  it("refuses when the person lost blog access after the address was issued", async () => {
    const t = await issue();
    vi.stubEnv("BLOG_WRITERS", "");
    const r = await curlT(t.uploadUrl, TINY_PNG);
    expect(r.status).toBe(403);
    expect(fake.repo.commits).toEqual([]);
  });

  it("answers an unknown address as gone", async () => {
    const r = await curlT(`https://www.ankora.co.il/api/mcp/files/ank_fil_${"A".repeat(43)}`, TINY_PNG);
    expect(r.status).toBe(410);
  });
});
