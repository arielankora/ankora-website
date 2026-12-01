import "server-only";
import { z } from "zod";
import type { McpServer, ServerContext } from "@modelcontextprotocol/server";
import type { User } from "@prisma/client";
import type { Locale } from "@/content";
import { actorFromAuthInfo } from "@/lib/mcp/auth";
import { PortalUserOnStaffConnectorError, toolFailure, toolJson } from "@/lib/mcp/errors";
import { TOOL_ANNOTATIONS } from "@/lib/mcp/annotations";
import { FIELD_NOTES_SENTENCE, withFieldNotes } from "@/lib/mcp/field-notes";
import { BLOG_POST_NOTES, BLOG_STATUS_NOTES } from "@/lib/mcp/tool-field-notes";
import { decodeInlineFile } from "@/lib/mcp/file-ticket";
import { checkRateLimit } from "@/lib/rate-limit";
import { DomainError } from "@/lib/domain-error";
import { blogWriterForUser, type BlogMcpWriter } from "@/lib/blog-agent-auth";
import { formatFindings } from "@/lib/blog-check.mjs";
import { BLOG_CATEGORY_SLUGS, COVER_IMAGE_POSITIONS } from "@/lib/blog-shared";
import {
  adminUrl,
  blogStatus,
  checkPosts,
  listLatestPosts,
  publicUrl,
  readLatestPost,
  saveBlogPost,
  saveBlogPostPair,
  setBlogPublished,
  type BlogPostInput,
} from "@/lib/app-domain/blog-posts";
import { MAX_INLINE_BLOG_IMAGE_BYTES, issueBlogImageTicket, storeBlogImage } from "@/lib/app-domain/blog-images";

// The blog on the Ankora MCP (28.11.2026).
//
// Claude writes the blog's posts with the signed-in person's identity: no
// local token file, no browser, no file picker. Each step that went wrong on
// 28.11.2026 (the cold email post) has a tool here: images go up with curl
// to a one-time address, a he + en pair saves in one call and one commit,
// updates right after a create read the newest version from GitHub rather
// than 404, publishing a pair is one call, and blog_status waits for the
// deploy on the server instead of Claude polling by hand.
//
// These tools are registered only for a person on BLOG_WRITERS
// (lib/blog-agent-auth.ts): app/api/mcp/route.ts serves them on a second
// handler, so anyone else never sees them listed. Each tool checks again
// anyway, from the connection, never from an argument.
//
// The blog admin's password and cookie (lib/adminAuth.ts) are not used
// here. The tools call the same server functions the admin routes call
// (lib/blog.ts, lib/github.ts), through lib/app-domain/blog-posts.ts.

const SLUG = z
  .string()
  .max(120)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Lowercase Latin words, digits and hyphens");
const LOCALE = z.enum(["he", "en"]);
const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");

const POST_FIELDS = {
  title: z.string().min(1).max(200).describe("The title, plain text. It is the page's H1."),
  seoTitle: z
    .string()
    .max(120)
    .nullable()
    .optional()
    .describe("A shorter title for search results, when the title is over 60 characters; the page's <title> becomes it plus \" | Ankora\". Leave out to keep the current one; null removes it."),
  slug: SLUG.describe("The address: lowercase Latin words joined by hyphens, 3 to 6 words, also for the Hebrew post."),
  excerpt: z.string().min(1).max(500).describe("One or two sentences, at most 155 characters."),
  category: z.enum(BLOG_CATEGORY_SLUGS),
  tags: z.array(z.string().min(1).max(60)).max(12).describe("4 to 8 tags."),
  content: z.string().min(1).max(100_000).describe("The body in plain Markdown, with no H1 and no HTML or JSX."),
  faq: z
    .array(z.object({ q: z.string().min(1).max(200), a: z.string().min(1).max(1200) }))
    .max(8)
    .describe("3 to 5 questions and answers, shown under the post."),
  coverImage: z
    .string()
    .max(200)
    .nullable()
    .optional()
    .describe("The path blog_start_image_upload or blog_upload_image returned, like /blog/<slug>-<ts>.png. Leave out to keep the current cover; null removes it."),
  coverImagePosition: z.enum(COVER_IMAGE_POSITIONS).optional().describe("Which part of the cover stays in the crop. Default center."),
  publishedAt: DATE.optional().describe("Leave out: a new post gets today, and publishing sets the day it goes out."),
};
const POST = z.object(POST_FIELDS);

