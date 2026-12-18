import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "./setup";
import { createTestUser } from "./factories";

// 27.11.2026: the WhatsApp history load checks its budget between messages,
// not only between chats. One chat of 90 messages kept the nightly step at
// 205 seconds against a 10-second share, and the steps after it got no time.
// A chat cut short is not marked loaded, and the next night finishes it
// without storing anything twice.

type Chat = { id: string; name: string; type: string; phone: string; lastMessageAt?: string };
const CHAT: Chat = { id: "dana@lid", name: "דנה", type: "1to1", phone: "+972542222222" };
const LOADED: Chat = { id: "yossi@lid", name: "יוסי", type: "1to1", phone: "+972543333333" };
let listed: Chat[] = [CHAT];
// 12.12.2026: which chats were read, and which answer with no message.
let reads: string[] = [];
const emptyChats = new Set<string>();
const messages = Array.from({ length: 5 }, (_, i) => ({
  id: `m${i}`,
  text: `הודעה ${i}`,
  timestamp: `2026-11-01T08:0${i}:00.000Z`,
  isSender: false,
  senderName: null,
  isDeleted: false,
  attachments: [],
  quoted: null,
}));

vi.mock("@/lib/whatsapp-poc/unipile", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/whatsapp-poc/unipile")>();
  return {
    ...real,
    loadBackfillChats: async () => listed,
    listMessages: async (_config: unknown, chatId: string) => {
      reads.push(chatId);
      return emptyChats.has(chatId) ? [] : messages;
    },
    getChat: async () => CHAT,
  };
});
vi.mock("@/lib/google-drive", () => ({
  uploadLargeFileToDriveFolder: async () => ({ ok: true, fileId: "drive-1" }),
  downloadFileFromDrive: async () => ({ ok: true, body: new ArrayBuffer(8) }),
  removeDriveFile: async () => ({ ok: true, how: "deleted" }),
}));

import { backfillChannel, recheckWindowFrom, RECOVERED_ALERT_AT, storeIncoming } from "@/lib/comms/whatsapp-store";

const ORIGINAL = messages.map((m) => ({ ...m }));

beforeEach(() => {
  process.env.UNIPILE_API_KEY = "k";
  listed = [CHAT];
  reads = [];
  emptyChats.clear();
  delete CHAT.lastMessageAt;
  messages.splice(0, messages.length, ...ORIGINAL.map((m) => ({ ...m })));
});

describe("WhatsApp history load: the budget holds inside a chat", () => {
  it("stops mid-chat when the time is up, and finishes the chat the next night", async () => {
    const { user } = await createTestUser({ role: "ANKORA_ADMIN" });
    const channel = await prisma.commsChannel.create({ data: { accountId: "acc_h", ownerUserId: user.id, storeEnabled: true } });

    // A clock that moves 10 seconds a reading: past a 25-second budget after
    // the first messages.
    let t = 0;
    const clock = () => (t += 10_000);
    const first = await backfillChannel(channel, { budgetMs: 25_000, now: clock });
    expect(first.stoppedBy).toBe("budget");
    expect((await prisma.commsChannel.findUniqueOrThrow({ where: { id: channel.id } })).historyLoadedAt).toBeNull();
    expect(first.messages).toBeGreaterThan(0);
    expect(first.messages).toBeLessThan(messages.length);
    const conversation = await prisma.commsConversation.findFirstOrThrow({ where: { channelId: channel.id } });
    expect(conversation.backfilledAt).toBeNull();

    const second = await backfillChannel(channel, { budgetMs: 600_000 });
    expect(second).toMatchObject({ stoppedBy: "done", chats: 1, messages: messages.length - first.messages });
    expect(await prisma.commsMessage.count({ where: { conversationId: conversation.id } })).toBe(messages.length);
    expect((await prisma.commsConversation.findUniqueOrThrow({ where: { id: conversation.id } })).backfilledAt).not.toBeNull();
    // 27.11.2026: a run cut short does not mark the history loaded; the run
    // that went through the whole list does, and says what it saw.
    expect(second).toMatchObject({ listed: 1, blocked: 0, loadedBefore: 0 });
    expect((await prisma.commsChannel.findUniqueOrThrow({ where: { id: channel.id } })).historyLoadedAt).not.toBeNull();
    const third = await backfillChannel({ ...channel, historyLoadedAt: new Date() }, { budgetMs: 600_000 });
    expect(third).toMatchObject({ stoppedBy: "done", chats: 0, listed: 1, loadedBefore: 1 });
  });

  // 27.11.2026: counted as the loop went, a run stopped by its budget said
  // only what it reached (Ariel's number: 2 loaded before, when 43 were).
  it("counts the whole list even when the budget stops it at the first chat", async () => {
    const { user } = await createTestUser({ role: "ANKORA_ADMIN" });
    const channel = await prisma.commsChannel.create({ data: { accountId: "acc_c", ownerUserId: user.id, storeEnabled: true } });
    await prisma.commsConversation.create({
      data: { channelId: channel.id, externalChatId: LOADED.id, name: LOADED.name, backfilledAt: new Date() },
    });
    listed = [CHAT, LOADED];
    let t = 0;
    const result = await backfillChannel(channel, { budgetMs: 5, now: () => (t += 10) });
    expect(result).toMatchObject({ stoppedBy: "budget", listed: 2, loadedBefore: 1, blocked: 0, chats: 0 });
  });
});

