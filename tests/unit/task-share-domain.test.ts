import { beforeEach, describe, expect, it, vi } from "vitest";

// "שיתוף" sent from Ankora (29.11.2026). What is under test is the
// domain's own decisions:
//   1. A colleague's WhatsApp number is the one on their profile, or else
//      the number they connected (Hadas had only the second).
//   2. It goes out only from the sharer's own number or mailbox, only to a
//      colleague on the task's client, and never past the block list.
//   3. A refusal says why in a DomainError, so the screen and the
//      connector show it in words.

const db = vi.hoisted(() => ({
  task: { findFirst: vi.fn() },
  user: { findMany: vi.fn() },
  commsChannel: { findMany: vi.fn(), findFirst: vi.fn() },
  commsBlock: { findMany: vi.fn(async () => [] as unknown[]) },
  mailChannel: { findMany: vi.fn(async () => [] as unknown[]) },
  clientConnection: { findMany: vi.fn(async () => [] as unknown[]) },
}));
const unipile = vi.hoisted(() => ({ readPocConfig: vi.fn(() => ({ apiKey: "key" })), sendTextToPhone: vi.fn(async (): Promise<string | null> => "chat-1") }));
const mail = vi.hoisted(() => ({ sendClientEmail: vi.fn(async () => ({ sent: true })) }));
const tasks = vi.hoisted(() => ({ assignableUsers: vi.fn() }));
const audit = vi.hoisted(() => ({ recordAudit: vi.fn() }));

vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/whatsapp-poc/unipile", () => unipile);
vi.mock("@/lib/client-mailbox/write", () => mail);
vi.mock("@/lib/app-domain/tasks", () => tasks);
vi.mock("@/lib/app-domain/clients", () => ({ listAccessibleClients: vi.fn(async () => [{ id: "c-nux", name: "NUX" }]) }));
vi.mock("@/lib/app-auth/audit", () => audit);
vi.mock("@/lib/email-templates", () => ({ appBaseUrl: () => "https://www.ankora.co.il" }));

import { shareNumbers, shareTask, shareChannelsFor } from "@/lib/app-domain/task-share";
import { DomainError } from "@/lib/domain-error";

const ACTOR = { id: "u-ariel", name: "Ariel", email: "ariel@ankora.co.il", role: "SUPER_ADMIN" } as never;
const HADAS = { id: "u-hadas", name: "Hadas Vinogura", email: "hadas@ankora.co.il" };

beforeEach(() => {
  vi.clearAllMocks();
  db.task.findFirst.mockResolvedValue({ id: "t1", title: "לבדוק עלות משרד", status: "OPEN", priority: "NORMAL", dueDate: null, clientId: "c-nux", client: { name: "NUX" } });
  db.user.findMany.mockResolvedValue([{ id: "u-hadas", whatsappNumber: null }]);
  db.commsChannel.findMany.mockResolvedValue([{ ownerUserId: "u-hadas", phone: "+972521234567" }]);
  db.commsChannel.findFirst.mockResolvedValue({ id: "ch-ariel", accountId: "acc_ariel" });
  db.commsBlock.findMany.mockResolvedValue([]);
  db.mailChannel.findMany.mockResolvedValue([]);
  db.clientConnection.findMany.mockResolvedValue([]);
  tasks.assignableUsers.mockResolvedValue([HADAS]);
  unipile.sendTextToPhone.mockResolvedValue("chat-1");
});

async function refusal(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (err) {
    expect(err).toBeInstanceOf(DomainError);
    return (err as DomainError).code;
  }
  throw new Error("expected a refusal");
}

describe("shareNumbers", () => {
  it("takes the profile number first, and the connected number when the profile has none", async () => {
    db.user.findMany.mockResolvedValue([
      { id: "u-hadas", whatsappNumber: null },
      { id: "u-noa", whatsappNumber: "054-765-4321" },
      { id: "u-dan", whatsappNumber: null },
    ]);
    db.commsChannel.findMany.mockResolvedValue([{ ownerUserId: "u-hadas", phone: "+972521234567" }, { ownerUserId: "u-noa", phone: "+972500000000" }]);
    const numbers = await shareNumbers(["u-hadas", "u-noa", "u-dan"]);
    expect(numbers.get("u-hadas")).toBe("+972521234567");
    expect(numbers.get("u-noa")).toBe("+972547654321");
    expect(numbers.get("u-dan")).toBeNull();
  });
});

