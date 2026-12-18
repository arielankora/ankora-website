import "server-only";
import { purgeBlockedCalls } from "./call-blocks";
import { Prisma, type CommsChannel, type User } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { removeDriveFileOrQueue } from "@/lib/comms/drive-deletions";
import { DomainError } from "@/lib/domain-error";
import { recordAudit } from "@/lib/app-auth/audit";
import { canManageClients } from "@/lib/app-auth/permissions";
import { maskPhone } from "@/lib/whatsapp-poc/access";
import { removeDriveFile, uploadLargeFileToDriveFolder } from "@/lib/google-drive";
import { chatPhone } from "@/lib/whatsapp-poc/inbox";
import {
  CONTACT_ID_PREFIX,
  UnipileError,
  getChat,
  getMessage,
  type PocReaction,
  isHiddenChat,
  listMessages,
  loadBackfillChats,
  toPocMessage,
  type PocChat,
  type PocMessage,
} from "@/lib/whatsapp-poc/unipile";
import { fetchVoiceNote } from "@/lib/whatsapp-poc/voice-notes";
import { isAiExcludedNumber } from "./call-store";
import { blockStateFor } from "./visibility";
import { reportIssue } from "@/lib/system-issues";

// Communications storage, stage 3 (1.11.2026, spec "שמירת שיחות, הקלטות
// ותמלולים", approved by Ariel). WhatsApp messages of every connected
// number are kept here, except those on the number's block list:
//   - nothing is kept for a number until its owner has gone through the
//     block list and pressed "התחל לשמור" (CommsChannel.storeEnabled);
//   - a new message arrives by Unipile's message.new webhook; edits and
//     deletions by message.update and message.delete;
//   - a blocked number or group is dropped on arrival, and a block a
//     manager approves deletes what was kept from it;
//   - a block an employee asks for holds the messages (kept, shown to
//     nobody, not transcribed) until a manager decides;
//   - voice messages are copied to Drive and transcribed, unless the
//     number belongs to a client marked "בלי AI".

type Unipile = { apiKey: string; accountId: string };

function unipileFor(channel: Pick<CommsChannel, "accountId">): Unipile | null {
  const apiKey = process.env.UNIPILE_API_KEY?.trim();
  return apiKey ? { apiKey, accountId: channel.accountId } : null;
}

function driveFolder(): string | null {
  return process.env.GOOGLE_DRIVE_FOLDER_CALL_RECORDINGS?.trim() || null;
}

async function blocksOf(channelId: string) {
  return prisma.commsBlock.findMany({ where: { channelId }, select: { kind: true, value: true, status: true } });
}

