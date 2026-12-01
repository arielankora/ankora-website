import "server-only";
import crypto from "crypto";
import type { User } from "@prisma/client";
import type { Locale } from "@/content";
import { prisma } from "@/lib/prisma";
import { recordAudit } from "@/lib/app-auth/audit";
import { DomainError } from "@/lib/domain-error";
import { localDateKey } from "@/lib/timezone";
import { appBaseUrl } from "@/lib/email-templates";
import { checkPostBundle, type BlogFinding } from "@/lib/blog-check.mjs";
import { agentWriteRefusal, type BlogMcpWriter } from "@/lib/blog-agent-auth";
import { parsePostFile, postFilePath, readBuildPostFile, serializePost, type BlogPost } from "@/lib/blog";
import { BLOG_CATEGORY_SLUGS, COVER_IMAGE_POSITIONS, cleanFaq, cleanSeoTitle, type CoverImagePosition } from "@/lib/blog-shared";
import { commitFiles, commitState, filesChangedSince, getFile, isGithubConfigured, lastCommitFor, listFolder } from "@/lib/github";

// The blog on the Ankora MCP (28.11.2026): the server half of the blog_*
// tools in lib/mcp/blog-tools.ts.
//
// Same storage as the admin screen: a post is content/blog/<locale>/<slug>.mdx
// in this repository, written through the GitHub API (lib/github.ts) and
// served after the deploy its commit triggers. Same serializer (serializePost),
// same checks as the admin routes and the agent tokens (agentWriteRefusal),
// and the same style-guide rules as the CLI (lib/blog-check.mjs).
//
// What differs, and why:
//
//   * Reads come from the branch on GitHub, not from this build. The build
//     lags a write by a deploy (1 to 2 minutes); on 28.11.2026 every update
//     in that window 404'd and Claude polled by hand. The branch is the truth
//     the next deploy will serve, so an update right after a create finds it.
//   * A pair is ONE commit. Both languages deploy together, so the language
//     toggle (which needs both live, getBlogTranslationPairs) works the moment
//     either one does.
//   * Saving never publishes. A save on a new or draft post leaves a draft.
//     A save on a published post by a publish-level writer keeps it published
//     (a correction must not take a live post down); a draft-level writer
//     cannot touch it at all. Publishing is its own tool, with confirm.
//   * The author is the signed-in person, from BLOG_WRITERS. Never an argument.
//   * Every write leaves an AuditEvent: who, which post, title, draft flag,
//     commit. An idempotencyKey is kept on it, so a retried call replays the
//     first result instead of writing again.

export const BLOG_LOCALES = ["he", "en"] as const satisfies readonly Locale[];
const SAFE_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/// Paths blog_start_image_upload and blog_upload_image hand out, and nothing else.
export const COVER_PATH = /^\/blog\/[a-z0-9]+(?:-[a-z0-9]+)*-\d{10,}\.(?:png|jpg|webp)$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_CONTENT = 100_000;
const MAX_TAGS = 12;
const MAX_TAG = 60;
const IDEMPOTENCY_WINDOW_MS = 24 * 60 * 60 * 1000;

export type BlogPostInput = {
  title: string;
  /// The page's <title> when the title is too long for one. Absent keeps the
  /// current one; null removes it.
  seoTitle?: string | null;
  slug: string;
  excerpt: string;
  category: string;
  tags: string[];
  content: string;
  faq: { q: string; a: string }[];
  /// A path from blog_start_image_upload or blog_upload_image. Absent keeps
  /// the current cover; null removes it.
  coverImage?: string | null;
  coverImagePosition?: CoverImagePosition;
  /// YYYY-MM-DD. Absent keeps the current date, or today for a new post.
  publishedAt?: string;
};

export type PostRef = { locale: Locale; slug: string };
const key = (r: PostRef) => `${r.locale}/${r.slug}`;

