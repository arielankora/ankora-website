import "server-only";
import { afterResponse } from "@/lib/after-response";
import { DomainError, type DomainErrorValues } from "@/lib/domain-error";
import { parseEmailList, parsePhoneList, parseSendMode, type SendMode } from "./access";
import { NO_NAME } from "./inbox";

// WhatsApp POC (31.10.2026): a thin, read-mostly client for the Unipile v2
// API. Nothing is stored: every screen load reads the chats live, so the
// POC adds no table, no migration and no copy of anyone's messages.
//
// Configuration, all in the deployment's environment:
// - UNIPILE_API_KEY: preferably a scoped Account API key that reaches only
//   the one WhatsApp account below (Unipile v2 "Scopes").
// - UNIPILE_WHATSAPP_ACCOUNT_ID: "acc_...".
// - WHATSAPP_POC_VIEWERS: addresses that may open the screen.
// - WHATSAPP_POC_SEND_TO: the test numbers, used only when
//   WHATSAPP_POC_SEND_MODE is "test" (5.11.2026: replies are open by default).
// Missing values leave the screen in a "not configured" state; they never
// fall back to something wider.

const BASE_URL = "https://api.unipile.com/v2";
const TIMEOUT_MS = 15_000;

export type PocConfig = {
  apiKey: string | null;
  accountId: string | null;
  viewers: string[];
  sendTo: string[];
  sendMode: SendMode;
  /// Stage 2: the aloha@ mailbox as a Unipile account ("acc_...").
  mailAccountId: string | null;
  /// Stage 2: Ankora's own number on the Aloha line, to tell incoming
  /// calls from outgoing ones.
  lineNumber: string | null;
  /// Every number of ours on the Aloha line (ALOHA_LINE_NUMBER may list
  /// several, comma separated). lineNumber is the first of them.
  lineNumbers: string[];
  /// Stage 2: transcription is offered only when this is set.
  hasOpenAiKey: boolean;
};

function accountIdFrom(raw: string | undefined): string | null {
  const value = raw?.trim() || "";
  return /^acc_[A-Za-z0-9]+$/.test(value) ? value : null;
}

export function readPocConfig(): PocConfig {
  const apiKey = process.env.UNIPILE_API_KEY?.trim() || null;
  return {
    apiKey,
    accountId: accountIdFrom(process.env.UNIPILE_WHATSAPP_ACCOUNT_ID),
    viewers: parseEmailList(process.env.WHATSAPP_POC_VIEWERS),
    sendTo: parsePhoneList(process.env.WHATSAPP_POC_SEND_TO),
    sendMode: parseSendMode(process.env.WHATSAPP_POC_SEND_MODE),
    mailAccountId: accountIdFrom(process.env.ALOHA_UNIPILE_ACCOUNT_ID),
    lineNumber: parsePhoneList(process.env.ALOHA_LINE_NUMBER)[0] ?? null,
    lineNumbers: parsePhoneList(process.env.ALOHA_LINE_NUMBER),
    hasOpenAiKey: Boolean(process.env.OPENAI_API_KEY?.trim()),
  };
}

export function isConfigured(config: PocConfig): config is PocConfig & { apiKey: string; accountId: string } {
  return Boolean(config.apiKey && config.accountId);
}

export type PocChat = {
  id: string;
  name: string;
  type: "1to1" | "group" | "channel" | string;
  phone: string | null;
  unreadCount: number;
  lastMessageAt: string | null;
  lastMessagePreview: string | null;
  /// Set when the preview is a word for an attachment (stored chats).
  lastMessageKind?: "voice" | "file" | null;
  /// Unipile's is_readonly: WhatsApp will not take a message here (an
  /// announcement group where only admins write, for one).
  readOnly?: boolean;
  /// A stored group a person assigned to a client (CommsConversation.groupClientId).
  groupClient?: { id: string; name: string } | null;
};

export type PocAttachment = {
  id: string | null;
  type: string;
  mimetype: string | null;
  voiceNote: boolean;
  /// Seconds, for audio.
  duration: number | null;
  /// A shared contact (13.11.2026): its name and numbers, shown as a card
  /// in the chat, as WhatsApp does, and not as a file to download.
  contact?: PocContact | null;
  /// 13.11.2026: the file's own name, for the download.
  fileName?: string | null;
  /// Unipile says the file is gone from WhatsApp's servers.
  unavailable?: boolean;
  /// An image that is a sticker, a video that is a GIF.
  sticker?: boolean;
  gif?: boolean;
};

