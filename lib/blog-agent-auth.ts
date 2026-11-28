import crypto from "crypto";
import { FOUNDERS } from "@/lib/founders";
import { isRequestAuthorized } from "@/lib/adminAuth";
import { rateLimitResponse } from "@/lib/rate-limit";
import type { Locale } from "@/content";

// The blog agent (a Claude skill run by Ariel or Hadas) writes posts through
// the same admin routes the editor uses. It cannot use the admin password:
// one shared secret on several laptops cannot be revoked for one person, does
// not say who wrote a post, and opens the whole admin rather than the posts.
//
// Instead each person gets their own bearer token, kept once on their own
// computer (~/Sites/.blog_agent_token, mode 600). The server stores only a
// SHA-256 of it, in BLOG_AGENT_TOKENS:
//
//   BLOG_AGENT_TOKENS="ariel:draft:<sha256hex>,hadas:draft:<sha256hex>"
//
// - person: the founder's English first name, lower case. It decides the
//   author on every post the token writes, in both languages, so the post's
//   schema carries the founder's Person node and LinkedIn.
// - scope: "draft" saves drafts only and cannot touch a live post.
//   "publish" may also publish. Moving to direct publishing is a change to
//   this one word, never to the skill.
//
// Revoking a person is deleting their entry. Nobody else is affected.
// scripts/blog-agent-token.mjs mints a token without ever printing it.

export type BlogAgentScope = "draft" | "publish";

export type BlogWriter =
  | { kind: "admin" }
  | { kind: "agent"; person: string; scope: BlogAgentScope; author: Record<Locale, string> };

type Entry = { person: string; scope: BlogAgentScope; hash: Buffer };

const HEX_SHA256 = /^[a-f0-9]{64}$/;

function founderFor(person: string) {
  return FOUNDERS.find((f) => f.name.en.split(" ")[0].toLowerCase() === person);
}

/** Entries that are malformed or name nobody are dropped, never half-trusted. */
export function parseAgentTokens(raw: string | undefined): Entry[] {
  if (!raw) return [];
  const out: Entry[] = [];
  for (const part of raw.split(",")) {
    const [person, scope, hash] = part.trim().split(":");
    if (!person || !hash || !HEX_SHA256.test(hash)) continue;
    if (scope !== "draft" && scope !== "publish") continue;
    if (!founderFor(person)) continue;
    out.push({ person, scope, hash: Buffer.from(hash, "hex") });
  }
  return out;
}

export function hashAgentToken(token: string): string {
  return crypto.createHash("sha256").update(token, "utf8").digest("hex");
}

function bearer(headers: Headers): string | null {
  const value = headers.get("authorization");
  if (!value || !value.startsWith("Bearer ")) return null;
  const token = value.slice(7).trim();
  // Real tokens are 48 characters. The bounds only keep junk from being hashed.
  return token.length >= 32 && token.length <= 200 ? token : null;
}

/** Pure: who this bearer token belongs to, or null. */
export function agentForToken(token: string, raw: string | undefined): BlogWriter | null {
  const digest = crypto.createHash("sha256").update(token, "utf8").digest();
  let match: Entry | null = null;
  // Compare against every entry, so timing says nothing about which one matched.
  for (const entry of parseAgentTokens(raw)) {
    if (crypto.timingSafeEqual(digest, entry.hash) && !match) match = entry;
  }
  if (!match) return null;
  const founder = founderFor(match.person)!;
  return { kind: "agent", person: match.person, scope: match.scope, author: { ...founder.name } };
}

export function hasBearer(headers: Headers): boolean {
  return headers.get("authorization") !== null;
}

// A wrong token is a guess. 30 per IP per 15 minutes is far beyond what one
// person running a skill sends, and makes guessing a 288-bit token moot anyway.
const AGENT_ATTEMPT_LIMIT = 30;
const AGENT_WINDOW_MS = 15 * 60 * 1000;

/**
 * The admin session cookie, or an agent's bearer token. Returns the writer,
 * or a Response to send back as is.
 */