function assertConfigured() {
  if (!isGithubConfigured()) throw new DomainError("blog.notConfigured", "Blog publishing is not configured on this server (GITHUB_TOKEN, GITHUB_OWNER and GITHUB_REPO). Do not retry; tell the user.");
}

export function assertSafeSlug(slug: string, field = "slug") {
  if (!slug || slug.length > 120 || !SAFE_SLUG.test(slug)) {
    throw new DomainError("blog.badSlug", `${field} "${slug}" must be lowercase Latin words, digits and hyphens (for example cold-email-micro-campaigns).`);
  }
}

function today(): string {
  return localDateKey(new Date());
}

export function adminUrl(r: PostRef): string {
  return `${appBaseUrl()}/he/admin/posts/edit?locale=${r.locale}&slug=${r.slug}`;
}

export function publicUrl(r: PostRef): string {
  return `${appBaseUrl()}/${r.locale}/blog/${r.slug}`;
}

/** The git blob sha of a text, as GitHub computes it for a file. */
export function gitBlobSha(text: string): string {
  const body = Buffer.from(text, "utf8");
  return crypto.createHash("sha1").update(Buffer.concat([Buffer.from(`blob ${body.byteLength}\0`), body])).digest("hex");
}

// ----------------------------------------------------------------- reading

export type StoredPost = { post: BlogPost; raw: string; sha: string; live: boolean };

/** The post as it is on the branch now, and whether this build has that version. */
export async function readLatestPost(r: PostRef): Promise<StoredPost | null> {
  assertConfigured();
  assertSafeSlug(r.slug);
  const file = await getFile(postFilePath(r.locale, r.slug));
  if (!file) return null;
  const build = readBuildPostFile(r.locale, r.slug);
  return {
    post: parsePostFile(r.locale, r.slug, file.content),
    raw: file.content,
    sha: file.sha,
    live: build !== null && gitBlobSha(build) === file.sha,
  };
}

export type ListedPost = {
  slug: string;
  locale: Locale;
  title: string;
  status: "draft" | "published";
  publishedAt: string;
  updatedAt: string | null;
  author: string;
  translationOf: string | null;
  live: boolean;
  adminUrl: string;
  publicUrl: string;
};

/**
 * Every post on the branch. A file whose blob matches this build is read
 * from the build; only the ones written since the deploy are fetched.
 */
export async function listLatestPosts(filter: { locale?: Locale; status: "draft" | "published" | "all" }): Promise<ListedPost[]> {
  assertConfigured();
  const out: ListedPost[] = [];
  for (const locale of filter.locale ? [filter.locale] : BLOG_LOCALES) {
    const files = (await listFolder(`content/blog/${locale}`)).filter((f) => f.name.endsWith(".mdx"));
    const posts = await Promise.all(
      files.map(async (f) => {
        const slug = f.name.replace(/\.mdx$/, "");
        if (!SAFE_SLUG.test(slug)) return null;
        const build = readBuildPostFile(locale, slug);
        const live = build !== null && gitBlobSha(build) === f.sha;
        const raw = live ? build! : (await getFile(f.path))?.content;
        if (raw === undefined) return null;
        const p = parsePostFile(locale, slug, raw);
        const ref = { locale, slug };
        return {
          slug,
          locale,
          title: p.title,
          status: p.draft ? "draft" : "published",
          publishedAt: p.publishedAt,
          updatedAt: p.updatedAt,
          author: p.author,
          translationOf: p.translationOf,
          live,
          adminUrl: adminUrl(ref),
          publicUrl: publicUrl(ref),
        } satisfies ListedPost;
      })
    );
    out.push(...posts.filter((p): p is ListedPost => p !== null));
  }
  return out
    .filter((p) => filter.status === "all" || p.status === filter.status)
    .sort((a, b) => (a.publishedAt < b.publishedAt ? 1 : a.publishedAt > b.publishedAt ? -1 : a.slug.localeCompare(b.slug)));
}