/// The stored id of a contact card that came without one of its own (inside
/// a forwarded message): never sent to Unipile, never offered as a file.
export const CONTACT_ID_PREFIX = "contact-";

export type PocContact = { name: string | null; phones: string[]; emails?: string[]; organization?: string | null };

/// A WhatsApp event shown as a line in the timeline (13.11.2026): a call
/// (missed, started, ended, rejected) or a change in a group. `type` is
/// Unipile's event_type; `data` its event_metadata, flattened.
export type PocEvent = { type: number; data: Record<string, string | number | boolean> };

/// Unipile's event types shown in the timeline. 0 (unknown) and 17 (a
/// content mention) are not; 8 (a reaction) changes another message.
export const CALL_EVENTS = [9, 10, 11, 12] as const;
const SHOWN_EVENTS = new Set([1, 2, 3, 4, 5, 6, 7, 9, 10, 11, 12, 13, 14, 15, 16]);
export const REACTION_EVENT = 8;

export type PocReaction = { reaction: string; count: number };
/// A mention in the text: where it is, and whom it names (a WhatsApp id).
export type PocMention = { start: number; length: number; userId: string | null };

export type PocMessage = {
  id: string;
  text: string;
  timestamp: string;
  isSender: boolean;
  senderName: string | null;
  attachments: PocAttachment[];
  isDeleted: boolean;
  /// The message this one answers (WhatsApp's reply), when it is one.
  quoted: PocQuote | null;
  /// It was forwarded from another chat (13.11.2026).
  forwarded?: boolean;
  /// 13.11.2026, the rest of what WhatsApp shows:
  isEdited?: boolean;
  event?: PocEvent | null;
  /// A reaction event: the emoji on another message, not a message itself.
  reactionTo?: { messageId: string; reaction: string; removed: boolean } | null;
  reactions?: PocReaction[];
  mentions?: PocMention[];
  /// Media that may be opened once ("view once").
  viewOnce?: boolean;
  /// In a chat whose messages WhatsApp deletes after a while. Kept here.
  disappearing?: boolean;
  /// A business message's buttons, by label.
  buttons?: string[];
};

/// What WhatsApp shows of the message a reply answers (13.11.2026, Ariel):
/// a reply of "." meant nothing on the screen without it.
export type PocQuote = {
  /// The quoted message's id: the same id a message has in this chat.
  id: string;
  text: string;
  senderName: string | null;
  /// The quoted message's first attachment, when it has no text to show:
  /// "voice" for a voice message, otherwise the attachment type.
  kind: string | null;
};

/// What to tell a person when Unipile answers 429.
///
/// 1.11.2026: Unipile's 429 is not always a short burst limit. On the chat
/// list it was a quota: "We only allow 100 requests. Retry in 15 hours."
/// Telling someone to try again in a minute was wrong for most of a day,
/// so the wait Unipile states is passed on when there is one.
export function rateLimitMessage(title: unknown): string {
  const t = typeof title === "string" ? title : "";
  const m = /retry in (\d+)\s*(second|minute|hour|day)s?/i.exec(t);
  if (!m) return "Unipile מגביל כרגע את קצב הבקשות. נסו שוב בעוד דקה.";
  const n = Number(m[1]);
  const unit = { second: "שניות", minute: "דקות", hour: "שעות", day: "ימים" }[m[2].toLowerCase() as "second" | "minute" | "hour" | "day"];
  return `המכסה של Unipile לבקשה הזו נוצלה, והיא תתחדש בעוד כ-${n} ${unit}. אפשר עדיין לפתוח שיחה לפי מספר.`;
}

/// The same, as a code for the screen (ADR 0006): messages
/// domainErrors.comms.unipileRateLimited and comms.unipileQuota.<unit>.
function rateLimitCode(title: unknown): { code: string; values: DomainErrorValues } {
  const t = typeof title === "string" ? title : "";
  const m = /retry in (\d+)\s*(second|minute|hour|day)s?/i.exec(t);
  if (!m) return { code: "comms.unipileRateLimited", values: {} };
  return { code: `comms.unipileQuota.${m[2].toLowerCase()}`, values: { count: Number(m[1]) } };
}

