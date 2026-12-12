import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import he from "../../messages/he.json";
import { EXPIRED_PROPOSAL_MESSAGE, TASK_PROPOSAL_TTL_DAYS, isExpiredTaskProposal, taskProposalExpiryCutoff } from "@/lib/proposal-expiry";

// 12.12.2026: a task proposal nobody decided within TASK_PROPOSAL_TTL_DAYS
// expires (lib/proposal-expiry.ts). The cutoff, who it applies to, and the
// cron route's gate.

const expiry = vi.hoisted(() => ({ expireStaleTaskProposals: vi.fn(async () => ({ ttlDays: 14, expired: 2, byClient: { c1: 2 }, batchesClosed: 1 })) }));
vi.mock("@/lib/app-domain/proposal-expiry", () => expiry);
vi.mock("@/lib/prisma", () => ({ prisma: { cronRun: { create: vi.fn(async () => ({ id: "run" })), update: vi.fn(async () => ({})) } } }));
vi.mock("@/lib/system-issues", () => ({ reportIssue: vi.fn(), resolveIssue: vi.fn(), describeError: (e: unknown) => String(e) }));

const route = await import("@/app/api/cron/proposal-expiry/route");

const NOW = new Date("2026-12-12T03:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const ago = (days: number) => new Date(NOW.getTime() - days * DAY);

describe("task proposal expiry", () => {
  it("is 14 days", () => {
    expect(TASK_PROPOSAL_TTL_DAYS).toBe(14);
    expect(taskProposalExpiryCutoff(NOW).toISOString()).toBe("2026-11-28T03:00:00.000Z");
  });

  it("closes only a pending task proposal older than the TTL", () => {
    expect(isExpiredTaskProposal({ target: "TASK", state: "PENDING", createdAt: ago(14.01) }, NOW)).toBe(true);
    expect(isExpiredTaskProposal({ target: "TASK", state: "PENDING", createdAt: ago(30) }, NOW)).toBe(true);
    // Exactly 14 days is not yet, and younger never.
    expect(isExpiredTaskProposal({ target: "TASK", state: "PENDING", createdAt: ago(14) }, NOW)).toBe(false);
    expect(isExpiredTaskProposal({ target: "TASK", state: "PENDING", createdAt: ago(13) }, NOW)).toBe(false);
    // Anything else waits however long it takes; a decided one stays decided.
    expect(isExpiredTaskProposal({ target: "FACT", state: "PENDING", createdAt: ago(60) }, NOW)).toBe(false);
    expect(isExpiredTaskProposal({ target: "TASK", state: "REJECTED", createdAt: ago(60) }, NOW)).toBe(false);
    expect(isExpiredTaskProposal({ target: "TASK", state: "APPROVED", createdAt: ago(60) }, NOW)).toBe(false);
  });

  it("refuses in the same Hebrew the screen shows", () => {
    expect(EXPIRED_PROPOSAL_MESSAGE.startsWith("ההצעה פגה")).toBe(true);
    expect(he.domainErrors.knowledgeProposals.expired).toBe(EXPIRED_PROPOSAL_MESSAGE);
  });
});

describe("GET /api/cron/proposal-expiry", () => {
  const SECRET = "s3cr3t-cron-value-0123456789";
  const ORIGINAL = process.env.CRON_SECRET;
  const req = (authorization?: string) => new Request("https://ankora.test/api/cron/proposal-expiry", { headers: authorization ? { authorization } : {} });

  beforeEach(() => {
    process.env.CRON_SECRET = SECRET;
    expiry.expireStaleTaskProposals.mockClear();
  });
  afterEach(() => {
    process.env.CRON_SECRET = ORIGINAL;
  });

  it("refuses without the secret and expires nothing", async () => {
    const res = await route.GET(req("Bearer wrong"));
    expect(res.status).toBe(401);
    expect(expiry.expireStaleTaskProposals).not.toHaveBeenCalled();
  });

  it("expires with the secret and says how many, per client", async () => {
    const res = await route.GET(req(`Bearer ${SECRET}`));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, ttlDays: 14, expired: 2, byClient: { c1: 2 }, batchesClosed: 1 });
  });
});