/// blog_check_post takes a bundle as written, incomplete or wrong, so the
/// check (not the schema) reports what is missing, in the CLI's words.
const LOOSE_POST = z.object({
  title: z.string().max(1000).optional(),
  seoTitle: z.string().max(1000).nullable().optional(),
  slug: z.string().max(200).optional(),
  excerpt: z.string().max(2000).optional(),
  category: z.string().max(100).optional(),
  tags: z.array(z.string().max(200)).max(40).optional(),
  content: z.string().max(200_000).optional(),
  faq: z.array(z.object({ q: z.string().max(2000).optional(), a: z.string().max(5000).optional() })).max(40).optional(),
});

const IDEMPOTENCY_KEY = z
  .string()
  .min(8)
  .max(100)
  .regex(/^[A-Za-z0-9._:-]+$/)
  .optional()
  .describe("Any unique string for this save, for example the bundle's he slug and a date. The same key again within a day returns the first result and writes nothing.");

/// Writes per person per 15 minutes. One post pair is about six writes; a
/// loop that goes wrong stops here long before it fills the repository.
const WRITE_LIMIT = 30;
const WRITE_WINDOW_MS = 15 * 60 * 1000;

/// The verified person, as task-extra-tools' actorOf, without pulling the task domain in.
function actorOf(ctx: ServerContext): User {
  const actor = actorFromAuthInfo(ctx.http?.authInfo);
  if (actor.role === "CLIENT_USER") throw new PortalUserOnStaffConnectorError();
  return actor;
}

function writerOf(actor: User): BlogMcpWriter {
  const writer = blogWriterForUser(actor);
  if (!writer) throw new DomainError("blog.noAccess", "You do not have blog access in Ankora. Do not retry; the user can ask Ariel to add them");
  return writer;
}

async function limitWrites(actor: User) {
  const r = await checkRateLimit(`mcp-blog:${actor.id}`, WRITE_LIMIT, WRITE_WINDOW_MS);
  if (!r.allowed) {
    throw new DomainError("blog.rateLimited", `too many blog writes in a short time. Wait ${Math.ceil(r.retryAfterSeconds / 60)} minutes, and check with blog_status what was already saved before writing again`);
  }
}

function asInput(p: z.infer<typeof POST>): BlogPostInput {
  return { ...p, tags: p.tags, faq: p.faq };
}

function fail(tool: string, err: unknown) {
  if (!(err instanceof DomainError)) console.error(`[mcp] ${tool} failed`, err);
  return toolFailure(err);
}