describe("shareChannelsFor", () => {
  it("offers the sharer's own Ankora mailbox, their work address first, and not one that is also a client's", async () => {
    db.mailChannel.findMany.mockResolvedValue([
      { accountId: "acc_other", address: "ariel.private@ankora.co.il" },
      { accountId: "acc_work", address: "ariel@ankora.co.il" },
    ]);
    expect(await shareChannelsFor(ACTOR)).toEqual({ whatsapp: true, mailbox: "ariel@ankora.co.il" });

    db.clientConnection.findMany.mockResolvedValue([{ unipileAccountId: "acc_work" }]);
    expect((await shareChannelsFor(ACTOR)).mailbox).toBe("ariel.private@ankora.co.il");
  });
});

describe("shareTask", () => {
  it("sends on WhatsApp from the sharer's own number to the colleague's connected number", async () => {
    const out = await shareTask(ACTOR, { taskId: "t1", recipientId: "u-hadas", channel: "whatsapp", note: "דחוף" });
    expect(out).toEqual({ channel: "whatsapp", to: "Hadas Vinogura", from: null });
    const [config, phone, text] = unipile.sendTextToPhone.mock.calls[0] as unknown as [{ accountId: string }, string, string];
    expect(config.accountId).toBe("acc_ariel");
    expect(phone).toBe("+972521234567");
    for (const part of ["היי Hadas,", "דחוף", "לבדוק עלות משרד", "NUX", "https://www.ankora.co.il/app/tasks/t1"]) expect(text).toContain(part);
    // The audit records who and how, never the text.
    expect(JSON.stringify(audit.recordAudit.mock.calls[0][0])).not.toContain("דחוף");
  });

  it("sends the email from the sharer's own mailbox, as an explicit send", async () => {
    db.mailChannel.findMany.mockResolvedValue([{ accountId: "acc_work", address: "ariel@ankora.co.il" }]);
    const out = await shareTask(ACTOR, { taskId: "t1", recipientId: "u-hadas", channel: "email" });
    expect(out).toEqual({ channel: "email", to: "Hadas Vinogura", from: "ariel@ankora.co.il" });
    expect(mail.sendClientEmail).toHaveBeenCalledWith(ACTOR, null, expect.objectContaining({ mailbox: "ariel@ankora.co.il", to: ["hadas@ankora.co.il"], subject: "משימה: לבדוק עלות משרד (NUX)", userAskedToSend: true }));
  });

  it("refuses with a reason the screen can show", async () => {
    expect(await refusal(shareTask(ACTOR, { taskId: "t1", recipientId: "u-ariel", channel: "whatsapp" }))).toBe("taskShare.self");

    tasks.assignableUsers.mockResolvedValue([]);
    expect(await refusal(shareTask(ACTOR, { taskId: "t1", recipientId: "u-hadas", channel: "whatsapp" }))).toBe("taskShare.notOnClient");
    tasks.assignableUsers.mockResolvedValue([HADAS]);

    expect(await refusal(shareTask(ACTOR, { taskId: "t1", recipientId: "u-hadas", channel: "email" }))).toBe("taskShare.noMailbox");

    db.commsChannel.findFirst.mockResolvedValueOnce(null);
    expect(await refusal(shareTask(ACTOR, { taskId: "t1", recipientId: "u-hadas", channel: "whatsapp" }))).toBe("taskShare.noWhatsappChannel");

    db.commsBlock.findMany.mockResolvedValueOnce([{ kind: "PHONE", value: "+972521234567", status: "APPROVED" }]);
    expect(await refusal(shareTask(ACTOR, { taskId: "t1", recipientId: "u-hadas", channel: "whatsapp" }))).toBe("taskShare.blocked");

    unipile.sendTextToPhone.mockResolvedValueOnce(null);
    expect(await refusal(shareTask(ACTOR, { taskId: "t1", recipientId: "u-hadas", channel: "whatsapp" }))).toBe("taskShare.notOnWhatsapp");

    db.commsChannel.findMany.mockResolvedValueOnce([]);
    expect(await refusal(shareTask(ACTOR, { taskId: "t1", recipientId: "u-hadas", channel: "whatsapp" }))).toBe("taskShare.noRecipientNumber");

    db.task.findFirst.mockResolvedValueOnce(null);
    expect(await refusal(shareTask(ACTOR, { taskId: "t9", recipientId: "u-hadas", channel: "whatsapp" }))).toBe("tasks.notFound");

    expect(unipile.sendTextToPhone).toHaveBeenCalledTimes(1);
    expect(mail.sendClientEmail).not.toHaveBeenCalled();
  });
});
