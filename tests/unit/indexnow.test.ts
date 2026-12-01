import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// IndexNow (1.12.2026): a daily cron tells the engines which sitemap URLs
// changed. No test here reaches the network: fetch is always a stub.

const sm = vi.hoisted(() => ({ entries: [] as { url: string; lastModified?: Date }[] }));
vi.mock("@/app/sitemap", () => ({ default: () => sm.entries }));

// The run log and the issue table (lib/cron-run.ts) are not under test here.
vi.mock("@/lib/prisma", () => ({ prisma: { cronRun: { create: vi.fn(async () => ({ id: "run" })), update: vi.fn(async () => ({})) } } }));
vi.mock("@/lib/system-issues", () => ({ reportIssue: vi.fn(), resolveIssue: vi.fn(), describeError: (e: unknown) => String(e) }));

const { changedUrls, indexNowPayload, submitIndexNow, INDEXNOW_KEY, INDEXNOW_ENDPOINT } = await import("@/lib/indexnow");
const cron = await import("@/app/api/cron/indexnow/route");
const keyFile = await import("@/app/indexnow-key.txt/route");

const NOW = new Date("2026-12-02T03:45:00Z");
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3600_000);

describe("changedUrls", () => {
  it("keeps this site's URLs with a lastmod in the last 48 hours, sorted and once each", () => {
    const urls = changedUrls(
      [
        { url: "https://www.ankora.co.il/he/blog/new", lastModified: hoursAgo(3) },
        { url: "https://www.ankora.co.il/en/blog/edited", lastModified: hoursAgo(47) },
        { url: "https://www.ankora.co.il/en/blog/edited", lastModified: hoursAgo(1) },
        { url: "https://www.ankora.co.il/he/blog/old", lastModified: hoursAgo(49) },
        { url: "https://www.ankora.co.il/he/pricing" },
        { url: "https://evil.example/he/blog/new", lastModified: hoursAgo(1) },
        { url: "not a url", lastModified: hoursAgo(1) },
        { url: "https://www.ankora.co.il/he/blog/future", lastModified: new Date(NOW.getTime() + 3 * 86400_000) },
      ],
      NOW,
    );
    expect(urls).toEqual(["https://www.ankora.co.il/en/blog/edited", "https://www.ankora.co.il/he/blog/new"]);
  });

  it("takes a date-only lastmod (as the blog writes it) as midnight UTC", () => {
    expect(changedUrls([{ url: "https://www.ankora.co.il/he/blog/x", lastModified: "2026-12-01" }], NOW)).toHaveLength(1);
    expect(changedUrls([{ url: "https://www.ankora.co.il/he/blog/x", lastModified: "2026-11-29" }], NOW)).toHaveLength(0);
  });
});

describe("submitIndexNow", () => {
  it("posts host, key, keyLocation and the list, and accepts 200 and 202", async () => {
    const fetchStub = vi.fn(async () => new Response(null, { status: 202 }));
    const r = await submitIndexNow(["https://www.ankora.co.il/he/blog/new"], fetchStub as unknown as typeof fetch);
    expect(r).toEqual({ submitted: 1, status: 202 });
    const [url, init] = fetchStub.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(INDEXNOW_ENDPOINT);
    expect(JSON.parse(String(init.body))).toEqual(indexNowPayload(["https://www.ankora.co.il/he/blog/new"]));
    expect(indexNowPayload([])).toMatchObject({ host: "www.ankora.co.il", keyLocation: "https://www.ankora.co.il/indexnow-key.txt" });
  });

  it("sends nothing for an empty list", async () => {
    const fetchStub = vi.fn();
    expect(await submitIndexNow([], fetchStub as unknown as typeof fetch)).toEqual({ submitted: 0, status: null });
    expect(fetchStub).not.toHaveBeenCalled();
  });

  it("throws on any other status, so the cron step becomes a system issue", async () => {
    const fetchStub = vi.fn(async () => new Response(null, { status: 422 }));
    await expect(submitIndexNow(["https://www.ankora.co.il/x"], fetchStub as unknown as typeof fetch)).rejects.toThrow("IndexNow answered 422");
  });
});

describe("/indexnow-key.txt", () => {
  it("serves the key as plain text", async () => {
    const res = keyFile.GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(await res.text()).toBe(INDEXNOW_KEY);
    expect(INDEXNOW_KEY).toMatch(/^[a-zA-Z0-9-]{8,128}$/);
  });
});

describe("indexnow cron", () => {
  const SECRET = "s3cr3t-cron-value-0123456789";
  const ORIGINAL = { secret: process.env.CRON_SECRET, env: process.env.VERCEL_ENV };
  const fetchStub = vi.fn(async () => new Response(null, { status: 200 }));
  const req = (auth?: string) => new Request("https://ankora.test/api/cron/indexnow", { headers: auth ? { authorization: auth } : {} });

  beforeEach(() => {
    process.env.CRON_SECRET = SECRET;
    fetchStub.mockClear();
    vi.stubGlobal("fetch", fetchStub);
    sm.entries = [{ url: "https://www.ankora.co.il/he/blog/new", lastModified: new Date(Date.now() - 3600_000) }];
  });
  afterEach(() => {
    process.env.CRON_SECRET = ORIGINAL.secret;
    process.env.VERCEL_ENV = ORIGINAL.env;
    vi.unstubAllGlobals();
  });

  it("refuses without the secret and sends nothing", async () => {
    process.env.VERCEL_ENV = "production";
    const res = await cron.GET(req("Bearer wrong"));
    expect(res.status).toBe(401);
    expect(fetchStub).not.toHaveBeenCalled();
  });

  it("sends nothing outside production", async () => {
    process.env.VERCEL_ENV = "preview";
    const res = await cron.GET(req(`Bearer ${SECRET}`));
    expect(await res.json()).toEqual({ ok: true, skipped: "not production" });
    expect(fetchStub).not.toHaveBeenCalled();
  });

  it("in production, sends the changed URLs once and says how many", async () => {
    process.env.VERCEL_ENV = "production";
    const res = await cron.GET(req(`Bearer ${SECRET}`));
    expect(await res.json()).toEqual({ ok: true, changed: 1, sent: { submitted: 1, status: 200 } });
    expect(fetchStub).toHaveBeenCalledOnce();
  });
});