// ------------------------------------------------------------------ checks

/** The style-guide findings for one or two languages, as the CLI words them. */
export function checkPosts(bundle: { he?: BlogPostInput; en?: BlogPostInput; allowComparisonTerms?: boolean }, requireHebrew: boolean): BlogFinding[] {
  return checkPostBundle(bundle, { requireHebrew });
}

/** Rules the style check does not cover but a write must hold. */
function validateInput(locale: Locale, p: BlogPostInput) {
  assertSafeSlug(p.slug, `${locale}.slug`);
  if (!(BLOG_CATEGORY_SLUGS as readonly string[]).includes(p.category)) throw new DomainError("blog.badCategory", `${locale}.category must be one of ${BLOG_CATEGORY_SLUGS.join(", ")}.`);
  if (p.content.length > MAX_CONTENT) throw new DomainError("blog.tooLong", `${locale}.content is over ${MAX_CONTENT.toLocaleString("en")} characters.`);
  if (p.tags.length > MAX_TAGS || p.tags.some((t) => !t.trim() || t.length > MAX_TAG)) throw new DomainError("blog.badTags", `${locale}.tags: at most ${MAX_TAGS} tags of up to ${MAX_TAG} characters each.`);
  if (p.coverImage !== undefined && p.coverImage !== null && !COVER_PATH.test(p.coverImage)) {
    throw new DomainError("blog.badCover", `${locale}.coverImage must be the path blog_start_image_upload or blog_upload_image returned (like /blog/${p.slug}-1764300000000.png), or null.`);
  }
  if (p.coverImagePosition !== undefined && !(COVER_IMAGE_POSITIONS as readonly string[]).includes(p.coverImagePosition)) throw new DomainError("blog.badPosition", `${locale}.coverImagePosition must be top, center or bottom.`);
  if (p.publishedAt !== undefined && !DATE.test(p.publishedAt)) throw new DomainError("blog.badDate", `${locale}.publishedAt must be YYYY-MM-DD.`);
}

function refuseOnErrors(findings: BlogFinding[]) {
  const errors = findings.filter((f) => f.level === "error");
  if (errors.length) {
    throw new DomainError("blog.styleErrors",
      `nothing was saved, the post breaks ${errors.length} style-guide rule(s): ${errors.map((e) => `${e.where}: ${e.msg}`).join("; ")}. Fix them (blog_check_post shows every finding) and save again`
    );
  }
}

// ------------------------------------------------------------------ saving

type Planned = {
  ref: PostRef;
  before: StoredPost | null;
  file: string;
  title: string;
  draft: boolean;
  changed: boolean;
};

function plan(writer: BlogMcpWriter, locale: Locale, input: BlogPostInput, existing: StoredPost | null, translationOf: string | null | undefined): Planned {
  const ref = { locale, slug: input.slug };
  const old = existing?.post ?? null;
  // Same rule as the admin routes for a draft-level token: a published post
  // is out of reach. A publish-level writer keeps it published.
  if (old && agentWriteRefusal(writer, { requestedDraft: old.draft, existingDraft: old.draft })) {
    throw new DomainError("blog.publishedPost", `${key(ref)} is published, and your blog level (draft) cannot change a published post. Ask someone with the publish level, or edit it in the admin screen.`);
  }
  const fields = {
    title: input.title.trim(),
    seoTitle: input.seoTitle !== undefined ? cleanSeoTitle(input.seoTitle) : old?.seoTitle ?? null,
    excerpt: input.excerpt.trim(),
    category: input.category as BlogPost["category"],
    tags: input.tags.map((t) => t.trim()),
    coverImage: input.coverImage !== undefined ? input.coverImage : old?.coverImage ?? null,
    coverImagePosition: input.coverImagePosition ?? old?.coverImagePosition ?? "center",
    author: writer.author[locale],
    publishedAt: input.publishedAt ?? old?.publishedAt ?? today(),
    updatedAt: old?.updatedAt ?? null,
    draft: old ? old.draft : true,
    translationOf: translationOf === undefined ? old?.translationOf ?? null : translationOf,
    faq: cleanFaq(input.faq),
  };
  // Saving the same post again changes nothing, not even updatedAt, so a
  // retry costs no commit and no deploy.
  const same = existing !== null && serializePost(fields, input.content) === existing.raw;
  const file = same ? existing!.raw : serializePost({ ...fields, updatedAt: old ? today() : null }, input.content);
  return { ref, before: existing, file, title: input.title.trim(), draft: old ? old.draft : true, changed: existing?.raw !== file };
}