// 27.11.2026 (silent failures audit): a chat was read once and then left to
// the webhook, so a message the webhook failed to store was lost for good
// (12 failed deliveries between 15.11 and 26.11). A loaded chat whose newest
// message in Unipile is later than the newest stored one is read again.
describe("WhatsApp history load: a message the webhook missed is recovered", () => {
  it("reads a loaded chat again when Unipile has a newer message, and says so", async () => {
    const { user } = await createTestUser({ role: "ANKORA_ADMIN" });
    const channel = await prisma.commsChannel.create({ data: { accountId: "acc_r", ownerUserId: user.id, storeEnabled: true } });
    await backfillChannel(channel, { budgetMs: 600_000 });
    expect(await prisma.commsMessage.count()).toBe(5);

    // Nothing new: the chat is not read again.
    CHAT.lastMessageAt = "2026-11-01T08:04:30.000Z";
    const quiet = await backfillChannel(channel, { budgetMs: 600_000 });
    expect(quiet).toMatchObject({ recovered: 0, loadedBefore: 1 });

    // The webhook lost one.
    messages.push({ ...messages[0], id: "m-lost", text: "הודעה שאבדה", timestamp: "2026-11-02T09:00:00.000Z" });
    CHAT.lastMessageAt = "2026-11-02T09:00:00.000Z";
    const caught = await backfillChannel(channel, { budgetMs: 600_000 });
    expect(caught).toMatchObject({ recovered: 1, loadedBefore: 1, chats: 0, stoppedBy: "done" });
    expect(await prisma.commsMessage.count()).toBe(6);
    expect(await prisma.commsMessage.findFirst({ where: { externalId: "m-lost" } })).not.toBeNull();
    const issue = await prisma.systemIssue.findFirstOrThrow({ where: { key: `whatsapp-recovered:${channel.id}` } });
    expect(issue).toMatchObject({ severity: "WARNING" });

    // Stored now: the next night leaves it.
    expect(await backfillChannel(channel, { budgetMs: 600_000 })).toMatchObject({ recovered: 0 });
  });
});

// 17.12.2026: a chat whose last event in Unipile is not kept as a message
// (a system event) looked missed every night. It was read again, gave
// nothing, and used the quota before the history: 3 history chats on a
// number of 299 where the run stopped on the quota.
describe("WhatsApp history load: a chat read again with nothing new waits for new activity", () => {
  it("reads it once, then not again until Unipile shows later activity", async () => {
    const { user } = await createTestUser({ role: "ANKORA_ADMIN" });
    const channel = await prisma.commsChannel.create({ data: { accountId: "acc_q", ownerUserId: user.id, storeEnabled: true } });
    await backfillChannel(channel, { budgetMs: 600_000 });

    // A system event after the last message: nothing to keep.
    CHAT.lastMessageAt = "2026-11-03T10:00:00.000Z";
    reads = [];
    expect(await backfillChannel(channel, { budgetMs: 600_000 })).toMatchObject({ rechecked: 1, recovered: 0 });
    expect(reads).toEqual([CHAT.id]);

    // The next night: same activity time, not read again.
    reads = [];
    expect(await backfillChannel(channel, { budgetMs: 600_000 })).toMatchObject({ rechecked: 0, recovered: 0 });
    expect(reads).toEqual([]);

    // Later activity, a real message the webhook lost: read and recovered.
    messages.push({ ...messages[0], id: "m-later", text: "הודעה מאוחרת", timestamp: "2026-11-04T09:00:00.000Z" });
    CHAT.lastMessageAt = "2026-11-04T09:00:00.000Z";
    reads = [];
    expect(await backfillChannel(channel, { budgetMs: 600_000 })).toMatchObject({ rechecked: 1, recovered: 1 });
    expect(reads).toEqual([CHAT.id]);
  });
});

