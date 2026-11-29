import "server-only";
import type { User } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { DomainError } from "@/lib/domain-error";
import { recordAudit } from "@/lib/app-auth/audit";
import { appBaseUrl } from "@/lib/email-templates";
import { normalizePhone } from "@/lib/contact-normalize";
import { blockStateFor } from "@/lib/comms/visibility";
import { maskPhone } from "@/lib/whatsapp-poc/access";
import { readPocConfig, sendTextToPhone } from "@/lib/whatsapp-poc/unipile";
import { sendClientEmail } from "@/lib/client-mailbox/write";
import { assignableUsers } from "@/lib/app-domain/tasks";
import { listAccessibleClients } from "@/lib/app-domain/clients";
import { MAX_SHARE_NOTE, shareBody, shareFacts, shareSubject, type ShareChannels } from "@/lib/task-share-message";

export type { ShareChannels };

// "שיתוף" on a task, sent from Ankora (29.11.2026, Ariel).
//
// Until now the panel only opened a draft (wa.me, a Gmail compose tab) and
// the sharer pressed send. Since then each person can connect their own
// WhatsApp number (CommsChannel) and their own mailbox ("התיבות שלי",
// MailChannel), and both can send. So:
//
// - WhatsApp goes out from the sharer's own connected number, to the
//   colleague's number: the one on their profile, or else the number they
//   connected to Ankora (Hadas had connected hers and never typed it on
//   the profile, so the button was off).
// - Email goes out from the sharer's own connected mailbox, as a real mail
//   from them, with the Hebrew right to left (htmlFromText).
// - A sharer with neither connected still gets the drafts, on the screen.
//
// The message is the sharer's, never the system's: nothing here sends from
// a shared or a client's account. Only to a colleague who works on the
// task's client (assignableUsers), never to a client or an outside number.

export type ShareChannel = "whatsapp" | "email";

/// What the sharer can send from directly. The screen shows a send button
/// for each, and the draft for the rest.
export async function shareChannelsFor(actor: Pick<User, "id" | "email">): Promise<ShareChannels> {
  const [channel, mailbox] = await Promise.all([ownWhatsappChannel(actor.id), ownMailbox(actor)]);
  return { whatsapp: channel !== null && Boolean(readPocConfig().apiKey), mailbox };
}

/// Each colleague's WhatsApp number: the one on their profile, or else the
/// number they connected to Ankora. Null when neither.
export async function shareNumbers(userIds: string[]): Promise<Map<string, string | null>> {
  if (userIds.length === 0) return new Map();
  const [users, channels] = await Promise.all([
    prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, whatsappNumber: true } }),
    prisma.commsChannel.findMany({
      where: { ownerUserId: { in: userIds }, phone: { not: null } },
      select: { ownerUserId: true, phone: true },
      orderBy: { createdAt: "asc" },
    }),
  ]);
  const connected = new Map<string, string>();
  for (const c of channels) if (c.phone && !connected.has(c.ownerUserId)) connected.set(c.ownerUserId, c.phone);
  const out = new Map<string, string | null>();
  for (const u of users) {
    const profile = u.whatsappNumber?.trim() || null;
    out.set(u.id, (profile && normalizePhone(profile)) || connected.get(u.id) || null);
  }
  return out;
}

async function ownWhatsappChannel(userId: string) {
  return prisma.commsChannel.findFirst({ where: { ownerUserId: userId }, orderBy: { createdAt: "asc" }, select: { id: true, accountId: true } });
}

/// The sharer's own Ankora mailbox: one connected on "התיבות שלי" that is
/// not a client's, their work address first. A mailbox that is also a
/// client's connected mailbox follows the client's rules and is not used.
async function ownMailbox(actor: Pick<User, "id" | "email">): Promise<string | null> {
  const rows = await prisma.mailChannel.findMany({ where: { ownerUserId: actor.id, clientId: null }, select: { accountId: true, address: true }, orderBy: { createdAt: "asc" } });
  if (rows.length === 0) return null;
  const shared = new Set(
    (await prisma.clientConnection.findMany({ where: { kind: "UNIPILE_MAIL", revokedAt: null, unipileAccountId: { in: rows.map((r) => r.accountId) } }, select: { unipileAccountId: true } })).map((c) => c.unipileAccountId),
  );
  const usable = rows.filter((r) => !shared.has(r.accountId));
  const work = actor.email.toLowerCase();
  return (usable.find((r) => r.address.toLowerCase() === work) ?? usable[0])?.address ?? null;
}

export type ShareResult = {
  channel: ShareChannel;
  to: string;
  /// The mailbox it was sent from, for email.
  from: string | null;
};

