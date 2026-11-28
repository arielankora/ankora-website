import "server-only";
import type { McpFileTicket, User } from "@prisma/client";
import type { Locale } from "@/content";
import { prisma } from "@/lib/prisma";
import { recordAudit } from "@/lib/app-auth/audit";
import { DomainError } from "@/lib/domain-error";
import { appBaseUrl } from "@/lib/email-templates";
import { blogWriterForUser, type BlogMcpWriter } from "@/lib/blog-agent-auth";
import { detectImageType, type BlogImageType } from "@/lib/image-signature";
import { commitFiles, isGithubConfigured } from "@/lib/github";
import { fileTicketExpiry, fileTicketUrl, generateFileTicket, hashFileTicket } from "@/lib/mcp/file-ticket";
import { assertSafeSlug } from "@/lib/app-domain/blog-posts";

// Blog images on the Ankora MCP (28.11.2026): blog_start_image_upload and
// blog_upload_image.
//
// The default path is the one the client documents use (lib/mcp/file-ticket.ts):
// the tool returns a one-time address and Claude sends the file there with
// curl, so the image never passes through the model. On 28.11.2026 a 550KB
// cover cost about 750K characters as base64. The inline path exists for a
// Claude with no shell, and is capped low for that reason.
//
// The ticket is an McpFileTicket with purpose "blog-image": 256 random bits,
// stored as a hash, 15 minutes, one image, for the person who asked and only
// while they are still on BLOG_WRITERS. The ticket table needs a client; like
// the blank agreement forms (lib/app-domain/agreements.ts), it is the
// internal one. slug and locale ride in fileName and title.
//
// The checks are the admin upload's (app/api/admin/upload-image): the type
// comes from the file's own bytes (lib/image-signature.ts), never from what
// the caller declared, and the stored name is the slug, a timestamp and that
// type's extension, so nothing the caller sends becomes a path.

export const BLOG_IMAGE_TICKET = "blog-image";
export const MAX_BLOG_IMAGE_BYTES = 4 * 1024 * 1024;
export const MAX_INLINE_BLOG_IMAGE_BYTES = 1.5 * 1024 * 1024;

const EXT: Record<BlogImageType, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

export type StoredImage = { path: string; type: BlogImageType; sizeKB: number; commit: string };

/** Checks the bytes, commits public/blog/<slug>-<ts>.<ext>, and audits it. */
export async function storeBlogImage(actor: User, writer: BlogMcpWriter, ref: { slug: string; locale: Locale }, bytes: Buffer, via: string, now = new Date()): Promise<StoredImage> {
  if (!isGithubConfigured()) throw new DomainError("blog.notConfigured", "Blog publishing is not configured on this server. Do not retry; tell the user.");
  assertSafeSlug(ref.slug);
  if (bytes.byteLength === 0) throw new DomainError("blog.emptyImage", "The image is empty");
  if (bytes.byteLength > MAX_BLOG_IMAGE_BYTES) throw new DomainError("blog.imageTooLarge", `The image is ${(bytes.byteLength / 1024 / 1024).toFixed(1)}MB, over the 4MB limit. Compress it and upload again`);
  const type = detectImageType(bytes);
  if (!type) throw new DomainError("blog.notAnImage", "The file is not a valid JPEG, PNG or WebP image (checked by its bytes, not its name)");
  const fileName = `${ref.slug}-${now.getTime()}.${EXT[type]}`;
  const commit = await commitFiles(
    [{ path: `public/blog/${fileName}`, content: bytes.toString("base64"), encoding: "base64" }],
    `blog: upload image for "${ref.slug}" (${ref.locale}) via MCP, ${writer.person}`
  );
  const path = `/blog/${fileName}`;
  await recordAudit({
    actorId: actor.id,
    action: "blog_image.upload",
    entityType: "BlogPost",
    entityId: `${ref.locale}/${ref.slug}`,
    after: { via, person: writer.person, path, type, bytes: bytes.byteLength, commit },
  });
  return { path, type, sizeKB: Math.max(1, Math.round(bytes.byteLength / 1024)), commit };
}

/** blog_start_image_upload: an address for one image. */
export async function issueBlogImageTicket(actor: User, ref: { slug: string; locale: Locale; contentType: BlogImageType }, now = new Date()) {
  if (!isGithubConfigured()) throw new DomainError("blog.notConfigured", "Blog publishing is not configured on this server. Do not retry; tell the user.");
  assertSafeSlug(ref.slug);
  const { resolveInternalClient } = await import("@/lib/app-domain/employee-lifecycle");
  const internal = await resolveInternalClient();
  if (!internal) throw new DomainError("blog.noInternalClient", "The internal client (Ankora פנימי) was not found, so no upload address can be issued. Use blog_upload_image for a small image, or tell the user");
  const ticket = generateFileTicket();
  const expiresAt = fileTicketExpiry(now);
  await prisma.mcpFileTicket.create({
    data: {
      tokenHash: hashFileTicket(ticket),
      purpose: BLOG_IMAGE_TICKET,
      userId: actor.id,
      tokenVersion: actor.tokenVersion,
      clientId: internal.id,
      fileName: ref.slug,
      title: ref.locale,
      mimeType: ref.contentType,
      expiresAt,
    },
  });
  return { uploadUrl: fileTicketUrl(appBaseUrl(), ticket), expiresAt };
}

/**
 * PUT /api/mcp/files/<ticket> for a blog-image ticket, after
 * redeemUploadTicket (lib/app-domain/mcp-files.ts) has claimed it and
 * resolved its owner. The owner must still be on BLOG_WRITERS.
 */
export async function redeemBlogImageTicket(row: Pick<McpFileTicket, "fileName" | "title">, owner: User, bytes: Buffer): Promise<{ status: number; json: Record<string, unknown> } | { status: number; error: string }> {
  const writer = blogWriterForUser(owner);
  if (!writer) return { status: 403, error: "The person who asked for this address no longer has blog access." };
  const slug = row.fileName ?? "";
  const locale: Locale = row.title === "en" ? "en" : "he";
  try {
    const stored = await storeBlogImage(owner, writer, { slug, locale }, bytes, "mcp-ticket");
    return {
      status: 201,
      json: {
        stored: true,
        path: stored.path,
        type: stored.type,
        sizeKB: stored.sizeKB,
        next: `Pass "${stored.path}" as coverImage to blog_save_post_pair or blog_save_post.`,
      },
    };
  } catch (err) {
    if (err instanceof DomainError) return { status: 400, error: err.message };
    throw err;
  }
}