export async function rateLimitError(response: Response): Promise<UnipileError> {
  let title: unknown = null;
  try {
    title = ((await response.json()) as { title?: unknown } | null)?.title;
  } catch {
    // No body, or not JSON: the generic message stands.
  }
  const { code, values } = rateLimitCode(title);
  return new UnipileError(rateLimitMessage(title), 429, code, values);
}

/// A refusal or fault from Unipile. The message stays the Hebrew sentence it
/// always was; the code lets a screen word it in the reader's language
/// (ADR 0006). Without a code, the status decides it: no answer, or the
/// status Unipile returned.
export class UnipileError extends DomainError {
  constructor(
    message: string,
    readonly status: number | null,
    code?: string,
    values?: DomainErrorValues,
  ) {
    super(
      code ?? (status === null ? "comms.unipileNoAnswer" : "comms.unipileStatus"),
      message,
      values ?? (code || status === null ? {} : { status: String(status) }),
    );
    this.name = "UnipileError";
  }
}

async function call(
  config: { apiKey: string; accountId: string },
  path: string,
  init?: { method?: "GET" | "POST" | "PATCH"; query?: Record<string, string>; body?: unknown },
): Promise<unknown> {
  const url = new URL(`${BASE_URL}/${config.accountId}${path}`);
  for (const [k, v] of Object.entries(init?.query ?? {})) url.searchParams.set(k, v);
  let response: Response;
  try {
    response = await fetch(url, {
      method: init?.method ?? "GET",
      headers: {
        "X-API-KEY": config.apiKey,
        accept: "application/json",
        ...(init?.body !== undefined ? { "content-type": "application/json" } : {}),
      },
      body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new UnipileError("Unipile לא ענה.", null);
  }
  if (!response.ok) {
    // The body can echo identifiers; it is not shown or logged.
    if (response.status === 429) throw await rateLimitError(response);
    throw new UnipileError(`Unipile החזיר שגיאה ${response.status}.`, response.status);
  }
  return response.json();
}

type RawChat = {
  id?: unknown;
  name?: unknown;
  type?: unknown;
  unread_count?: unknown;
  is_readonly?: unknown;
  last_message_timestamp?: unknown;
  last_message?: { text?: unknown } | null;
  user?: { public_identifier?: unknown; display_name?: unknown } | null;
};

function str(v: unknown): string | null {
  return typeof v === "string" && v.length > 0 ? v : null;
}

export function toPocChat(raw: RawChat): PocChat | null {
  const id = str(raw.id);
  if (!id) return null;
  const type = str(raw.type) ?? "1to1";
  return {
    id,
    name: str(raw.name) ?? str(raw.user?.display_name) ?? NO_NAME,
    type,
    phone: type === "1to1" ? str(raw.user?.public_identifier) : null,
    unreadCount: typeof raw.unread_count === "number" ? raw.unread_count : 0,
    lastMessageAt: str(raw.last_message_timestamp),
    lastMessagePreview: str(raw.last_message?.text),
    ...(raw.is_readonly === true ? { readOnly: true } : {}),
  };
}

type RawAttachment = {
  id?: unknown;
  type?: unknown;
  mimetype?: unknown;
  voice_note?: unknown;
  duration?: unknown;
  content?: unknown;
  display_name?: unknown;
  phones?: unknown;
  emails?: unknown;
  organization?: unknown;
  filename?: unknown;
  is_unavailable?: unknown;
  sticker?: unknown;
  gif?: unknown;
};

type RawMessage = {
  id?: unknown;
  text?: unknown;
  timestamp?: unknown;
  is_sender?: unknown;
  is_deleted?: unknown;
  is_event?: unknown;
  is_edited?: unknown;
  event_type?: unknown;
  event_metadata?: unknown;
  reactions_counter?: unknown;
  mentions?: unknown;
  view_mode?: unknown;
  is_disappearing?: unknown;
  specifics?: { interactive?: { buttons?: unknown } | null } | null;
  sender?: { display_name?: unknown } | null;
  attachments?: RawAttachment[] | null;
  quoted?: {
    id?: unknown;
    text?: unknown;
    sender?: { display_name?: unknown } | null;
    attachments?: Array<{ type?: unknown; voice_note?: unknown }> | null;
  } | null;
  forwarded?: { text?: unknown; attachments?: RawAttachment[] | null } | null;
};

/// A contact card: Unipile's own "contact_card", or a vCard file.
export function isContactAttachment(a: { type: string; mimetype: string | null }): boolean {
  if (a.type === "contact_card") return true;
  return (a.mimetype ?? "").toLowerCase().includes("vcard");
}

/// The name and numbers of a vCard (RFC 6350 / 2426), enough to show it.
export function parseVcard(text: string): PocContact | null {
  if (!/BEGIN:VCARD/i.test(text)) return null;
  // Folded lines: a line starting with a space continues the one before.
  const lines = text.replace(/\r\n/g, "\n").replace(/\n[ \t]/g, "").split("\n");
  let name: string | null = null;
  let structured: string | null = null;
  const phones: string[] = [];
  for (const line of lines) {
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    // "item1.TEL;waid=972...": the group and the parameters are dropped.
    const key = line.slice(0, colon).split(";")[0].split(".").pop()!.toUpperCase();
    const value = line.slice(colon + 1).trim();
    if (!value) continue;
    if (key === "FN") name = value;
    else if (key === "N") structured = value.split(";").filter(Boolean).reverse().join(" ").trim() || null;
    else if (key === "TEL") {
      const phone = value.replace(/^tel:/i, "");
      if (!phones.includes(phone)) phones.push(phone);
    }
  }
  const finalName = name ?? structured;
  if (!finalName && phones.length === 0) return null;
  return { name: finalName, phones };
}

function contactOf(a: RawAttachment, type: string, mimetype: string | null): PocContact | null {
  if (!isContactAttachment({ type, mimetype })) return null;
  const phones = Array.isArray(a.phones)
    ? a.phones.flatMap((p) => {
        const n = str((p as { number?: unknown } | null)?.number);
        return n ? [n] : [];
      })
    : [];
  const name = str(a.display_name);
  if (name || phones.length > 0) {
    const emails = Array.isArray(a.emails)
      ? a.emails.flatMap((e) => {
          const v = str((e as { address?: unknown } | null)?.address);
          return v ? [v] : [];
        })
      : [];
    const organization = str(a.organization);
    return { name, phones, ...(emails.length ? { emails } : {}), ...(organization ? { organization } : {}) };
  }
  // Some cards come as a vCard file with its content inline.
  const content = str(a.content);
  if (!content) return null;
  try {
    return parseVcard(Buffer.from(content, "base64").toString("utf8"));
  } catch {
    return null;
  }
}

function toPocAttachments(raw: RawAttachment[] | null | undefined): PocAttachment[] {
  return (Array.isArray(raw) ? raw : []).map((a) => {
    const type = str(a.type) ?? "file";
    const mimetype = str(a.mimetype);
    const contact = contactOf(a, type, mimetype);
    return {
      id: str(a.id),
      type,
      mimetype,
      voiceNote: a.voice_note === true,
      duration: typeof a.duration === "number" ? a.duration : null,
      ...(contact ? { contact } : {}),
      ...(str(a.filename) ? { fileName: str(a.filename)!.slice(0, 200) } : {}),
      ...(a.is_unavailable === true ? { unavailable: true } : {}),
      ...(a.sticker === true ? { sticker: true } : {}),
      ...(a.gif === true ? { gif: true } : {}),
    };
  });
}

const QUOTE_MAX = 500;

export function toPocQuote(raw: RawMessage["quoted"]): PocQuote | null {
  const id = str(raw?.id);
  if (!raw || !id) return null;
  const first = Array.isArray(raw.attachments) ? raw.attachments[0] : undefined;
  return {
    id,
    text: typeof raw.text === "string" ? raw.text.slice(0, QUOTE_MAX) : "",
    senderName: str(raw.sender?.display_name),
    kind: first ? (first.voice_note === true ? "voice" : (str(first.type) ?? "file")) : null,
  };
}

/// event_metadata, kept as plain values only.
function flatData(raw: unknown): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === "string") out[k] = v.slice(0, 300);
    else if (typeof v === "number" || typeof v === "boolean") out[k] = v;
  }
  return out;
}

