import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "./setup";
import { createTestUser } from "./factories";

// 30.11.2026: loading WhatsApp history no longer copies voice messages to
// Drive as it goes. An old voice message often has no audio left at
// WhatsApp, and Unipile takes about 30 seconds to say 404 for it; five of
// them cost 2.5 minutes of the 30.11 run. The nightly copy step copies them
// instead, with its own budget. A live message (the webhook) is still
// copied at once.

const CHAT = { id: "dana@lid", name: "דנה", type: "1to1", phone: "+972542222222" };
const voice = {
  id: "v1",
  text: "",
  timestamp: "2026-10-01T08:00:00.000Z",
  isSender: false,
  senderName: null,
  isDeleted: false,
  attachments: [{ id: "v1", type: "audio", mimetype: "audio/ogg", voiceNote: true, duration: 12 }],
  quoted: null,
};

vi.mock("@/lib/whatsapp-poc/unipile", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/whatsapp-poc/unipile")>();
  return { ...real, loadBackfillChats: async () => [CHAT], listMessages: async () => [voice], getChat: async () => CHAT };
});
const fetchVoice = vi.fn(async () => ({ bytes: new ArrayBuffer(8), contentType: "audio/ogg" }));
vi.mock("@/lib/whatsapp-poc/voice-notes", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/whatsapp-poc/voice-notes")>();
  return { ...real, fetchVoiceNote: (...args: unknown[]) => fetchVoice(...(args as [])) };
});
vi.mock("@/lib/google-drive", () => ({
  uploadLargeFileToDriveFolder: async () => ({ ok: true, fileId: "drive-1" }),
  downloadFileFromDrive: async () => ({ ok: true, body: new ArrayBuffer(8) }),
  removeDriveFile: async () => ({ ok: true, how: "deleted" }),
}));

import { backfillChannel, storeMessage } from "@/lib/comms/whatsapp-store";
import { completeDriveCopies } from "@/lib/comms/maintenance";

beforeEach(() => {
  process.env.UNIPILE_API_KEY = "k";
  process.env.GOOGLE_DRIVE_FOLDER_CALL_RECORDINGS = "folder";
  fetchVoice.mockClear();
});

describe("voice messages loaded with the WhatsApp history", () => {
  it("are stored without a Drive copy, and the nightly copy step copies them", async () => {
    const { user } = await createTestUser({ role: "ANKORA_ADMIN" });
    const channel = await prisma.commsChannel.create({ data: { accountId: "acc_h", ownerUserId: user.id, storeEnabled: true } });

    await backfillChannel(channel, { budgetMs: 600_000 });
    expect(fetchVoice).not.toHaveBeenCalled();
    const stored = await prisma.commsAttachment.findFirstOrThrow({ where: { type: "audio" } });
    expect(stored.driveFileId).toBeNull();

    expect(await completeDriveCopies({ budgetMs: 60_000 })).toMatchObject({ voice: 1 });
    expect(fetchVoice).toHaveBeenCalledTimes(1);
    expect((await prisma.commsAttachment.findUniqueOrThrow({ where: { id: stored.id } })).driveFileId).toBe("drive-1");
  });

  it("a live voice message is still copied at once", async () => {
    const { user } = await createTestUser({ role: "ANKORA_ADMIN" });
    const channel = await prisma.commsChannel.create({ data: { accountId: "acc_h", ownerUserId: user.id, storeEnabled: true } });
    await storeMessage(channel, CHAT.id, voice as never, { knownChat: CHAT as never });
    expect(fetchVoice).toHaveBeenCalledTimes(1);
    expect((await prisma.commsAttachment.findFirstOrThrow({ where: { type: "audio" } })).driveFileId).toBe("drive-1");
  });
});