export type SavedPost = {
  locale: Locale;
  slug: string;
  created: boolean;
  changed: boolean;
  draft: boolean;
  translationOf: string | null;
  commit: string | null;
  adminUrl: string;
  publicUrl: string;
};

export type SaveResult = { posts: SavedPost[]; commit: string | null; replayed: boolean; warnings: BlogFinding[] };

/// Earlier writes with this key by this person, within a day.
async function priorWithKey(actor: User, idempotencyKey: string) {
  return prisma.auditEvent.findMany({
    where: {
      actorId: actor.id,
      action: "blog_post.save",
      createdAt: { gte: new Date(Date.now() - IDEMPOTENCY_WINDOW_MS) },
      afterJson: { path: ["idempotencyKey"], equals: idempotencyKey },
    },
    orderBy: { createdAt: "asc" },
    select: { entityId: true, afterJson: true },
  });
}

async function replay(actor: User, idempotencyKey: string | undefined, refs: PostRef[]): Promise<SaveResult | null> {
  if (!idempotencyKey) return null;
  const prior = await priorWithKey(actor, idempotencyKey);
  if (!prior.length) return null;
  const wanted = refs.map(key).sort().join(",");
  const had = [...new Set(prior.map((p) => p.entityId ?? ""))].sort().join(",");
  if (wanted !== had) {
    throw new DomainError("blog.idempotencyMismatch", `idempotencyKey "${idempotencyKey}" was already used today for ${had}, not ${wanted}. Use a new key for a different post`);
  }
  const posts = prior.map((p) => (p.afterJson as { result: SavedPost }).result);
  return { posts, commit: posts.find((p) => p.commit)?.commit ?? null, replayed: true, warnings: [] };
}

async function write(actor: User, writer: BlogMcpWriter, planned: Planned[], message: string, idempotencyKey?: string): Promise<SaveResult> {
  const toCommit = planned.filter((p) => p.changed);
  const commit = toCommit.length ? await commitFiles(toCommit.map((p) => ({ path: postFilePath(p.ref.locale, p.ref.slug), content: p.file })), message) : null;
  const posts: SavedPost[] = planned.map((p) => ({
    locale: p.ref.locale,
    slug: p.ref.slug,
    created: p.before === null,
    changed: p.changed,
    draft: p.draft,
    translationOf: parsePostFile(p.ref.locale, p.ref.slug, p.file).translationOf,
    commit: p.changed ? commit : null,
    adminUrl: adminUrl(p.ref),
    publicUrl: publicUrl(p.ref),
  }));
  for (const [i, p] of planned.entries()) {
    await recordAudit({
      actorId: actor.id,
      action: "blog_post.save",
      entityType: "BlogPost",
      entityId: key(p.ref),
      before: p.before ? { title: p.before.post.title, draft: p.before.post.draft } : null,
      after: { via: "mcp", person: writer.person, title: p.title, draft: p.draft, commit: posts[i].commit, changed: p.changed, idempotencyKey: idempotencyKey ?? null, result: posts[i] },
    });
  }
  return { posts, commit, replayed: false, warnings: [] };
}