// 10.12.2026: on 8.12 Unipile did not answer for 5 seconds and 7 messages
// were not stored. Their chats went on, the newest message of each was
// stored, and the check above passed them over.
describe("WhatsApp history load: a message lost in a chat that went on is recovered", () => {
  // 16.12.2026: not every active chat any more, only one where storing
  // failed. Reading every chat with a message in the last day used Unipile's
  // quota of about 20 reads a night before the history load got any.
  it("reads again a loaded chat where storing failed, even when its newest message is stored, and only that one", async () => {
    const { user } = await createTestUser({ role: "ANKORA_ADMIN" });
    const channel = await prisma.commsChannel.create({ data: { accountId: "acc_a", ownerUserId: user.id, storeEnabled: true } });
    const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
    messages.length = 0;
    messages.push(
      { id: "a1", text: "בוקר", timestamp: hoursAgo(5), isSender: false, senderName: null, isDeleted: false, attachments: [], quoted: null },
      { id: "a3", text: "אחרי", timestamp: hoursAgo(3), isSender: false, senderName: null, isDeleted: false, attachments: [], quoted: null },
    );
    CHAT.lastMessageAt = hoursAgo(3);
    await backfillChannel(channel, { budgetMs: 600_000 });
    expect(await prisma.commsMessage.count()).toBe(2);

    // An active chat with nothing lost is not read again.
    reads = [];
    expect(await backfillChannel(channel, { budgetMs: 600_000 })).toMatchObject({ recovered: 0 });
    expect(reads).toEqual([]);

    // The webhook lost a2: storeIncoming recorded the chat. The chat went on,
    // and its newest message is stored.
    messages.splice(1, 0, { id: "a2", text: "שאבדה", timestamp: hoursAgo(4), isSender: false, senderName: null, isDeleted: false, attachments: [], quoted: null });
    await expect(
      storeIncoming(channel, CHAT.id, async () => {
        throw new Error("Unipile לא ענה.");
      }),
    ).rejects.toThrow("Unipile לא ענה.");
    expect(await prisma.commsRecheckChat.count({ where: { channelId: channel.id } })).toBe(1);

    const caught = await backfillChannel(channel, { budgetMs: 600_000 });
    expect(caught).toMatchObject({ recovered: 1, loadedBefore: 1, chats: 0, stoppedBy: "done" });
    expect(await prisma.commsMessage.findFirst({ where: { externalId: "a2" } })).not.toBeNull();
    // Read through: no longer waiting.
    expect(await prisma.commsRecheckChat.count()).toBe(0);
    reads = [];
    await backfillChannel(channel, { budgetMs: 600_000 });
    expect(reads).toEqual([]);
  });

  it("a run started by hand with a longer window recovers what was lost before the last day", async () => {
    const { user } = await createTestUser({ role: "ANKORA_ADMIN" });
    const channel = await prisma.commsChannel.create({ data: { accountId: "acc_w", ownerUserId: user.id, storeEnabled: true } });
    const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
    const msg = (id: string, h: number) => ({ id, text: id, timestamp: hoursAgo(h), isSender: false, senderName: null, isDeleted: false, attachments: [], quoted: null });
    messages.splice(0, messages.length, msg("b1", 50), msg("b3", 46));
    CHAT.lastMessageAt = hoursAgo(46);
    await backfillChannel(channel, { budgetMs: 600_000 });
    messages.splice(1, 0, msg("b2", 48));

    expect(await backfillChannel(channel, { budgetMs: 600_000 })).toMatchObject({ recovered: 0 });
    const window = recheckWindowFrom("https://ankora.test/api/cron/comms-recordings?whatsappRecheckHours=72");
    expect(window).toBe(72 * 3600_000);
    expect(await backfillChannel(channel, { budgetMs: 600_000, recheckWindowMs: window })).toMatchObject({ recovered: 1 });
    expect(await prisma.commsMessage.findFirst({ where: { externalId: "b2" } })).not.toBeNull();

    // Out of bounds or not a number: the night's default.
    for (const q of ["0", "169", "2.5", "x", ""]) {
      expect(recheckWindowFrom(`https://ankora.test/api/cron/comms-recordings?whatsappRecheckHours=${q}`)).toBeUndefined();
    }
    expect(recheckWindowFrom("https://ankora.test/api/cron/comms-recordings")).toBeUndefined();
  });
});