function toReactions(raw: unknown): PocReaction[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((r) => {
    const reaction = str((r as { reaction?: unknown } | null)?.reaction);
    const count = (r as { count?: unknown } | null)?.count;
    return reaction && typeof count === "number" && count > 0 ? [{ reaction: reaction.slice(0, 16), count }] : [];
  });
}

function toMentions(raw: unknown): PocMention[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((m) => {
    const r = (m ?? {}) as { start?: unknown; length?: unknown; user_id?: unknown };
    return typeof r.start === "number" && typeof r.length === "number" && r.length > 0
      ? [{ start: r.start, length: r.length, userId: str(r.user_id) }]
      : [];
  });
}

function toButtons(raw: RawMessage["specifics"]): string[] {
  const buttons = raw?.interactive?.buttons;
  if (!Array.isArray(buttons)) return [];
  return buttons.flatMap((b) => {
    const text = str((b as { text?: unknown } | null)?.text);
    return text ? [text.slice(0, 80)] : [];
  });
}

export function toPocMessage(raw: RawMessage): PocMessage | null {
  const id = str(raw.id);
  const timestamp = str(raw.timestamp);
  if (!id || !timestamp) return null;
  const base = {
    id,
    timestamp,
    isSender: raw.is_sender === true,
    senderName: str(raw.sender?.display_name),
    isDeleted: raw.is_deleted === true,
    quoted: null,
    attachments: [],
  };
  if (raw.is_event === true) {
    const type = typeof raw.event_type === "number" ? raw.event_type : 0;
    const data = flatData(raw.event_metadata);
    // A reaction changes the message it is on (13.11.2026).
    if (type === REACTION_EVENT) {
      const target = typeof data.message_id === "string" ? data.message_id : null;
      if (!target || typeof data.reaction !== "string") return null;
      return { ...base, text: "", reactionTo: { messageId: target, reaction: data.reaction.slice(0, 16), removed: data.reason === "removed" } };
    }
    if (!SHOWN_EVENTS.has(type)) return null;
    return { ...base, text: typeof raw.text === "string" ? raw.text : "", event: { type, data } };
  }
  const forwarded = raw.forwarded && typeof raw.forwarded === "object" ? raw.forwarded : null;
  let text = typeof raw.text === "string" ? raw.text : "";
  let attachments = toPocAttachments(raw.attachments);
  // A provider that wraps the forwarded message keeps its content inside.
  if (forwarded && !text && attachments.length === 0) {
    text = typeof forwarded.text === "string" ? forwarded.text : "";
    // Only cards: a file inside the wrapper has no id this message can serve.
    attachments = toPocAttachments(forwarded.attachments).filter((a) => a.contact).map((a) => ({ ...a, id: null }));
  }
  const reactions = toReactions(raw.reactions_counter);
  const mentions = toMentions(raw.mentions);
  const buttons = toButtons(raw.specifics);
  return {
    ...base,
    text,
    quoted: toPocQuote(raw.quoted),
    attachments,
    ...(forwarded ? { forwarded: true } : {}),
    ...(raw.is_edited === true ? { isEdited: true } : {}),
    ...(reactions.length ? { reactions } : {}),
    ...(mentions.length ? { mentions } : {}),
    ...(raw.view_mode === "once" ? { viewOnce: true } : {}),
    ...(raw.is_disappearing === true ? { disappearing: true } : {}),
    ...(buttons.length ? { buttons } : {}),
  };
}