export function registerBlogTools(server: McpServer): void {
  server.registerTool(
    "blog_list_posts",
    {
      title: "List blog posts",
      description:
        "Lists the posts on the Ankora blog, newest first, as they are now (including writes the site has not deployed yet), with status, translation, and the admin and public links. Use it to find a slug or see what exists. It never changes anything.",
      inputSchema: z.object({
        locale: LOCALE.optional().describe("Only this language. Leave out for both."),
        status: z.enum(["draft", "published", "all"]).default("all"),
      }),
      annotations: TOOL_ANNOTATIONS.blog_list_posts,
    },
    async (args: { locale?: Locale; status?: "draft" | "published" | "all" }, ctx: ServerContext) => {
      try {
        writerOf(actorOf(ctx));
        const posts = await listLatestPosts({ locale: args.locale, status: args.status ?? "all" });
        return toolJson({ count: posts.length, posts });
      } catch (err) {
        return fail("blog_list_posts", err);
      }
    }
  );

  server.registerTool(
    "blog_get_post",
    {
      title: "Read a blog post",
      description: `Returns one blog post in full as it is now, including a write the site has not deployed yet. Use it before changing a post that already exists. It never changes anything. ${FIELD_NOTES_SENTENCE}`,
      inputSchema: z.object({ locale: LOCALE, slug: SLUG }),
      annotations: TOOL_ANNOTATIONS.blog_get_post,
    },
    async (args: { locale: Locale; slug: string }, ctx: ServerContext) => {
      try {
        writerOf(actorOf(ctx));
        const stored = await readLatestPost(args);
        if (!stored) return toolJson({ found: false, message: `There is no ${args.locale}/${args.slug} post. Check the slug with blog_list_posts.` });
        const { readingMinutes: _r, ...post } = stored.post;
        return toolJson(withFieldNotes({ found: true, ...post, live: stored.live, adminUrl: adminUrl(args), publicUrl: publicUrl(args) }, BLOG_POST_NOTES));
      } catch (err) {
        return fail("blog_get_post", err);
      }
    }
  );

  server.registerTool(
    "blog_check_post",
    {
      title: "Check a blog post against the style guide",
      description:
        "Runs the blog style guide's rules on a post bundle shaped like post.json (he, en, optional linkedin and allowComparisonTerms) and returns every error and warning, in the same words as tools/blog-agent/check-post.mjs. Errors stop a save; warnings go to the user. Call it before blog_save_post_pair, fix the errors, then save. It never saves anything.",
      inputSchema: z.object({
        he: LOOSE_POST.optional(),
        en: LOOSE_POST.optional(),
        linkedin: z.object({ he: z.string().max(5000).optional(), en: z.string().max(5000).optional() }).optional(),
        allowComparisonTerms: z.boolean().optional().describe("true only for a comparison post that names the words Ankora does not use about itself, to draw the line."),
      }),
      annotations: TOOL_ANNOTATIONS.blog_check_post,
    },
    async (args: Record<string, unknown>, ctx: ServerContext) => {
      try {
        writerOf(actorOf(ctx));
        const findings = checkPosts(args as never, true);
        const errors = findings.filter((f) => f.level === "error").length;
        return toolJson({ ok: errors === 0, errors, warnings: findings.length - errors, findings, report: formatFindings(findings) });
      } catch (err) {
        return fail("blog_check_post", err);
      }
    }
  );

  server.registerTool(
    "blog_start_image_upload",
    {
      title: "Get an address to upload a blog image",
      description:
        "Returns a one-time address for one blog image (a cover). Send the file to it yourself with `curl -sS -T <file> <uploadUrl>`; the answer carries the stored path (/blog/<slug>-<ts>.<ext>) to pass as coverImage when saving. The address works once, for 15 minutes. The image never passes through the conversation, so this is the default way to upload; call it once per image (twice for a he + en pair). PNG, JPEG or WebP up to 4MB, checked by the file's bytes. It does not attach the image to any post.",
      inputSchema: z.object({
        slug: SLUG.describe("The post's slug, which starts the image's file name."),
        locale: LOCALE,
        contentType: z.enum(["png", "jpeg", "webp"]),
      }),
      annotations: TOOL_ANNOTATIONS.blog_start_image_upload,
    },
    async (args: { slug: string; locale: Locale; contentType: "png" | "jpeg" | "webp" }, ctx: ServerContext) => {
      try {
        const actor = actorOf(ctx);
        writerOf(actor);
        await limitWrites(actor);
        const { uploadUrl, expiresAt } = await issueBlogImageTicket(actor, { slug: args.slug, locale: args.locale, contentType: `image/${args.contentType}` });
        return toolJson({
          uploadUrl,
          expiresAt: expiresAt.toISOString(),
          command: `curl -sS -T <file> ${uploadUrl}`,
          next: "Run the command with the image's local path. Its JSON answer has `path`: pass it as coverImage. A 4xx answer says what was wrong; the address still works for another try unless it says otherwise.",
        });
      } catch (err) {
        return fail("blog_start_image_upload", err);
      }
    }
  );

  server.registerTool(
    "blog_upload_image",
    {
      title: "Upload a small blog image inline",
      description:
        "Uploads one blog image carried in the call as base64, up to 1.5MB, and returns its stored path to pass as coverImage. Only for an environment that cannot run curl: base64 costs about 1.4 characters of the conversation per byte, so prefer blog_start_image_upload whenever you have a shell. It does not attach the image to any post.",
      inputSchema: z.object({
        slug: SLUG,
        locale: LOCALE,
        contentBase64: z.string().min(1).max(2_200_000).describe("The whole file, base64, unchanged (for example `base64 -w0 cover.png`)."),
      }),
      annotations: TOOL_ANNOTATIONS.blog_upload_image,
    },
    async (args: { slug: string; locale: Locale; contentBase64: string }, ctx: ServerContext) => {
      try {
        const actor = actorOf(ctx);
        const writer = writerOf(actor);
        // Checked here rather than through decodeInlineFile's own size
        // message, which points at the documents' upload tool.
        const decoded = decodeInlineFile(args.contentBase64, Number.MAX_SAFE_INTEGER);
        if (!decoded.ok) throw new DomainError("blog.badBase64", decoded.message.replace(/start_document_upload/g, "blog_start_image_upload"));
        if (decoded.content.byteLength > MAX_INLINE_BLOG_IMAGE_BYTES) {
          throw new DomainError("blog.inlineTooLarge", `The image is ${(decoded.content.byteLength / 1024 / 1024).toFixed(1)}MB, over the 1.5MB inline limit. Use blog_start_image_upload and curl instead`);
        }
        await limitWrites(actor);
        const stored = await storeBlogImage(actor, writer, { slug: args.slug, locale: args.locale }, decoded.content, "mcp-inline");
        return toolJson({ stored: true, path: stored.path, type: stored.type, sizeKB: stored.sizeKB, next: `Pass "${stored.path}" as coverImage when saving.` });
      } catch (err) {
        return fail("blog_upload_image", err);
      }
    }
  );

  server.registerTool(
    "blog_save_post",
    {
      title: "Save one blog post as a draft",
      description:
        "Creates or updates one language of a blog post (by locale and slug) as a draft, after running the style guide's checks: any error refuses the save and lists them. It never publishes: a new post or a draft stays a draft, and a published post stays published (only with the publish level; with the draft level a published post is refused). The author is the signed-in person. For a new he + en pair use blog_save_post_pair instead; use this to fix one language. Saving right after a create works: it reads the newest version, deployed or not. Pass idempotencyKey so a retry never writes twice.",
      inputSchema: z.object({
        locale: LOCALE,
        post: POST,
        translationOf: SLUG.nullable().optional().describe("The slug of the same post in the other language. Leave out to keep the current one."),
        allowComparisonTerms: z.boolean().optional(),
        idempotencyKey: IDEMPOTENCY_KEY,
      }),
      annotations: TOOL_ANNOTATIONS.blog_save_post,
    },
    async (
      args: { locale: Locale; post: z.infer<typeof POST>; translationOf?: string | null; allowComparisonTerms?: boolean; idempotencyKey?: string },
      ctx: ServerContext
    ) => {
      try {
        const actor = actorOf(ctx);
        const writer = writerOf(actor);
        await limitWrites(actor);
        const result = await saveBlogPost(actor, writer, args.locale, asInput(args.post), {
          translationOf: args.translationOf,
          allowComparisonTerms: args.allowComparisonTerms,
          idempotencyKey: args.idempotencyKey,
        });
        return toolJson({
          saved: true,
          ...result,
          next: result.commit
            ? "Saved. It shows in the admin after the deploy (1 to 2 minutes); blog_status with waitSeconds tells you when. Give the user the admin link and the warnings, if any."
            : result.replayed
              ? "This key was already saved; nothing was written again."
              : "Nothing changed: the post already says exactly this.",
        });
      } catch (err) {
        return fail("blog_save_post", err);
      }
    }
  );

  server.registerTool(
    "blog_save_post_pair",
    {
      title: "Save a he + en blog post pair as drafts",
      description:
        "Saves the Hebrew and English versions of a post together, as drafts, in one commit, each naming the other in translationOf. Runs the style guide's checks on both first; any error refuses the whole save and lists them. It uploads nothing (covers are paths from blog_start_image_upload) and never publishes; an existing published post stays published, and with the draft level it is refused. The author is the signed-in person. This is the normal way to save a new post. Pass idempotencyKey so a retry never writes twice.",
      inputSchema: z.object({
        he: POST,
        en: POST,
        allowComparisonTerms: z.boolean().optional(),
        idempotencyKey: IDEMPOTENCY_KEY,
      }),
      annotations: TOOL_ANNOTATIONS.blog_save_post_pair,
    },
    async (args: { he: z.infer<typeof POST>; en: z.infer<typeof POST>; allowComparisonTerms?: boolean; idempotencyKey?: string }, ctx: ServerContext) => {
      try {
        const actor = actorOf(ctx);
        const writer = writerOf(actor);
        await limitWrites(actor);
        const result = await saveBlogPostPair(actor, writer, { he: asInput(args.he), en: asInput(args.en), allowComparisonTerms: args.allowComparisonTerms }, { idempotencyKey: args.idempotencyKey });
        return toolJson({
          saved: true,
          ...result,
          next: result.replayed
            ? "This key was already saved; nothing was written again."
            : "Saved as drafts. Both show in the admin after the deploy (1 to 2 minutes); blog_status with waitSeconds and pair: true tells you when. Give the user both admin links and the warnings, if any. Publish only when the user asks.",
        });
      } catch (err) {
        return fail("blog_save_post_pair", err);
      }
    }
  );

  server.registerTool(
    "blog_publish",
    {
      title: "Publish a blog post",
      description:
        "Publishes a saved blog post on the public site, or with pair: true both languages together in one commit (so the language toggle works as soon as they are live). Call it only when the user asked to publish, and pass confirm: true. Needs the publish blog level; the draft level is refused. It never runs as part of another tool, and changes nothing but the draft flag and the publication date (today). It returns at once with live: false; then call blog_status with waitSeconds.",
      inputSchema: z.object({
        locale: LOCALE,
        slug: SLUG,
        pair: z.boolean().default(false).describe("true publishes this post and the one its translationOf names, together."),
        confirm: z.literal(true).describe("true, after the user asked to publish."),
      }),
      annotations: TOOL_ANNOTATIONS.blog_publish,
    },
    async (args: { locale: Locale; slug: string; pair?: boolean; confirm: true }, ctx: ServerContext) => {
      try {
        const actor = actorOf(ctx);
        const writer = writerOf(actor);
        if (args.confirm !== true) throw new DomainError("blog.confirm", "publishing needs confirm: true, after the user asked to publish");
        await limitWrites(actor);
        return toolJson(await setBlogPublished(actor, writer, { locale: args.locale, slug: args.slug }, true, !!args.pair));
      } catch (err) {
        return fail("blog_publish", err);
      }
    }
  );

  server.registerTool(
    "blog_unpublish",
    {
      title: "Take a blog post off the site",
      description:
        "Turns a published blog post back into a draft, so it leaves the public site; pair: true does both languages together. Call it only when the user asked, and pass confirm: true. Needs the publish blog level. It deletes nothing (deleting stays in the admin screen) and changes nothing but the draft flag.",
      inputSchema: z.object({
        locale: LOCALE,
        slug: SLUG,
        pair: z.boolean().default(false),
        confirm: z.literal(true).describe("true, after the user asked to take it down."),
      }),
      annotations: TOOL_ANNOTATIONS.blog_unpublish,
    },
    async (args: { locale: Locale; slug: string; pair?: boolean; confirm: true }, ctx: ServerContext) => {
      try {
        const actor = actorOf(ctx);
        const writer = writerOf(actor);
        if (args.confirm !== true) throw new DomainError("blog.confirm", "unpublishing needs confirm: true, after the user asked");
        await limitWrites(actor);
        return toolJson(await setBlogPublished(actor, writer, { locale: args.locale, slug: args.slug }, false, !!args.pair));
      } catch (err) {
        return fail("blog_unpublish", err);
      }
    }
  );

  server.registerTool(
    "blog_status",
    {
      title: "Check whether a blog write is live",
      description: `Says whether the last write to a blog post is deployed (live), what its public page answers, and the deploy's state; with pair: true also the other language and whether the language toggle links them. waitSeconds (up to 50) waits on the server and returns as soon as it is ready, so you never poll by hand: after a save or a publish, call it with waitSeconds: 50, and again if it is still not ready. It never changes anything. ${FIELD_NOTES_SENTENCE}`,
      inputSchema: z.object({
        locale: LOCALE,
        slug: SLUG,
        pair: z.boolean().default(false),
        waitSeconds: z.number().int().min(0).max(50).default(0),
      }),
      annotations: TOOL_ANNOTATIONS.blog_status,
    },
    async (args: { locale: Locale; slug: string; pair?: boolean; waitSeconds?: number }, ctx: ServerContext) => {
      try {
        writerOf(actorOf(ctx));
        const status = await blogStatus({ locale: args.locale, slug: args.slug }, { pair: !!args.pair, waitSeconds: args.waitSeconds ?? 0 });
        return toolJson(withFieldNotes(status as unknown as Record<string, unknown>, BLOG_STATUS_NOTES));
      } catch (err) {
        return fail("blog_status", err);
      }
    }
  );
}

/// The blog tools' names, for the route's gate and the tests.
export const BLOG_TOOL_NAMES = [
  "blog_list_posts",
  "blog_get_post",
  "blog_check_post",
  "blog_start_image_upload",
  "blog_upload_image",
  "blog_save_post",
  "blog_save_post_pair",
  "blog_publish",
  "blog_unpublish",
  "blog_status",
] as const;