/** blog_save_post: one language, created or updated, always a draft unless already published. */
export async function saveBlogPost(
  actor: User,
  writer: BlogMcpWriter,
  locale: Locale,
  input: BlogPostInput,
  opts: { translationOf?: string | null; allowComparisonTerms?: boolean; idempotencyKey?: string } = {}
): Promise<SaveResult> {
  assertConfigured();
  validateInput(locale, input);
  if (opts.translationOf) assertSafeSlug(opts.translationOf, "translationOf");
  const findings = checkPosts({ [locale]: input, allowComparisonTerms: opts.allowComparisonTerms }, false);
  refuseOnErrors(findings);

  const ref = { locale, slug: input.slug };
  const replayed = await replay(actor, opts.idempotencyKey, [ref]);
  if (replayed) return replayed;

  const existing = await readLatestPost(ref);
  const p = plan(writer, locale, input, existing, opts.translationOf);
  const verb = existing ? "update" : "draft";
  const result = await write(actor, writer, [p], `blog: ${verb} "${p.title}" (${locale}) via MCP, ${writer.person}`, opts.idempotencyKey);
  return { ...result, warnings: findings };
}

/** blog_save_post_pair: he + en in one commit, paired with translationOf both ways. */
export async function saveBlogPostPair(
  actor: User,
  writer: BlogMcpWriter,
  pair: { he: BlogPostInput; en: BlogPostInput; allowComparisonTerms?: boolean },
  opts: { idempotencyKey?: string } = {}
): Promise<SaveResult> {
  assertConfigured();
  validateInput("he", pair.he);
  validateInput("en", pair.en);
  const findings = checkPosts(pair, true);
  refuseOnErrors(findings);

  const refs: PostRef[] = [
    { locale: "he", slug: pair.he.slug },
    { locale: "en", slug: pair.en.slug },
  ];
  const replayed = await replay(actor, opts.idempotencyKey, refs);
  if (replayed) return replayed;

  const [he, en] = await Promise.all(refs.map(readLatestPost));
  const planned = [plan(writer, "he", pair.he, he, pair.en.slug), plan(writer, "en", pair.en, en, pair.he.slug)];
  const result = await write(actor, writer, planned, `blog: save "${planned[0].title}" (he + en) via MCP, ${writer.person}`, opts.idempotencyKey);
  return { ...result, warnings: findings };
}

// --------------------------------------------------------------- publishing

export type PublishResult = {
  posts: { locale: Locale; slug: string; draft: boolean; changed: boolean; publicUrl: string; adminUrl: string }[];
  commit: string | null;
  live: false;
  next: string;
};

/** The posts a publish call means: one, or one and its counterpart. */
async function targets(r: PostRef, pair: boolean): Promise<StoredPost[]> {
  const first = await readLatestPost(r);
  if (!first) throw new DomainError("blog.notFound", `there is no ${key(r)} post. Check the slug with blog_list_posts`);
  if (!pair) return [first];
  const otherLocale: Locale = r.locale === "he" ? "en" : "he";
  const otherSlug = first.post.translationOf;
  if (!otherSlug) throw new DomainError("blog.noPair", `${key(r)} names no translation (translationOf), so there is no pair to publish. Save the pair with blog_save_post_pair, or publish one language`);
  const other = await readLatestPost({ locale: otherLocale, slug: otherSlug });
  if (!other) throw new DomainError("blog.noPair", `${key(r)} names ${otherLocale}/${otherSlug} as its translation, and that post does not exist`);
  return r.locale === "he" ? [first, other] : [other, first];
}