export async function resolveBlogWriter(request: Request): Promise<BlogWriter | Response> {
  if (hasBearer(request.headers)) {
    const limited = await rateLimitResponse(request.headers, "blog-agent", AGENT_ATTEMPT_LIMIT, AGENT_WINDOW_MS);
    if (limited) return limited;
    const token = bearer(request.headers);
    const writer = token ? agentForToken(token, process.env.BLOG_AGENT_TOKENS) : null;
    if (writer) return writer;
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (await isRequestAuthorized()) return { kind: "admin" };
  return Response.json({ error: "Unauthorized" }, { status: 401 });
}

/**
 * What an agent may not do. Admin is never refused here.
 * `requestedDraft` is what the write asks for; `existingDraft` is the post
 * on disk before the write (undefined when creating).
 */
export function agentWriteRefusal(
  writer: BlogWriter,
  { requestedDraft, existingDraft }: { requestedDraft: boolean; existingDraft?: boolean }
): string | null {
  if (writer.kind === "admin" || writer.scope === "publish") return null;
  if (existingDraft === false) return "This token cannot change a published post.";
  if (!requestedDraft) return "This token may only save drafts. Publish from the admin.";
  return null;
}

/** The author an agent's post carries is the token's owner, always. */
export function authorFor(writer: BlogWriter, locale: Locale, requested: string): string {
  return writer.kind === "agent" ? writer.author[locale] : requested;
}

// ---------------------------------------------------------------------------
// The blog on the Ankora MCP (28.11.2026).
//
// The blog tools on the Ankora MCP (lib/mcp/blog-tools.ts) identify the
// person by their MCP connection (OAuth), never by the admin password or
// its cookie. Being signed in to Ankora grants nothing on the blog by
// itself: only the people named here get the tools, and only at the level
// named here. It is the same two levels as the tokens above, in the same
// variable style, so the two lists read alike:
//
//   BLOG_WRITERS="ariel@ankora.co.il:ariel:publish,hadas@ankora.co.il:hadas:publish"
//
// - email: the Ankora user's sign-in email, lower case.
// - person: the founder whose name goes on the post (as for the tokens).
// - level: "draft" saves, checks, uploads and reads status, and cannot
//   touch a published post; "publish" may also publish and unpublish.
//
// Unset or empty means nobody has the blog tools. A malformed entry is
// dropped, never half-trusted. Ariel and Hadas both publish (28.11.2026); a
// new writer starts at draft, and moving them to publish (README, five posts
// in a row) is the same one-word change as for their token.

export type BlogMcpWriter = Extract<BlogWriter, { kind: "agent" }> & { email: string };

type WriterEntry = { email: string; person: string; scope: BlogAgentScope };

const EMAIL = /^[^\s@:,]+@[^\s@:,]+\.[^\s@:,]+$/;

export function parseBlogWriters(raw: string | undefined): WriterEntry[] {
  if (!raw) return [];
  const out: WriterEntry[] = [];
  for (const part of raw.split(",")) {
    const [email, person, scope] = part.trim().split(":").map((s) => s?.trim());
    if (!email || !EMAIL.test(email) || !person) continue;
    if (scope !== "draft" && scope !== "publish") continue;
    if (!founderFor(person.toLowerCase())) continue;
    out.push({ email: email.toLowerCase(), person: person.toLowerCase(), scope });
  }
  return out;
}

/** The blog writer an Ankora user is, or null: no entry, no blog tools. */
export function blogWriterForUser(
  user: { email?: string | null; role?: string | null; status?: string | null } | null | undefined,
  raw: string | undefined = process.env.BLOG_WRITERS
): BlogMcpWriter | null {
  if (!user?.email || user.role === "CLIENT_USER") return null;
  if (user.status && user.status !== "ACTIVE") return null;
  const entry = parseBlogWriters(raw).find((e) => e.email === user.email!.trim().toLowerCase());
  if (!entry) return null;
  const founder = founderFor(entry.person)!;
  return { kind: "agent", person: entry.person, scope: entry.scope, author: { ...founder.name }, email: entry.email };
}
