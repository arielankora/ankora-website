import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

// On 29 and 30.11.2026 Unipile sent dozens of "email.new" events in the
// same second, each webhook read its email at once, and about 74 got a 429.
// Mailbox scanning has no nightly catch-up, so those emails were never
// recorded. A 429 now waits (spread at random) and is tried again, up to
// twice.

import { getEmail, rateLimitDelayMs } from "@/lib/client-mailbox/unipile-mail";

const ok = () => new Response(JSON.stringify({ id: "e1", thread_id: "t1" }), { status: 200 });
const limited = (retryAfter?: string) =>
  new Response("{}", { status: 429, headers: retryAfter ? { "retry-after": retryAfter } : {} });

describe("Unipile mail: a rate limit is waited out", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    vi.useFakeTimers();
    process.env.UNIPILE_API_KEY = "k";
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("reads the email after a 429, on the next try", async () => {
    fetchMock.mockResolvedValueOnce(limited()).mockResolvedValueOnce(ok());
    const pending = getEmail("acc_1", "e1");
    await vi.advanceTimersByTimeAsync(5000);
    await expect(pending).resolves.toMatchObject({ id: "e1" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("gives up after two more tries, with the rate-limit refusal", async () => {
    fetchMock.mockImplementation(async () => limited());
    const pending = getEmail("acc_1", "e1");
    const caught = pending.catch((err) => err);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await caught).toMatchObject({ code: "connections.mailbox.rateLimited" });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("does not try again on a 404", async () => {
    fetchMock.mockResolvedValue(new Response("{}", { status: 404 }));
    await expect(getEmail("acc_1", "e1")).rejects.toMatchObject({ code: "connections.mailbox.itemNotFound" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("waits what Unipile asks, between 1 and 8 seconds, plus up to 3 at random", () => {
    expect(rateLimitDelayMs(null, () => 0)).toBe(2000);
    expect(rateLimitDelayMs("4", () => 0)).toBe(4000);
    expect(rateLimitDelayMs("0", () => 0)).toBe(1000);
    expect(rateLimitDelayMs("120", () => 0)).toBe(8000);
    expect(rateLimitDelayMs("soon", () => 0.5)).toBe(3500);
  });
});