/** blog_publish and blog_unpublish. */
export async function setBlogPublished(actor: User, writer: BlogMcpWriter, r: PostRef, published: boolean, pair: boolean): Promise<PublishResult> {
  assertConfigured();
  const verb = published ? "publish" : "unpublish";
  if (writer.scope !== "publish") {
    throw new DomainError("blog.needsPublishLevel", `your blog level is draft, which cannot ${verb}. The post stays as it is; publishing is done by someone with the publish level, or from the admin screen`);
  }
  const found = await targets(r, pair);
  const day = today();
  const planned = found.map((s) => {
    const p = s.post;
    const wantDraft = !published;
    if (p.draft === wantDraft) return { s, file: s.raw, changed: false };
    const file = serializePost(
      {
        ...p,
        // A draft's date is the day it was written; the reader sees the day it went out.
        publishedAt: published ? day : p.publishedAt,
        draft: wantDraft,
      },
      p.content
    );
    return { s, file, changed: true };
  });
  const toCommit = planned.filter((p) => p.changed);
  const title = found[0].post.title;
  const commit = toCommit.length
    ? await commitFiles(
        toCommit.map((p) => ({ path: postFilePath(p.s.post.locale, p.s.post.slug), content: p.file })),
        `blog: ${verb} "${title}" (${toCommit.map((p) => p.s.post.locale).join(" + ")}) via MCP, ${writer.person}`
      )
    : null;
  for (const p of planned) {
    await recordAudit({
      actorId: actor.id,
      action: published ? "blog_post.publish" : "blog_post.unpublish",
      entityType: "BlogPost",
      entityId: key(p.s.post),
      before: { title: p.s.post.title, draft: p.s.post.draft },
      after: { via: "mcp", person: writer.person, title: p.s.post.title, draft: !published, changed: p.changed, commit: p.changed ? commit : null },
    });
  }
  return {
    posts: planned.map((p) => ({
      locale: p.s.post.locale,
      slug: p.s.post.slug,
      draft: !published,
      changed: p.changed,
      publicUrl: publicUrl(p.s.post),
      adminUrl: adminUrl(p.s.post),
    })),
    commit,
    live: false,
    next: commit
      ? `The change reaches the site with the deploy this commit starts, usually 1 to 2 minutes. Call blog_status with waitSeconds: 50${pair ? " and pair: true" : ""} to wait for it, instead of guessing.`
      : `Nothing changed: ${pair ? "both posts were" : "the post was"} already ${published ? "published" : "a draft"}.`,
  };
}

// ------------------------------------------------------------------- status

/**
 * The commit the live site is serving, asked of the live site itself
 * (/api/health, which answers it in short form). Over HTTP on purpose: a
 * function polling inside one invocation keeps running on the deployment it
 * started on, and its own VERCEL_GIT_COMMIT_SHA never moves.
 */
export async function deployedCommit(): Promise<string | null> {
  try {
    const res = await fetch(`${appBaseUrl()}/api/health`, { cache: "no-store", signal: AbortSignal.timeout(5000) });
    if (res.ok) {
      const json = (await res.json()) as { commit?: string | null };
      if (json.commit && /^[0-9a-f]{7,40}$/.test(json.commit)) return json.commit;
    }
  } catch {
    // Fall through to this build's own commit.
  }
  const own = process.env.VERCEL_GIT_COMMIT_SHA ?? "";
  return /^[0-9a-f]{7,40}$/.test(own) ? own : null;
}

async function pageStatus(url: string): Promise<{ status: number | null; html: string | null }> {
  try {
    const res = await fetch(url, { cache: "no-store", redirect: "follow", signal: AbortSignal.timeout(8000) });
    return { status: res.status, html: res.ok ? await res.text() : null };
  } catch {
    return { status: null, html: null };
  }
}

export type PostStatus = {
  locale: Locale;
  slug: string;
  exists: boolean;
  draft: boolean | null;
  /// The last write to this post is in the deployment the site serves. Null when that cannot be told.
  live: boolean | null;
  lastWrite: { commit: string; at: string | null; message: string } | null;
  deploy: { state: string; description: string | null } | null;
  publicPage: { url: string; status: number | null; expected: 200 | 404 };
  adminUrl: string;
};

