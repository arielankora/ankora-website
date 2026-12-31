import { beforeEach, describe, expect, it, vi } from "vitest";

// 31.12.2026: three times since 26.12 the database could not be reached at
// the first read of a WhatsApp delivery, after the 2xx had gone out. The
// message was not stored, its chat could not be recorded for the nightly
// run, and Unipile never sent it again. The number is now read before the
// answer: a database that cannot be reached gives a 503, and Unipile's
// automatic retries send the delivery again.

const findUnique = vi.fn();
const afterResponse = vi.fn();
const storeMessage = vi.fn();

vi.mock("@/lib/prisma", () => ({ prisma: { commsChannel: { findUnique: (...a: unknown[]) => findUnique(...a) } } }));
vi.mock("@/lib/after-response", () => ({ afterResponse: (...a: unknown[]) => afterResponse(...a) }));
vi.mock("@/lib/comms/webhook-signature", () => ({ verifyUnipileSignature: () => true }));
vi.mock("@/lib/whatsapp-poc/unipile", () => ({ readPocConfig: () => ({ mailAccountId: "acc_aloha" }) }));
vi.mock("@/lib/whatsapp-poc/recordings", () => ({ RECORDING_SENDER: "noreply@aloha.example" }));
vi.mock("@/lib/comms/call-store", () => ({ storeRecording: vi.fn(), transcribeRecording: vi.fn() }));
vi.mock("@/lib/comms/whatsapp-store", () => ({
  readMessageEvent: () => ({ chatId: "chat_1", messageId: "m1", message: { id: "m1", text: "x" } }),
  storeIncoming: (_c: unknown, _chat: string, run: () => Promise<unknown>) => run(),
  storeMessage: (...a: unknown[]) => storeMessage(...a),
  updateStoredMessage: vi.fn(),
  deleteStoredMessage: vi.fn(),
}));
vi.mock("@/lib/comms/disconnect-alert", () => ({ alertChannelDisconnected: vi.fn() }));
vi.mock("@/lib/mail-scan/channels", () => ({ recordMailEvent: vi.fn() }));
vi.mock("@/lib/mail-scan/waits", () => ({ sweepIfDue: vi.fn() }));
vi.mock("@/lib/mail-scan/disconnect", () => ({ alertMailChannelDisconnected: vi.fn() }));
vi.mock("@/lib/system-issues", () => ({ reportIssue: vi.fn() }));

const { POST } = await import("@/app/api/webhooks/unipile/route");

function delivery() {
  return new Request("https://ankora.test/api/webhooks/unipile", {
    method: "POST",
    headers: { "unipile-signature": "signed" },
    body: JSON.stringify({ type: "message.new", account_id: "acc_wa", payload: { chat_id: "chat_1", id: "m1" } }),
  });
}

beforeEach(() => {
  process.env.UNIPILE_WEBHOOK_SECRET = "secret";
  findUnique.mockReset();
  afterResponse.mockReset();
  storeMessage.mockReset();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("unipile webhook: a WhatsApp delivery when the database cannot be reached", () => {
  it("is refused with a 503 so Unipile sends it again, and nothing is left to run after the answer", async () => {
    findUnique.mockRejectedValueOnce(Object.assign(new Error("Can't reach database server"), { name: "PrismaClientInitializationError" }));
    const res = await POST(delivery());
    expect(res.status).toBe(503);
    expect(afterResponse).not.toHaveBeenCalled();
  });

  it("is answered and stored after the answer when the database answers", async () => {
    findUnique.mockResolvedValueOnce({ id: "ch1", accountId: "acc_wa", storeEnabled: true });
    const res = await POST(delivery());
    expect(res.status).toBe(200);
    expect(afterResponse).toHaveBeenCalledTimes(1);
    await (afterResponse.mock.calls[0][1] as () => Promise<void>)();
    expect(storeMessage).toHaveBeenCalledTimes(1);
  });

  it("is answered with nothing to do for a number that does not store", async () => {
    findUnique.mockResolvedValueOnce({ id: "ch1", accountId: "acc_wa", storeEnabled: false });
    const res = await POST(delivery());
    expect(res.status).toBe(200);
    expect(afterResponse).not.toHaveBeenCalled();
  });
});