function dataArray(body: unknown): unknown[] {
  const data = (body as { data?: unknown } | null)?.data;
  return Array.isArray(data) ? data : [];
}

/// WhatsApp's own "status" feed (status@broadcast) arrives as a chat. It is
/// nobody's conversation, so it is left out of the list.
export function isHiddenChat(chat: PocChat): boolean {
  return chat.id === "status@broadcast" || chat.id.endsWith("@broadcast");
}

export const CHAT_PAGE_SIZE = 30;
// One request per read of the list (1.11.2026). Unipile counts requests
// per route and account against a quota, and four pages of 50 on every
// read used up 100 requests to /chats in one evening of testing. The 100
// most recent chats are enough for the POC; older ones open by number.
const FETCH_PAGE_SIZE = 100;
const MAX_CHATS = 100;
const MAX_OFFSET = Math.floor((MAX_CHATS - 1) / CHAT_PAGE_SIZE) * CHAT_PAGE_SIZE;

/// The page offset from the URL: a whole multiple of the page size, or 0.
export function parseOffset(raw: string | undefined | null): number {
  if (!raw || !/^\d{1,5}$/.test(raw)) return 0;
  const n = Number(raw);
  if (n > MAX_OFFSET || n % CHAT_PAGE_SIZE !== 0) return 0;
  return n;
}

