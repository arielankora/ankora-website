import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

// Resend takes 10 requests a second. On 1.12.2026 the morning check found
// six critical issues at once and emailed the admins about each, one after
// the other: two of those alerts got a 429 and never went out. A 429 is
// now tried again a little later, up to twice.

vi.mock("@/lib/system-issues", () => ({ reportIssue: vi.fn(async () => {}) }));

import { sendEmail, retryDelayMs } from "@/lib/email";

const ok = () => new Response(JSON.stringify({ id: "msg_1" }), { status: 200 });
const limited = (retryAfter?: string) =>
  new Response(JSON.stringify({ name: "rate_limit_exceeded" }), { status: 429, headers: retryAfter ? { "retry-after": retryAfter } : {} });

describe("sendEmail: Resend's rate limit", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    vi.useFakeTimers();
    process.env.RESEND_API_KEY = "re_test";
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("sends after a 429, on the next try", async () => {
    fetchMock.mockResolvedValueOnce(limited()).mockResolvedValueOnce(ok());
    const pending = sendEmail({ to: ["a@ankora.co.il"], subject: "s", text: "t", reportFailure: false });
    await vi.advanceTimersByTimeAsync(1000);
    await expect(pending).resolves.toMatchObject({ ok: true, providerMessageId: "msg_1" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("gives up after two more tries, and says it was the rate limit", async () => {
    fetchMock.mockResolvedValue(limited());
    const pending = sendEmail({ to: ["a@ankora.co.il"], subject: "s", text: "t", reportFailure: false });
    await vi.advanceTimersByTimeAsync(5000);
    const result = await pending;
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/^Resend API error 429/);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("does not try again on another error", async () => {
    fetchMock.mockResolvedValue(new Response("bad", { status: 422 }));
    const result = await sendEmail({ to: ["a@ankora.co.il"], subject: "s", text: "t", reportFailure: false });
    expect(result.error).toMatch(/^Resend API error 422/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("waits what Resend asks, between 1 and 5 seconds", () => {
    expect(retryDelayMs(null)).toBe(1000);
    expect(retryDelayMs("2")).toBe(2000);
    expect(retryDelayMs("0")).toBe(1000);
    expect(retryDelayMs("60")).toBe(5000);
    expect(retryDelayMs("soon")).toBe(1000);
  });
});