/// Sends the task to a colleague, from the sharer's own number or mailbox.
export async function shareTask(
  actor: User,
  input: { taskId: string; recipientId: string; channel: ShareChannel; note?: string },
): Promise<ShareResult> {
  const note = (input.note ?? "").trim();
  if (note.length > MAX_SHARE_NOTE) {
    throw new DomainError("taskShare.noteTooLong", `ההערה ארוכה מדי. עד ${MAX_SHARE_NOTE} תווים.`, { max: MAX_SHARE_NOTE });
  }
  const task = await prisma.task.findFirst({
    where: { id: input.taskId, deletedAt: null },
    select: { id: true, title: true, status: true, priority: true, dueDate: true, clientId: true, client: { select: { name: true } } },
  });
  const accessible = task ? await listAccessibleClients(actor) : [];
  if (!task || !accessible.some((c) => c.id === task.clientId)) {
    throw new DomainError("tasks.notFound", "המשימה לא נמצאה.");
  }
  if (!input.recipientId) throw new DomainError("taskShare.noRecipient", "בוחרים למי לשלוח.");
  if (input.recipientId === actor.id) throw new DomainError("taskShare.self", "אי אפשר לשלוח את המשימה לעצמך.");
  const recipient = (await assignableUsers(actor, task.clientId)).find((p) => p.id === input.recipientId);
  if (!recipient) {
    throw new DomainError("taskShare.notOnClient", "אפשר לשתף רק עם מי שעובד על הלקוח של המשימה.");
  }

  const facts = shareFacts({
    title: task.title,
    clientName: task.client.name,
    status: task.status,
    priority: task.priority,
    dueDate: task.dueDate?.toISOString() ?? null,
  });
  const body = shareBody(facts, `${appBaseUrl()}/app/tasks/${task.id}`, recipient.name, note);

  if (input.channel === "whatsapp") {
    const channel = await ownWhatsappChannel(actor.id);
    const apiKey = readPocConfig().apiKey;
    if (!channel || !apiKey) {
      throw new DomainError("taskShare.noWhatsappChannel", "אין לך מספר וואטסאפ מחובר לאנקורה, ולכן ההודעה לא יכולה לצאת מכאן. אפשר לפתוח אותה בוואטסאפ שלך ולשלוח משם.");
    }
    const phone = (await shareNumbers([recipient.id])).get(recipient.id) ?? null;
    if (!phone) {
      throw new DomainError("taskShare.noRecipientNumber", `ל${recipient.name} אין מספר וואטסאפ באנקורה: לא בפרופיל ולא מספר מחובר. אפשר לשלוח במייל.`, { name: recipient.name });
    }
    const blocks = await prisma.commsBlock.findMany({ where: { channelId: channel.id }, select: { kind: true, value: true, status: true } });
    if (blockStateFor(blocks, { phone, chatId: "" }) !== "none") {
      throw new DomainError("taskShare.blocked", `המספר של ${recipient.name} ברשימת החסימה של המספר שלך, ולכן לא שולחים אליו מאנקורה. אפשר לשלוח במייל.`, { name: recipient.name });
    }
    const chatId = await sendTextToPhone({ apiKey, accountId: channel.accountId }, phone, body);
    if (!chatId) {
      throw new DomainError("taskShare.notOnWhatsapp", `המספר של ${recipient.name} לא נמצא בוואטסאפ. אפשר לשלוח במייל.`, { name: recipient.name });
    }
    await recordAudit({
      actorId: actor.id,
      action: "task.shared",
      entityType: "Task",
      entityId: task.id,
      clientId: task.clientId,
      // Who and how, never the text.
      after: { channel: "whatsapp", recipientId: recipient.id, to: maskPhone(phone), noteLength: note.length },
    });
    return { channel: "whatsapp", to: recipient.name, from: null };
  }

  const mailbox = await ownMailbox(actor);
  if (!mailbox) {
    throw new DomainError("taskShare.noMailbox", "אין לך תיבת דואר מחוברת ב\"התיבות שלי\", ולכן המייל לא יכול לצאת מכאן. אפשר לפתוח טיוטה ב-Gmail.");
  }
  await sendClientEmail(actor, null, { mailbox, to: [recipient.email], subject: shareSubject(facts), text: body, userAskedToSend: true });
  await recordAudit({
    actorId: actor.id,
    action: "task.shared",
    entityType: "Task",
    entityId: task.id,
    clientId: task.clientId,
    after: { channel: "email", recipientId: recipient.id, from: mailbox, noteLength: note.length },
  });
  return { channel: "email", to: recipient.name, from: mailbox };
}