function time(iso: string | null): number {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isNaN(t) ? 0 : t;
}

/// One entry per chat id, newest activity first, without the status feed.
///
/// 31.10.2026: Unipile's WhatsApp chat list is not a stable list. It gave
/// no next_cursor, its offset pages overlapped (5 of 31 chats on page two
/// were already on page one), and one chat came back three times on the
/// same page. So the list is read once, as a whole, and ordered and paged
/// here. Of two copies of a chat, the one with the later activity wins.
export function mergeChats(raw: PocChat[]): PocChat[] {
  const byId = new Map<string, PocChat>();
  for (const chat of raw) {
    if (isHiddenChat(chat)) continue;
    const seen = byId.get(chat.id);
    if (!seen || time(chat.lastMessageAt) > time(seen.lastMessageAt)) byId.set(chat.id, chat);
  }
  return [...byId.values()].sort((a, b) => time(b.lastMessageAt) - time(a.lastMessageAt));
}

/// The nightly history load reads further back than the screen (27.11.2026):
/// Hadas's and Ariel's lists came back at the screen's 100, so their older
/// chats were never loaded. Offset pages overlap a little (7 of 100 on
/// Ariel's second page, read once on 27.11.2026); mergeChats drops the
/// repeats. Three requests a night per number, once, with no memory kept.
export const BACKFILL_MAX_CHATS = 300;

async function fetchAllChats(config: { apiKey: string; accountId: string }, maxChats = MAX_CHATS): Promise<PocChat[]> {
  const all: PocChat[] = [];
  for (let offset = 0; offset < maxChats; offset += FETCH_PAGE_SIZE) {
    const query: Record<string, string> = { limit: String(FETCH_PAGE_SIZE) };
    if (offset > 0) query.offset = String(offset);
    const raw = dataArray(await call(config, "/chats", { query }));
    for (const c of raw) {
      const chat = toPocChat(c as RawChat);
      if (chat) all.push(chat);
    }
    if (raw.length < FETCH_PAGE_SIZE) break;
  }
  return all;
}

// 1.11.2026: reading the whole list once cost up to four calls (now one), and doing that
// on every page load made the screen take 6 to 12 seconds and, by the
// fourth load in two minutes, drew a 429 from Unipile. So the merged list
// is kept in this server instance's memory:
//   - under ten minutes old, it is used as is;
//   - up to two hours old, it is shown at once and re-read after the
//     response has gone out, so the next load has the new one;
//   - older, or none yet (a fresh instance), the person waits for a read.
// A 429 or any other failure of the background read leaves the old list
// in place; it is logged, and the person never sees it.
//
// The memory is per instance and is never written anywhere. It holds what
// the screen already shows: chat names and the last message preview.
// Ten minutes fresh and two hours as a fallback (1.11.2026, after the
// quota above): a list read stays in use far longer, so a morning of use
// costs a handful of requests rather than one per minute.
// 1.11.2026 (Ariel): longer still, to spend fewer requests. Thirty
// minutes fresh, six hours as a fallback.
export const CHAT_LIST_FRESH_MS = 30 * 60_000;
export const CHAT_LIST_MAX_AGE_MS = 6 * 60 * 60_000;

type Config = { apiKey: string; accountId: string };
type CachedList = { accountId: string; at: number; chats: PocChat[] };
// One remembered list per WhatsApp account (5.11.2026). Until then there was
// a single slot: with several connected numbers, each page load replaced one
// number's list with the next, so every number but the last was read from
// Unipile again on every click. That was most of the 2 to 4 seconds Ariel saw
// opening a conversation, and a request against the quota each time.
const cachedLists = new Map<string, CachedList>();
const refreshing = new Map<string, Promise<void>>();