// 12.12.2026: on one number the same chats were read every night and never
// marked loaded, because nothing was kept from them and so no conversation
// row existed to mark. They used Unipile's quota before the chats with a
// history (2 to 5 chats loaded a night, of 299).
describe("WhatsApp history load: a chat with nothing to keep is read once", () => {
  it("records an empty chat and passes it over the next night, and never reads a hidden one", async () => {
    const { user } = await createTestUser({ role: "ANKORA_ADMIN" });
    const channel = await prisma.commsChannel.create({ data: { accountId: "acc_e", ownerUserId: user.id, storeEnabled: true } });
    const EMPTY: Chat = { id: "empty@lid", name: "ריקה", type: "1to1", phone: "+972544444444" };
    const STATUS: Chat = { id: "status@broadcast", name: "status", type: "1to1", phone: "" };
    emptyChats.add(EMPTY.id);
    listed = [STATUS, EMPTY, CHAT];

    const first = await backfillChannel(channel, { budgetMs: 600_000 });
    expect(first).toMatchObject({ chats: 2, readEmpty: 1, hidden: 1, messages: 5, stoppedBy: "done" });
    expect(reads).toEqual([EMPTY.id, CHAT.id]);
    expect(await prisma.commsConversation.count({ where: { channelId: channel.id } })).toBe(1);
    expect(await prisma.commsReadChat.findMany({ where: { channelId: channel.id }, select: { externalChatId: true } })).toEqual([{ externalChatId: EMPTY.id }]);

    reads = [];
    const second = await backfillChannel(channel, { budgetMs: 600_000 });
    expect(second).toMatchObject({ chats: 0, readEmpty: 0, loadedBefore: 2, hidden: 1 });
    expect(reads).toEqual([]);
  });
});

// 18.12.2026: an empty chat Unipile lists with an activity time has no
// stored message, so it looked missed every night and was read again: 15 of
// the 17 chats read again on one number, whose history then got 3.
describe("WhatsApp history load: an empty chat is not read again every night", () => {
  it("reads it again only when Unipile shows activity after it was read", async () => {
    const { user } = await createTestUser({ role: "ANKORA_ADMIN" });
    const channel = await prisma.commsChannel.create({ data: { accountId: "acc_x", ownerUserId: user.id, storeEnabled: true } });
    const EMPTY: Chat = { id: "quiet@lid", name: "שקטה", type: "1to1", phone: "+972545555555", lastMessageAt: new Date(Date.now() - 86_400_000).toISOString() };
    emptyChats.add(EMPTY.id);
    listed = [EMPTY];
    expect(await backfillChannel(channel, { budgetMs: 600_000 })).toMatchObject({ readEmpty: 1 });

    // The next night, the same activity time: not read again.
    reads = [];
    expect(await backfillChannel(channel, { budgetMs: 600_000 })).toMatchObject({ rechecked: 0, loadedBefore: 1 });
    expect(reads).toEqual([]);

    // Activity after it was read: read again once, then left.
    EMPTY.lastMessageAt = new Date(Date.now() + 3_600_000).toISOString();
    reads = [];
    expect(await backfillChannel(channel, { budgetMs: 600_000 })).toMatchObject({ rechecked: 1 });
    expect(reads).toEqual([EMPTY.id]);
    EMPTY.lastMessageAt = new Date(Date.now() - 60_000).toISOString();
    reads = [];
    expect(await backfillChannel(channel, { budgetMs: 600_000 })).toMatchObject({ rechecked: 0 });
    expect(reads).toEqual([]);
  });
});

// One number lost 234 and then 134 messages a night (28-29.11.2026), and
// the notice waited on the screen. From RECOVERED_ALERT_AT in one night the
// issue is critical, so the admins are emailed the first morning; a night
// with only a few is a notice again.
describe("WhatsApp history load: many recovered messages in one night are critical", () => {
  it("is critical from the threshold and a notice below it", async () => {
    const { user } = await createTestUser({ role: "ANKORA_ADMIN" });
    const channel = await prisma.commsChannel.create({ data: { accountId: "acc_many", ownerUserId: user.id, storeEnabled: true } });
    await backfillChannel(channel, { budgetMs: 600_000 });
    const key = `whatsapp-recovered:${channel.id}`;

    const lose = (n: number, day: string) => {
      for (let i = 0; i < n; i++) {
        messages.push({ ...messages[0], id: `lost-${day}-${i}`, text: "הודעה שאבדה", timestamp: `2026-11-${day}T09:${String(i).padStart(2, "0")}:00.000Z` });
      }
      CHAT.lastMessageAt = messages[messages.length - 1].timestamp;
    };

    lose(RECOVERED_ALERT_AT, "02");
    expect(await backfillChannel(channel, { budgetMs: 600_000 })).toMatchObject({ recovered: RECOVERED_ALERT_AT });
    expect(await prisma.systemIssue.findFirstOrThrow({ where: { key } })).toMatchObject({ severity: "CRITICAL" });

    lose(RECOVERED_ALERT_AT - 1, "03");
    expect(await backfillChannel(channel, { budgetMs: 600_000 })).toMatchObject({ recovered: RECOVERED_ALERT_AT - 1 });
    expect(await prisma.systemIssue.findFirstOrThrow({ where: { key } })).toMatchObject({ severity: "WARNING", count: 2 });
  });
});