/// The conversation row for a Unipile chat, created on first sight. A chat
/// is read from Unipile only then, to learn its number, name and kind.
async function conversationFor(channel: CommsChannel, chatId: string, known?: PocChat | null) {
  const existing = await prisma.commsConversation.findUnique({
    where: { channelId_externalChatId: { channelId: channel.id, externalChatId: chatId } },
  });
  if (existing) return existing;
  const unipile = unipileFor(channel);
  let chat: PocChat | null = known ?? null;
  if (!chat && unipile) {
    try {
      chat = await getChat(unipile, chatId);
    } catch (err) {
      // 29.11.2026 (system issue, "unipile webhook: message.new"): a message
      // in a chat we do not know yet, and Unipile answers 404 for the chat
      // itself. It failed the whole webhook and raised a CRITICAL alert, for
      // a message the nightly run then stores anyway: it reads every chat
      // in Unipile's list it has not read before. Skipped here, with a line
      // in the log; any other refusal still fails as before.
      if (!(err instanceof UnipileError && err.status === 404)) throw err;
      console.warn("whatsapp-store: chat not found, left to the nightly run", { channelId: channel.id });
      return null;
    }
  }
  if (!chat || isHiddenChat(chat)) return null;
  try {
    return await prisma.commsConversation.create({
      data: {
        channelId: channel.id,
        externalChatId: chatId,
        isGroup: chat.type === "group",
        otherPhone: chatPhone(chat),
        name: chat.name,
        lastMessageAt: chat.lastMessageAt ? new Date(chat.lastMessageAt) : null,
      },
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return prisma.commsConversation.findUnique({
        where: { channelId_externalChatId: { channelId: channel.id, externalChatId: chatId } },
      });
    }
    throw err;
  }
}

export type IngestResult = "stored" | "exists" | "blocked" | "not-stored" | "skipped";

/// Keep one message. `chatId` is Unipile's chat id; the message is already
/// in our shape (toPocMessage).
export async function storeMessage(
  channel: CommsChannel,
  chatId: string,
  m: PocMessage,
  options: {
    knownChat?: PocChat | null;
    transcribe?: (transcriptId: string) => Promise<unknown>;
    /// 30.11.2026: false while loading history. An old voice message often
    /// has no audio left at WhatsApp, and Unipile takes about 30 seconds to
    /// say 404 for it (five such cost 2.5 minutes of the 30.11 run). The
    /// nightly copy step (lib/comms/maintenance.ts) copies it instead, with
    /// its own budget.
    copyVoice?: boolean;
  } = {},
): Promise<IngestResult> {
  if (!channel.storeEnabled) return "not-stored";
  const conversation = await conversationFor(channel, chatId, options.knownChat);
  if (!conversation) return "skipped";
  const state = blockStateFor(await blocksOf(channel.id), { phone: conversation.otherPhone, chatId });
  if (state === "blocked") return "blocked";
  const held = state === "pending";

  // A reaction is not a message: it changes the one it is on (13.11.2026).
  if (m.reactionTo) {
    await applyReaction(channel, conversation.id, chatId, m.reactionTo);
    return "skipped";
  }

  const exists = await prisma.commsMessage.findUnique({
    where: { conversationId_externalId: { conversationId: conversation.id, externalId: m.id } },
    select: { id: true, quotedExternalId: true },
  });
  if (exists) {
    // A message kept before replies were kept (13.11.2026) gets its quote
    // when Unipile sends it again.
    if (m.quoted && !exists.quotedExternalId) {
      await prisma.commsMessage.update({ where: { id: exists.id }, data: quoteColumns(m) });
    }
    // Reactions read again (a history load) are WhatsApp's own count.
    if (m.reactions?.length) {
      await prisma.commsMessage.update({ where: { id: exists.id }, data: { reactions: m.reactions as Prisma.InputJsonArray } });
    }
    return "exists";
  }

  const skipTranscript = !conversation.otherPhone ? false : await isAiExcludedNumber(conversation.otherPhone);
  let created;
  try {
    created = await prisma.commsMessage.create({
      data: {
        conversationId: conversation.id,
        externalId: m.id,
        at: new Date(m.timestamp),
        isSender: m.isSender,
        senderName: m.senderName,
        text: m.text,
        isDeleted: m.isDeleted,
        ...quoteColumns(m),
        ...detailColumns(m),
        forwarded: m.forwarded === true,
        held,
        attachments: {
          create: m.attachments
            .map((a, i) => ({ a, externalId: a.id ?? (a.contact ? `${CONTACT_ID_PREFIX}${i}` : null) }))
            .filter((x): x is { a: (typeof m.attachments)[number]; externalId: string } => x.externalId !== null)
            .map(({ a, externalId }) => ({
              externalId,
              type: a.type,
              mimetype: a.mimetype,
              contactName: a.contact?.name ?? null,
              contactPhones: a.contact?.phones ?? [],
              contactEmails: a.contact?.emails ?? [],
              contactOrg: a.contact?.organization ?? null,
              fileName: a.fileName ?? null,
              unavailable: a.unavailable === true,
              sticker: a.sticker === true,
              gif: a.gif === true,
              voiceNote: a.voiceNote,
              durationSec: a.duration ? Math.round(a.duration) : null,
              transcript: a.type === "audio" ? { create: { status: skipTranscript ? "SKIPPED" : "PENDING" } } : undefined,
            })),
        },
      },
      include: { attachments: { include: { transcript: true } } },
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") return "exists";
    throw err;
  }
  const at = new Date(m.timestamp);
  if (!conversation.lastMessageAt || at > conversation.lastMessageAt) {
    await prisma.commsConversation.update({ where: { id: conversation.id }, data: { lastMessageAt: at } });
  }

  // Voice messages: a copy in Drive, then the transcript (not while held).
  for (const a of created.attachments) {
    if (a.type !== "audio") continue;
    if (options.copyVoice !== false) await copyVoiceToDrive(channel, chatId, m.id, a.id);
    if (!held && a.transcript?.status === "PENDING" && options.transcribe) await options.transcribe(a.transcript.id);
  }
  return "stored";
}

/// The columns added 13.11.2026 for the rest of what WhatsApp shows.
function detailColumns(m: PocMessage) {
  return {
    isEdited: m.isEdited === true,
    eventType: m.event?.type ?? null,
    eventData: m.event ? (m.event.data as Prisma.InputJsonObject) : Prisma.DbNull,
    reactions: m.reactions?.length ? (m.reactions as Prisma.InputJsonArray) : Prisma.DbNull,
    mentions: m.mentions?.length ? (m.mentions as Prisma.InputJsonArray) : Prisma.DbNull,
    viewOnce: m.viewOnce === true,
    disappearing: m.disappearing === true,
    buttons: m.buttons ?? [],
  };
}

/// A reaction on a stored message. WhatsApp's own count is read again
/// when Unipile answers (so a reaction changed or taken back is right);
/// otherwise the reaction is added or taken off by one.
async function applyReaction(
  channel: CommsChannel,
  conversationId: string,
  chatId: string,
  r: NonNullable<PocMessage["reactionTo"]>,
) {
  const target = await prisma.commsMessage.findUnique({
    where: { conversationId_externalId: { conversationId, externalId: r.messageId } },
    select: { id: true, reactions: true },
  });
  if (!target) return;
  const unipile = unipileFor(channel);
  if (unipile) {
    try {
      const fresh = await getMessage(unipile, chatId, r.messageId);
      if (fresh) {
        await prisma.commsMessage.update({
          where: { id: target.id },
          data: { reactions: fresh.reactions?.length ? (fresh.reactions as Prisma.InputJsonArray) : Prisma.DbNull },
        });
        return;
      }
    } catch (err) {
      if (!(err instanceof UnipileError)) throw err;
    }
  }
  const list = readReactions(target.reactions);
  const at = list.findIndex((x) => x.reaction === r.reaction);
  if (r.removed) {
    if (at >= 0) list[at] = { ...list[at], count: list[at].count - 1 };
  } else if (at >= 0) list[at] = { ...list[at], count: list[at].count + 1 };
  else list.push({ reaction: r.reaction, count: 1 });
  const next = list.filter((x) => x.count > 0);
  await prisma.commsMessage.update({
    where: { id: target.id },
    data: { reactions: next.length ? (next as Prisma.InputJsonArray) : Prisma.DbNull },
  });
}

/// Stored reactions (JSON in the row), checked.
export function readReactions(v: unknown): PocReaction[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((x) => {
    const r = (x ?? {}) as { reaction?: unknown; count?: unknown };
    return typeof r.reaction === "string" && typeof r.count === "number" && r.count > 0 ? [{ reaction: r.reaction, count: r.count }] : [];
  });
}

function quoteColumns(m: PocMessage) {
  return {
    quotedExternalId: m.quoted?.id ?? null,
    quotedText: m.quoted?.text ?? null,
    quotedSenderName: m.quoted?.senderName ?? null,
    quotedKind: m.quoted?.kind ?? null,
  };
}

/// A voice message whose audio Unipile answers 404 for: shown as no longer
/// available, and left out of the nightly copy (lib/comms/maintenance.ts).
export async function markVoiceGone(attachmentId: string) {
  await prisma.commsAttachment.update({ where: { id: attachmentId }, data: { unavailable: true } });
}

export async function copyVoiceToDrive(channel: CommsChannel, chatId: string, messageId: string, attachmentId: string) {
  const folder = driveFolder();
  const unipile = unipileFor(channel);
  if (!folder || !unipile) return;
  // 27.11.2026: a copy that fails, or takes long, says so in the log (ids,
  // sizes and seconds only), so a voice message missing from Drive can be
  // traced, and a slow night explained.
  const started = Date.now();
  const seconds = () => Math.round((Date.now() - started) / 100) / 10;
  try {
    const audio = await fetchVoiceNote(unipile, chatId, messageId);
    if (!audio) return;
    const upload = await uploadLargeFileToDriveFolder({
      name: `whatsapp_${messageId}.ogg`,
      mimeType: audio.contentType,
      content: Buffer.from(audio.bytes),
      folderId: folder,
    });
    if (upload.ok && upload.fileId) {
      await prisma.commsAttachment.update({ where: { id: attachmentId }, data: { driveFileId: upload.fileId } });
      if (seconds() > 20) console.log("voice-copy: slow", { attachmentId, bytes: audio.bytes.byteLength, seconds: seconds() });
    } else {
      console.warn("voice-copy: Drive upload failed", { attachmentId, bytes: audio.bytes.byteLength, seconds: seconds() });
    }
  } catch (err) {
    // The audio stays reachable through Unipile; the nightly run tries the
    // copy again (lib/comms/maintenance.ts), and the player falls back to
    // Unipile.
    if (!(err instanceof UnipileError)) throw err;
    console.warn("voice-copy: Unipile refused", { attachmentId, status: err.status, seconds: seconds() });
    // 27.11.2026: a 404 is a voice message Unipile no longer has (ten from
    // September and October, loaded with the history). Tried again every
    // night, they took 92 seconds of the run, and the transcription another
    // 30 seconds each. Marked gone, as Unipile marks one WhatsApp lost.
    if (err.status === 404) await markVoiceGone(attachmentId);
  }
}

/// message.update: the text changed, or it was deleted for everyone. A
/// deletion only marks the message (13.11.2026, Ariel): what the other side
/// deletes in WhatsApp stays here, text, files and voice alike.
export async function updateStoredMessage(channel: CommsChannel, chatId: string, m: PocMessage): Promise<boolean> {
  const conversation = await prisma.commsConversation.findUnique({
    where: { channelId_externalChatId: { channelId: channel.id, externalChatId: chatId } },
  });
  if (!conversation) return false;
  // "נערכה" only when the text really changed, or WhatsApp says so
  // (13.11.2026): an update also comes for a deletion or a reaction.
  if (!m.isDeleted) {
    await prisma.commsMessage.updateMany({
      where: { conversationId: conversation.id, externalId: m.id, ...(m.isEdited ? {} : { NOT: { text: m.text } }) },
      data: { isEdited: true },
    });
  }
  const { count } = await prisma.commsMessage.updateMany({
    where: { conversationId: conversation.id, externalId: m.id },
    data: {
      // A deletion arrives with the text emptied; the kept text stays.
      ...(m.isDeleted ? { isDeleted: true } : { text: m.text }),
      // 13.11.2026: an update may carry WhatsApp's count of reactions.
      ...(m.reactions?.length ? { reactions: m.reactions as Prisma.InputJsonArray } : {}),
    },
  });
  return count > 0;
}

/// A message stored before forwards and contact cards were kept
/// (13.11.2026), filled in from a fresh read of it. Only adds: a quote or a
/// contact already there is left as it is.
export async function enrichStoredMessage(channelId: string, chatId: string, m: PocMessage): Promise<void> {
  const row = await prisma.commsMessage.findFirst({
    where: { externalId: m.id, conversation: { channelId, externalChatId: chatId } },
    select: {
      id: true,
      quotedExternalId: true,
      forwarded: true,
      attachments: { select: { id: true, externalId: true, contactName: true, contactPhones: true } },
    },
  });
  if (!row) return;
  const addQuote = Boolean(m.quoted && !row.quotedExternalId);
  const addForward = m.forwarded === true && !row.forwarded;
  if (addQuote || addForward) {
    await prisma.commsMessage.update({
      where: { id: row.id },
      data: { ...(addQuote ? quoteColumns(m) : {}), ...(addForward ? { forwarded: true } : {}) },
    });
  }
  for (const a of m.attachments) {
    if (!a.id || !a.contact) continue;
    const stored = row.attachments.find((s) => s.externalId === a.id);
    if (!stored || stored.contactName || stored.contactPhones.length > 0) continue;
    await prisma.commsAttachment.update({
      where: { id: stored.id },
      data: { contactName: a.contact.name, contactPhones: a.contact.phones },
    });
  }
}

/// message.delete. Marked, not erased (13.11.2026, Ariel): the text, the
/// files, a voice message's audio and transcript, and the quote of it in
/// replies all stay, and the screen says the message was deleted in
/// WhatsApp. Until then the text was cleared here too.
export async function deleteStoredMessage(channel: CommsChannel, chatId: string, messageId: string): Promise<boolean> {
  const conversation = await prisma.commsConversation.findUnique({
    where: { channelId_externalChatId: { channelId: channel.id, externalChatId: chatId } },
  });
  if (!conversation) return false;
  const { count } = await prisma.commsMessage.updateMany({
    where: { conversationId: conversation.id, externalId: messageId },
    data: { isDeleted: true },
  });
  return count > 0;
}

/// Everything kept from a number (or a group) on one channel, gone: the
/// rows, their transcripts (cascade), and the Drive copies.
async function purge(channelId: string, target: { kind: "PHONE" | "CHAT"; value: string }) {
  const where =
    target.kind === "PHONE" ? { channelId, otherPhone: target.value } : { channelId, externalChatId: target.value };
  const conversations = await prisma.commsConversation.findMany({ where, select: { id: true } });
  const ids = conversations.map((c) => c.id);
  if (ids.length === 0) return 0;
  const files = await prisma.commsAttachment.findMany({
    where: { message: { conversationId: { in: ids } }, driveFileId: { not: null } },
    select: { driveFileId: true },
  });
  for (const f of files) await removeDriveFileOrQueue(f.driveFileId!, "whatsapp-block");
  const { count } = await prisma.commsMessage.deleteMany({ where: { conversationId: { in: ids } } });
  await prisma.commsConversation.deleteMany({ where: { id: { in: ids } } });
  return count;
}

/// A refusal on the block list. The message stays as it was; the code is
/// for the screen (ADR 0006, domainErrors.comms.block.*).
export class BlockError extends DomainError {
  constructor(code: string, message: string) {
    super(code, message);
    this.name = "BlockError";
  }
}

type Actor = Pick<User, "id" | "role">;

async function channelOrThrow(channelId: string) {
  const channel = await prisma.commsChannel.findUnique({ where: { id: channelId } });
  if (!channel) throw new BlockError("comms.block.channelNotFound", "המספר המחובר לא נמצא.");
  return channel;
}

/// "לא לשמור שיחות עם המספר הזה". A manager's takes effect at once and
/// deletes what was kept; anyone else's holds the messages and waits for
/// a manager.
export async function requestBlock(
  actor: Actor,
  input: { channelId: string; kind: "PHONE" | "CHAT"; value: string; label: string | null },
) {
  const channel = await channelOrThrow(input.channelId);
  const manager = canManageClients(actor.role);
  if (!manager && channel.ownerUserId !== actor.id) throw new BlockError("comms.block.notYourNumber", "אפשר לחסום רק מספרים בשיחות של המספר שלך.");

  const status = manager ? "APPROVED" : "PENDING";
  const block = await prisma.commsBlock.upsert({
    where: { channelId_kind_value: { channelId: channel.id, kind: input.kind, value: input.value } },
    create: {
      channelId: channel.id,
      kind: input.kind,
      value: input.value,
      label: input.label,
      status,
      requestedById: actor.id,
      decidedById: manager ? actor.id : null,
      decidedAt: manager ? new Date() : null,
    },
    update: {
      status,
      label: input.label,
      requestedById: actor.id,
      requestedAt: new Date(),
      decidedById: manager ? actor.id : null,
      decidedAt: manager ? new Date() : null,
    },
  });

  let deleted = 0;
  let deletedCalls = 0;
  if (manager) {
    deleted = await purge(channel.id, input);
    // 14.11.2026: the same number's calls on the owner's Aloha line go too.
    if (input.kind === "PHONE") deletedCalls = await purgeBlockedCalls(channel.ownerUserId, input.value);
  } else await setHeld(channel.id, input, true);

  await recordAudit({
    actorId: actor.id,
    action: manager ? "comms_block.approved" : "comms_block.requested",
    entityType: "CommsBlock",
    entityId: block.id,
    after: { kind: input.kind, value: input.kind === "PHONE" ? maskPhone(input.value) : "group", deletedMessages: deleted, deletedCalls },
  });
  return { block, deleted };
}

async function setHeld(channelId: string, target: { kind: "PHONE" | "CHAT"; value: string }, held: boolean) {
  const where =
    target.kind === "PHONE" ? { channelId, otherPhone: target.value } : { channelId, externalChatId: target.value };
  await prisma.commsMessage.updateMany({ where: { conversation: where }, data: { held } });
}

/// A manager answers an employee's request.
export async function decideBlock(actor: Actor, blockId: string, approve: boolean) {
  if (!canManageClients(actor.role)) throw new BlockError("comms.block.managerDecides", "רק מנהל מחליט על חסימה.");
  const block = await prisma.commsBlock.findUnique({ where: { id: blockId } });
  if (!block || block.status !== "PENDING") throw new BlockError("comms.block.alreadyHandled", "הבקשה כבר טופלה.");
  await prisma.commsBlock.update({
    where: { id: blockId },
    data: { status: approve ? "APPROVED" : "REJECTED", decidedById: actor.id, decidedAt: new Date() },
  });
  const deleted = approve ? await purge(block.channelId, block) : 0;
  let deletedCalls = 0;
  if (approve && block.kind === "PHONE") {
    const channel = await prisma.commsChannel.findUnique({ where: { id: block.channelId }, select: { ownerUserId: true } });
    if (channel) deletedCalls = await purgeBlockedCalls(channel.ownerUserId, block.value);
  }
  if (!approve) await setHeld(block.channelId, block, false);
  await recordAudit({
    actorId: actor.id,
    action: approve ? "comms_block.approved" : "comms_block.rejected",
    entityType: "CommsBlock",
    entityId: blockId,
    after: { deletedMessages: deleted, deletedCalls },
  });
}

/// Only a manager lifts a block. What was deleted stays deleted.
export async function revokeBlock(actor: Actor, blockId: string) {
  if (!canManageClients(actor.role)) throw new BlockError("comms.block.managerRevokes", "רק מנהל מבטל חסימה.");
  const block = await prisma.commsBlock.findUnique({ where: { id: blockId } });
  if (!block || block.status !== "APPROVED") throw new BlockError("comms.block.notActive", "החסימה לא פעילה.");
  await prisma.commsBlock.update({ where: { id: blockId }, data: { status: "REVOKED", decidedById: actor.id, decidedAt: new Date() } });
  await recordAudit({ actorId: actor.id, action: "comms_block.revoked", entityType: "CommsBlock", entityId: blockId });
}

/// The setup screen's "התחל לשמור". Only the number's owner, or a manager.
export async function startStoring(actor: Actor, channelId: string) {
  const channel = await channelOrThrow(channelId);
  if (channel.ownerUserId !== actor.id && !canManageClients(actor.role)) throw new BlockError("comms.block.forbidden", "אין הרשאה.");
  await prisma.commsChannel.update({ where: { id: channelId }, data: { storeEnabled: true, storeStartedAt: new Date() } });
  await recordAudit({ actorId: actor.id, action: "comms_channel.store_started", entityType: "CommsChannel", entityId: channelId });
}

/// A message the webhook brings, stored or updated (16.12.2026). When it
/// fails, its chat is recorded for the nightly run to read again
/// (CommsRecheckChat), and the error goes on to the caller as before.
export async function storeIncoming(
  channel: CommsChannel,
  chatId: string,
  run: () => Promise<unknown>,
): Promise<void> {
  try {
    await run();
  } catch (err) {
    await prisma.commsRecheckChat
      .upsert({
        where: { channelId_externalChatId: { channelId: channel.id, externalChatId: chatId } },
        create: { channelId: channel.id, externalChatId: chatId },
        update: { failedAt: new Date() },
      })
      // The store's own error is the one the caller reports; this line
      // says the chat was not recorded for the nightly run.
      .catch((e) => console.warn("whatsapp-store: could not record the chat for the nightly run", e instanceof Error ? e.name : "error"));
    throw err;
  }
}

/// The first load, a little each night: for each chat in Unipile's list that
/// is not blocked and not loaded yet, its latest 100 messages.
export async function backfillChannel(
  channel: CommsChannel,
  options: { budgetMs: number; now?: () => number; transcribe?: (id: string) => Promise<unknown>; recheckWindowMs?: number },
) {
  const now = options.now ?? Date.now;
  const start = now();
  const unipile = unipileFor(channel);
  // 27.11.2026: `listed`, `blocked` and `loadedBefore` go into the nightly
  // summary, so a number with few loaded chats shows whether Unipile listed
  // few, or the chats were blocked (Ariel: Hadas and Maor had 13 and 8 after
  // a week).
  const result = {
    chats: 0,
    messages: 0,
    listed: 0,
    blocked: 0,
    loadedBefore: 0,
    // 27.11.2026: messages the webhook missed in a chat loaded before.
    recovered: 0,
    // 12.12.2026: chats read that left nothing to keep (no message came
    // back, or none is stored), recorded so the next night passes them over.
    readEmpty: 0,
    // Hidden chats (status, broadcast lists), never read.
    hidden: 0,
    // 17.12.2026: chats loaded before and read again tonight, each a
    // request against the account's quota before the history.
    rechecked: 0,
    stoppedBy: "done" as "done" | "budget" | "quota" | "not-configured",
  };
  if (!channel.storeEnabled || !unipile) return { ...result, stoppedBy: "not-configured" as const };

  let chats: PocChat[];
  try {
    chats = await loadBackfillChats(unipile);
  } catch (err) {
    if (err instanceof UnipileError && err.status === 429) return { ...result, stoppedBy: "quota" as const };
    throw err;
  }
  const blocks = await blocksOf(channel.id);
  const done = new Set(
    (
      await prisma.commsConversation.findMany({
        where: { channelId: channel.id, backfilledAt: { not: null } },
        select: { externalChatId: true },
      })
    ).map((c) => c.externalChatId),
  );
  // 16.12.2026: the chats where storing an incoming message failed.
  const recheck = new Set(
    (await prisma.commsRecheckChat.findMany({ where: { channelId: channel.id }, select: { externalChatId: true } })).map((r) => r.externalChatId),
  );
  // 12.12.2026: and the chats read before that left nothing to keep.
  // 18.12.2026: with the time they were read. Such a chat has no stored
  // message, so it looked missed every night and was read again: 15 of the
  // 17 chats read again on one number, before its history, which got 3.
  const readEmptyAt = new Map<string, Date>();
  for (const r of await prisma.commsReadChat.findMany({ where: { channelId: channel.id }, select: { externalChatId: true, readAt: true } })) {
    done.add(r.externalChatId);
    readEmptyAt.set(r.externalChatId, r.readAt);
  }
  // 27.11.2026: the counts cover the whole list before any chat is read.
  // Counted as the loop went, a run stopped by its budget reported only the
  // chats it reached (Ariel's number: 2 loaded before, of 98 listed, when 43
  // of its newest 100 were already loaded).
  result.listed = chats.length;
  const latestStored = await latestStoredMessageAt(channel.id);
  for (const [chatId, at] of readEmptyAt) {
    const stored = latestStored.get(chatId);
    if (!stored || at > stored) latestStored.set(chatId, at);
  }
  const pending: PocChat[] = [];
  const missed: PocChat[] = [];
  for (const chat of chats) {
    const blocked = blockStateFor(blocks, { phone: chatPhone(chat), chatId: chat.id }) === "blocked";
    if (isHiddenChat(chat)) {
      result.hidden += 1;
      continue;
    }
    if (done.has(chat.id)) {
      result.loadedBefore += 1;
      // 27.11.2026 (silent failures audit): a chat was read once and then
      // left to the webhook, so a message the webhook failed to store was
      // lost for good. A chat whose newest message in Unipile is later than
      // the newest one stored is read again; storeMessage skips what it has.
      // 10.12.2026: and so is a chat with a message in the last day. A
      // message the webhook failed to store in a chat that went on after it
      // left the chat's newest message stored, and the check above passed it
      // over (8.12, 16:12: Unipile did not answer for 5 seconds, 7 messages,
      // none stored, none recovered).
      // 16.12.2026: the day's active chats are no longer all read again:
      // only a chat where storing failed (recheck), and, in a run started by
      // hand with a window, the chats active in it (#721).
      const again =
        missedSince(chat, latestStored.get(chat.id)) ||
        recheck.has(chat.id) ||
        (options.recheckWindowMs !== undefined && activeWithin(chat, Date.now(), options.recheckWindowMs));
      if (!blocked && again) missed.push(chat);
    } else if (blocked) result.blocked += 1;
    else pending.push(chat);
  }
  // Missed messages first: they are recent, and the history can wait a night.
  for (const chat of missed) {
    if (now() - start > options.budgetMs) return await finishWithRecovered(channel, result, "budget");
    let recent: PocMessage[];
    try {
      recent = await listMessages(unipile, chat.id, 100);
    } catch (err) {
      if (err instanceof UnipileError && err.status === 429) return await finishWithRecovered(channel, result, "quota");
      throw err;
    }
    result.rechecked += 1;
    for (const m of recent) {
      if (now() - start > options.budgetMs) return await finishWithRecovered(channel, result, "budget");
      if ((await storeMessage(channel, chat.id, m, { knownChat: chat, transcribe: options.transcribe, copyVoice: false })) === "stored") result.recovered += 1;
    }
    // Read through: no longer waiting to be read again.
    if (recheck.has(chat.id)) await prisma.commsRecheckChat.deleteMany({ where: { channelId: channel.id, externalChatId: chat.id } });
    // 17.12.2026: and not read again until Unipile shows later activity.
    const listedAt = chat.lastMessageAt ? new Date(chat.lastMessageAt) : null;
    if (listedAt && !Number.isNaN(listedAt.getTime())) {
      const { count } = await prisma.commsConversation.updateMany({
        where: { channelId: channel.id, externalChatId: chat.id },
        data: { recheckedThrough: listedAt },
      });
      // 18.12.2026: a chat read before with nothing to keep has no
      // conversation row; its read time moves instead.
      if (count === 0) {
        await prisma.commsReadChat.updateMany({
          where: { channelId: channel.id, externalChatId: chat.id },
          data: { readAt: new Date(now()) },
        });
      }
    }
  }
  for (const chat of pending) {
    if (now() - start > options.budgetMs) return await finishWithRecovered(channel, result, "budget");
    let messages: PocMessage[];
    try {
      messages = await listMessages(unipile, chat.id, 100);
    } catch (err) {
      if (err instanceof UnipileError && err.status === 429) return await finishWithRecovered(channel, result, "quota");
      throw err;
    }
    // 27.11.2026: the budget is checked between messages too. One chat of
    // 90 messages, voice messages copied to Drive as it went, kept this step
    // at 205 seconds against a 10-second share. A chat cut short is not
    // marked loaded; the next night lists it again and skips what is stored.
    let cut = false;
    for (const m of messages) {
      if (now() - start > options.budgetMs) {
        cut = true;
        break;
      }
      if ((await storeMessage(channel, chat.id, m, { knownChat: chat, transcribe: options.transcribe, copyVoice: false })) === "stored") result.messages += 1;
    }
    if (cut) return await finishWithRecovered(channel, result, "budget");
    const { count: marked } = await prisma.commsConversation.updateMany({
      where: { channelId: channel.id, externalChatId: chat.id },
      data: { backfilledAt: new Date() },
    });
    // 12.12.2026: no conversation row, so nothing was kept from this chat.
    // Recorded, or it is read again every night and uses the quota first.
    if (recheck.has(chat.id)) await prisma.commsRecheckChat.deleteMany({ where: { channelId: channel.id, externalChatId: chat.id } });
    if (marked === 0) {
      await prisma.commsReadChat.upsert({
        where: { channelId_externalChatId: { channelId: channel.id, externalChatId: chat.id } },
        create: { channelId: channel.id, externalChatId: chat.id },
        update: { readAt: new Date() },
      });
      result.readEmpty += 1;
    }
    result.chats += 1;
  }
  // 27.11.2026: the whole list went through, so the setup screen says the
  // history is loaded instead of offering to load more.
  if (!channel.historyLoadedAt) await prisma.commsChannel.update({ where: { id: channel.id }, data: { historyLoadedAt: new Date() } });
  return await finishWithRecovered(channel, result, "done");
}

/// A minute of slack: a message the webhook is storing right now is not missed.
const MISSED_SLACK_MS = 60_000;

/// Whether Unipile has a message in this chat newer than the newest stored.
/// A day and two hours: the run is nightly, and a little overlap covers a
/// run that started late.
export const RECHECK_ACTIVE_MS = 26 * 60 * 60 * 1000;

/// A chat with a message in a window: read again in a run started by hand
/// with one (#721). Since 16.12.2026 not every night.
export function activeWithin(chat: Pick<PocChat, "lastMessageAt">, nowMs: number, windowMs = RECHECK_ACTIVE_MS): boolean {
  if (!chat.lastMessageAt) return false;
  const listed = new Date(chat.lastMessageAt).getTime();
  return !Number.isNaN(listed) && nowMs - listed <= windowMs;
}

/// A run started by hand may look further back, to recover messages lost
/// before the last day (10.12.2026: the 7 of 8.12): `?whatsappRecheckHours=`
/// on the nightly route, from 1 to 168 hours. Anything else is the default.
export function recheckWindowFrom(url: string): number | undefined {
  const raw = new URL(url).searchParams.get("whatsappRecheckHours");
  if (raw === null) return undefined;
  const hours = Number(raw);
  if (!Number.isInteger(hours) || hours < 1 || hours > 168) return undefined;
  return hours * 60 * 60 * 1000;
}

export function missedSince(chat: Pick<PocChat, "lastMessageAt">, storedLatest: Date | undefined): boolean {
  if (!chat.lastMessageAt) return false;
  const listed = new Date(chat.lastMessageAt).getTime();
  if (Number.isNaN(listed)) return false;
  return !storedLatest || listed > storedLatest.getTime() + MISSED_SLACK_MS;
}

/// The newest stored message of each of the channel's chats. Not the
/// conversation's lastMessageAt, which starts from Unipile's own list.
/// 17.12.2026: or, when later, the time the nightly run last read the chat
/// again through (recheckedThrough), so a chat whose last event is not kept
/// as a message is not read again every night.
async function latestStoredMessageAt(channelId: string): Promise<Map<string, Date>> {
  const rows = await prisma.commsMessage.groupBy({
    by: ["conversationId"],
    where: { conversation: { channelId } },
    _max: { at: true },
  });
  const conversations = await prisma.commsConversation.findMany({
    where: { id: { in: rows.map((r) => r.conversationId) } },
    select: { id: true, externalChatId: true },
  });
  const chatOf = new Map(conversations.map((c) => [c.id, c.externalChatId]));
  const out = new Map<string, Date>();
  for (const r of rows) {
    const chatId = chatOf.get(r.conversationId);
    if (chatId && r._max.at) out.set(chatId, r._max.at);
  }
  const rechecked = await prisma.commsConversation.findMany({
    where: { channelId, recheckedThrough: { not: null } },
    select: { externalChatId: true, recheckedThrough: true },
  });
  for (const c of rechecked) {
    const stored = out.get(c.externalChatId);
    if (c.recheckedThrough && (!stored || c.recheckedThrough > stored)) out.set(c.externalChatId, c.recheckedThrough);
  }
  return out;
}

/// From this many recovered messages on one number in one night, the live
/// path is not just missing the odd message: it is missing most of them
/// (234 and 134 a night on one number, 28-29.11.2026). The issue is then
/// critical, so the admins hear of it the first morning by email, instead
/// of the notice waiting on the screen.
export const RECOVERED_ALERT_AT = 20;

/// Recovered messages are a sign the live path is losing them: a system
/// issue per number. A notice while they are few, since they are now
/// stored; critical from RECOVERED_ALERT_AT.
async function finishWithRecovered<R extends { recovered: number; stoppedBy: string }>(
  channel: CommsChannel,
  result: R,
  stoppedBy: "done" | "budget" | "quota",
): Promise<R> {
  if (result.recovered > 0) {
    await reportIssue({
      area: "comms",
      key: `whatsapp-recovered:${channel.id}`,
      title: `ריצת הלילה השלימה ${result.recovered} הודעות WhatsApp שה-webhook לא שמר`,
      detail: `channel ${channel.id}`,
      severity: result.recovered >= RECOVERED_ALERT_AT ? "CRITICAL" : "WARNING",
    });
  }
  return { ...result, stoppedBy };
}

/// A webhook event body, read into what storeMessage needs.
export function readMessageEvent(payload: unknown): { chatId: string; message: PocMessage | null; messageId: string | null } | null {
  const p = payload as { chat_id?: unknown; id?: unknown } | null;
  if (!p || typeof p.chat_id !== "string" || !p.chat_id) return null;
  return {
    chatId: p.chat_id,
    message: toPocMessage(p as Parameters<typeof toPocMessage>[0]),
    messageId: typeof p.id === "string" ? p.id : null,
  };
}

const RETENTION_MS = 365 * 24 * 60 * 60 * 1000;

/// The retention the spec sets, for WhatsApp: a voice message's audio is
/// removed from Drive after 12 months (the transcript stays), and a
/// conversation that belongs to no client and has been quiet for 12 months
/// is removed entirely.
export async function sweepWhatsappRetention(now = new Date()) {
  const cutoff = new Date(now.getTime() - RETENTION_MS);
  const oldAudio = await prisma.commsAttachment.findMany({
    where: { driveFileId: { not: null }, message: { at: { lt: cutoff } } },
    select: { id: true, driveFileId: true },
    take: 200,
  });
  let audioRemoved = 0;
  for (const a of oldAudio) {
    if (!(await removeDriveFile(a.driveFileId!)).ok) continue;
    await prisma.commsAttachment.update({ where: { id: a.id }, data: { driveFileId: null } });
    audioRemoved += 1;
  }

  const quiet = await prisma.commsConversation.findMany({
    where: { lastMessageAt: { lt: cutoff }, groupClientId: null },
    select: { id: true, otherPhone: true },
    take: 500,
  });
  const phones = quiet.map((c) => c.otherPhone).filter((p): p is string => Boolean(p));
  const owned = phones.length
    ? new Set(
        (
          await prisma.person.findMany({
            where: { deletedAt: null, phones: { hasSome: phones }, contacts: { some: { deletedAt: null } } },
            select: { phones: true },
          })
        ).flatMap((p) => p.phones),
      )
    : new Set<string>();
  const doomed = quiet.filter((c) => !c.otherPhone || !owned.has(c.otherPhone)).map((c) => c.id);
  if (doomed.length) {
    const files = await prisma.commsAttachment.findMany({
      where: { message: { conversationId: { in: doomed } }, driveFileId: { not: null } },
      select: { driveFileId: true },
    });
    for (const f of files) await removeDriveFileOrQueue(f.driveFileId!, "whatsapp-quiet-conversation");
    await prisma.commsConversation.deleteMany({ where: { id: { in: doomed } } });
  }
  if (audioRemoved || doomed.length) {
    await recordAudit({
      actorId: null,
      action: "comms_whatsapp.retention_sweep",
      entityType: "CommsConversation",
      entityId: null,
      after: { audioRemoved, conversationsRemoved: doomed.length },
    });
  }
  return { audioRemoved, conversationsRemoved: doomed.length };
}