/// For tests: forget the remembered lists.
export function resetChatListCache(): void {
  cachedLists.clear();
  refreshing.clear();
}

type Schedule = (work: () => Promise<void>) => void | Promise<void>;
const scheduleAfterResponse: Schedule = (work) => afterResponse("whatsapp-poc chat list refresh", work);

async function readAndRemember(config: Config, fetchAll: (config: Config) => Promise<PocChat[]>, now: () => number) {
  const chats = mergeChats(await fetchAll(config));
  cachedLists.set(config.accountId, { accountId: config.accountId, at: now(), chats });
  return chats;
}

export async function loadMergedChats(
  config: Config,
  fetchAll: (config: Config) => Promise<PocChat[]> = fetchAllChats,
  now: () => number = Date.now,
  schedule: Schedule = scheduleAfterResponse,
): Promise<{ chats: PocChat[]; refreshing: boolean }> {
  const cached = cachedLists.get(config.accountId) ?? null;
  const age = cached ? now() - cached.at : Infinity;

  if (cached && age < CHAT_LIST_FRESH_MS) return { chats: cached.chats, refreshing: false };

  if (cached && age < CHAT_LIST_MAX_AGE_MS) {
    if (!refreshing.has(config.accountId)) {
      const run = async () => {
        try {
          await readAndRemember(config, fetchAll, now);
        } finally {
          refreshing.delete(config.accountId);
        }
      };
      refreshing.set(config.accountId, Promise.resolve(schedule(run)).then(() => undefined));
    }
    return { chats: cached.chats, refreshing: true };
  }

  return { chats: await readAndRemember(config, fetchAll, now), refreshing: false };
}

/// Every chat the nightly history load should look at: up to
/// BACKFILL_MAX_CHATS, read now (not the screen's remembered list), merged.
export async function loadBackfillChats(
  config: Config,
  fetchAll: (config: Config, maxChats: number) => Promise<PocChat[]> = fetchAllChats,
): Promise<PocChat[]> {
  return mergeChats(await fetchAll(config, BACKFILL_MAX_CHATS));
}

export async function listChats(
  config: Config,
  options: { offset?: number } = {},
): Promise<{ chats: PocChat[]; hasMore: boolean }> {
  const offset = options.offset ?? 0;
  const { chats: merged } = await loadMergedChats(config);
  return {
    chats: merged.slice(offset, offset + CHAT_PAGE_SIZE),
    hasMore: offset + CHAT_PAGE_SIZE < merged.length,
  };
}

export async function getChat(config: { apiKey: string; accountId: string }, chatId: string): Promise<PocChat | null> {
  const body = await call(config, `/chats/${encodeURIComponent(chatId)}`);
  return toPocChat(body as RawChat);
}

/// The WhatsApp address of a number: "+972541234567" gives
/// "972541234567@s.whatsapp.net". Null for anything that is not E.164.
export function whatsappAddress(phone: string | null): string | null {
  if (!phone || !/^\+\d{8,15}$/.test(phone)) return null;
  return `${phone.slice(1)}@s.whatsapp.net`;
}

/// A 1:1 chat found by the other side's number, or null when there is no
/// such WhatsApp user or no chat with them.
///
/// 31.10.2026: needed because Unipile's chat list did not move a chat up
/// when new messages arrived in it. A chat active today could sit far
/// below 30 chats whose last activity was the day before, so the list
/// alone could not reach it.
export async function findChatByPhone(
  config: { apiKey: string; accountId: string },
  phone: string,
): Promise<PocChat | null> {
  const address = whatsappAddress(phone);
  if (!address) return null;
  try {
    const profile = await call(config, `/users/${encodeURIComponent(address)}`);
    const userId = str((profile as { id?: unknown } | null)?.id);
    if (!userId) return null;
    return await getChat(config, userId);
  } catch (err) {
    if (err instanceof UnipileError && err.status === 404) return null;
    throw err;
  }
}

/// Newest first from Unipile; returned oldest first, as a conversation reads.
export async function listMessages(
  config: { apiKey: string; accountId: string },
  chatId: string,
  limit = 100,
): Promise<PocMessage[]> {
  const body = await call(config, `/chats/${encodeURIComponent(chatId)}/messages`, { query: { limit: String(limit) } });
  return dataArray(body)
    .map((m) => toPocMessage(m as RawMessage))
    .filter((m): m is PocMessage => m !== null)
    .reverse();
}

