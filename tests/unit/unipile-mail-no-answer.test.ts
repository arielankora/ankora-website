import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

// 3.12.2026 (system issue "unipile webhook: mailbox scan"): Unipile did not
// answer a webhook's read within 20 seconds, and the email was not scanned.
// Mailbox scanning has no nightly catch-up. A read is now tried once more;
// a write is not, since it may have reached Unipile.

import { getEmail, sendEmail } from "@/lib/client-mailbox/unipile-mail";

const ok = () => new Response(JSON.stringify({ id: "e1", thread_id: "t1" }), { status: 200 });
const timeout = () => Promise.reject(new DOMException("The operation was aborted due to timeout", "TimeoutError"));

describe("Unipile mail: a read Unipile did not answer is tried once more", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    vi.useFakeTimers();
    process.env.UNIPILE_API_KEY = "k";
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("reads the email on the second try", async () => {
    fetchMock.mockImplementationOnce(timeout).mockResolvedValueOnce(ok());
    const pending = getEmail("acc_1", "e1");
    await vi.advanceTimersByTimeAsync(2000);
    await expect(pending).resolves.toMatchObject({ id: "e1" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("gives up after one more try, with the no-answer refusal", async () => {
    fetchMock.mockImplementation(timeout);
    const caught = getEmail("acc_1", "e1").catch((err) => err);
    await vi.advanceTimersByTimeAsync(5000);
    expect(await caught).toMatchObject({ code: "connections.mailbox.noAnswer" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not send an email twice", async () => {
    fetchMock.mockImplementation(timeout);
    const caught = sendEmail("acc_1", { to: [{ identifier: "a@b.co" }], subject: "s", body: "b" } as never).catch((err) => err);
    await vi.advanceTimersByTimeAsync(5000);
    expect(await caught).toMatchObject({ code: "connections.mailbox.noAnswer" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  // 14.12.2026: a read Unipile answered 502 on 13.12 was not tried again.
  it("tries a read once more after a gateway error, and a write not", async () => {
    const bad = () => new Response("{}", { status: 502 });
    fetchMock.mockResolvedValueOnce(bad()).mockResolvedValueOnce(ok());
    const pending = getEmail("acc_1", "e1");
    await vi.advanceTimersByTimeAsync(2000);
    await expect(pending).resolves.toMatchObject({ id: "e1" });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    fetchMock.mockReset();
    fetchMock.mockImplementation(async () => new Response("{}", { status: 503 }));
    const twice = getEmail("acc_1", "e1").catch((err) => err);
    await vi.advanceTimersByTimeAsync(5000);
    expect(await twice).toMatchObject({ code: "connections.mailbox.status", status: 503 });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    fetchMock.mockReset();
    fetchMock.mockImplementation(async () => new Response("{}", { status: 502 }));
    const write = sendEmail("acc_1", { to: [{ identifier: "a@b.co" }], subject: "s", body: "b" } as never).catch((err) => err);
    await vi.advanceTimersByTimeAsync(5000);
    expect(await write).toMatchObject({ status: 502 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