export type BlogStatus = {
  posts: PostStatus[];
  ready: boolean;
  /// Both posts published and live, and each public page links the other (hreflang). Pairs only.
  languageToggle?: boolean;
  waitedSeconds: number;
  next: string;
};

async function statusOnce(r: PostRef, pair: boolean, deployed: string | null): Promise<{ posts: PostStatus[]; htmls: (string | null)[]; pairSlugs: PostRef[] }> {
  const first = await readLatestPost(r);
  const refs: PostRef[] = [r];
  if (pair && first?.post.translationOf) refs.push({ locale: r.locale === "he" ? "en" : "he", slug: first.post.translationOf });
  const changed = deployed ? await filesChangedSince(deployed).catch(() => null) : null;
  const posts: PostStatus[] = [];
  const htmls: (string | null)[] = [];
  for (const ref of refs) {
    const stored = ref === r ? first : await readLatestPost(ref);
    const path = postFilePath(ref.locale, ref.slug);
    const last = stored ? await lastCommitFor(path) : null;
    const live = !stored ? null : !last ? null : deployed && last.sha.startsWith(deployed) ? true : changed ? !changed.files.includes(path) : null;
    const page = await pageStatus(publicUrl(ref));
    posts.push({
      locale: ref.locale,
      slug: ref.slug,
      exists: !!stored,
      draft: stored ? stored.post.draft : null,
      live,
      lastWrite: last ? { commit: last.sha, at: last.date, message: last.message } : null,
      deploy: last && !live ? await commitState(last.sha) : null,
      publicPage: { url: publicUrl(ref), status: page.status, expected: stored && !stored.post.draft ? 200 : 404 },
      adminUrl: adminUrl(ref),
    });
    htmls.push(page.html);
  }
  return { posts, htmls, pairSlugs: refs };
}

function settled(posts: PostStatus[]): boolean {
  return posts.every((p) => p.exists && p.live === true && p.publicPage.status === p.publicPage.expected);
}

/** blog_status: is the last write deployed, does the public page answer, and optionally wait for both. */
export async function blogStatus(r: PostRef, opts: { pair?: boolean; waitSeconds?: number } = {}): Promise<BlogStatus> {
  assertConfigured();
  assertSafeSlug(r.slug);
  const wait = Math.max(0, Math.min(50, Math.floor(opts.waitSeconds ?? 0)));
  const started = Date.now();
  let snap = await statusOnce(r, !!opts.pair, await deployedCommit());
  while (!settled(snap.posts) && snap.posts.every((p) => p.exists) && Date.now() - started + 5000 <= wait * 1000) {
    await new Promise((res) => setTimeout(res, 5000));
    snap = await statusOnce(r, !!opts.pair, await deployedCommit());
  }
  const ready = settled(snap.posts);
  let languageToggle: boolean | undefined;
  if (opts.pair) {
    const [a, b] = snap.pairSlugs;
    languageToggle =
      snap.posts.length === 2 &&
      ready &&
      snap.posts.every((p) => p.draft === false) &&
      !!snap.htmls[0]?.includes(`/${b.locale}/blog/${b.slug}"`) &&
      !!snap.htmls[1]?.includes(`/${a.locale}/blog/${a.slug}"`);
  }
  const missing = snap.posts.filter((p) => !p.exists);
  return {
    posts: snap.posts,
    ready,
    ...(languageToggle !== undefined ? { languageToggle } : {}),
    waitedSeconds: Math.round((Date.now() - started) / 1000),
    next: missing.length
      ? `No post at ${missing.map((p) => `${p.locale}/${p.slug}`).join(", ")}. Check the slug with blog_list_posts.`
      : ready
        ? "Deployed. Hand the user the public and admin links."
        : snap.posts.some((p) => p.deploy?.state === "failure" || p.deploy?.state === "error")
          ? "The deploy for this commit failed. Do not retry the write; tell the user, with the commit."
          : "Not deployed yet. Call blog_status again with waitSeconds: 50.",
  };
}