/// One message, read again (13.11.2026: a contact card stored before cards
/// were kept, filled in when its chat is opened).
export async function getMessage(config: { apiKey: string; accountId: string }, chatId: string, messageId: string): Promise<PocMessage | null> {
  const body = await call(config, `/chats/${encodeURIComponent(chatId)}/messages/${encodeURIComponent(messageId)}`);
  return toPocMessage(body as RawMessage);
}

export async function sendText(config: { apiKey: string; accountId: string }, chatId: string, text: string): Promise<void> {
  await call(config, `/chats/${encodeURIComponent(chatId)}/messages/send`, { method: "POST", body: { text } });
}

/// The WhatsApp user behind a number, or null when the number is not on
/// WhatsApp.
export async function findUserByPhone(config: { apiKey: string; accountId: string }, phone: string): Promise<string | null> {
  const address = whatsappAddress(phone);
  if (!address) return null;
  try {
    const profile = await call(config, `/users/${encodeURIComponent(address)}`);
    return str((profile as { id?: unknown } | null)?.id);
  } catch (err) {
    if (err instanceof UnipileError && err.status === 404) return null;
    throw err;
  }
}

/// A message to a number, in the chat that already exists with it, or in a
/// new one-to-one chat (29.11.2026, "שיתוף" on a task: a colleague the
/// sender never wrote to has no chat yet). Returns the chat's id, or null
/// when the number is not on WhatsApp.
export async function sendTextToPhone(config: { apiKey: string; accountId: string }, phone: string, text: string): Promise<string | null> {
  const userId = await findUserByPhone(config, phone);
  if (!userId) return null;
  let chat: PocChat | null = null;
  try {
    chat = await getChat(config, userId);
  } catch (err) {
    if (!(err instanceof UnipileError && err.status === 404)) throw err;
  }
  if (chat) {
    await sendText(config, chat.id, text);
    return chat.id;
  }
  const started = await call(config, `/chats/send`, { method: "POST", body: { users_ids: userId, text } });
  return str((started as { chat_id?: unknown } | null)?.chat_id) ?? userId;
}

/// "סמן כנקראה" / "סמן כלא נקראה" (5.11.2026, Ariel): only on a person's
/// click. WhatsApp keeps the mark, so the phone shows it too. The list kept
/// in memory is corrected at once, so the screen does not wait for the
/// next read of the list to show it.
export async function setReadStatus(config: Config, chatId: string, read: boolean): Promise<void> {
  await call(config, `/chats/${encodeURIComponent(chatId)}`, { method: "PATCH", body: { read_status: read } });
  const cached = cachedLists.get(config.accountId);
  if (cached) {
    for (const chat of cached.chats) {
      if (chat.id === chatId) chat.unreadCount = read ? 0 : chat.unreadCount > 0 ? chat.unreadCount : -1;
    }
  }
}

/// The WhatsApp accounts this API key reaches (1.11.2026, several numbers),
/// for the setup screen's "חיבור מספר". A key that may not list accounts
/// answers with an error; the screen then asks for the id instead.
export async function listWhatsappAccounts(apiKey: string): Promise<Array<{ id: string; name: string }>> {
  let response: Response;
  try {
    response = await fetch(`${BASE_URL}/accounts/?limit=100`, {
      headers: { "X-API-KEY": apiKey, accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new UnipileError("Unipile לא ענה.", null);
  }
  if (response.status === 429) throw await rateLimitError(response);
  if (!response.ok) throw new UnipileError(`Unipile החזיר שגיאה ${response.status}.`, response.status);
  const items = dataArray(await response.json()) as Array<{ id?: unknown; provider?: unknown; type?: unknown; name?: unknown }>;
  return items
    .filter((a) => typeof a.id === "string" && /^acc_[A-Za-z0-9]+$/.test(a.id) && String(a.provider ?? a.type ?? "").toLowerCase() === "whatsapp")
    .map((a) => ({ id: a.id as string, name: typeof a.name === "string" && a.name ? a.name : (a.id as string) }));
}
