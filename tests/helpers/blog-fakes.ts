// In-memory stand-ins for the blog tools' outside world (28.11.2026):
// the repository on GitHub (lib/github.ts), the audit log, and the MCP file
// tickets. lib/app-domain/blog-posts.ts and blog-images.ts run for real on
// top of them, so a test sees exactly which files a tool committed, in how
// many commits, and what it recorded.
//
// Used through vi.mock in tests/unit/mcp/blog-*.test.ts.

import crypto from "crypto";

export type Commit = { sha: string; message: string; files: { path: string; content: string; encoding?: string }[] };

export function createFakeRepo() {
  const files = new Map<string, string>();
  const commits: Commit[] = [];
  const blobSha = (text: string) => {
    const body = Buffer.from(text, "utf8");
    return crypto.createHash("sha1").update(Buffer.concat([Buffer.from(`blob ${body.byteLength}\0`), body])).digest("hex");
  };
  const github = {
    isGithubConfigured: () => true,
    githubBranch: () => "main",
    getFile: async (path: string) => (files.has(path) ? { content: files.get(path)!, sha: blobSha(files.get(path)!) } : null),
    listFolder: async (dir: string) =>
      [...files.keys()]
        .filter((p) => p.startsWith(`${dir}/`) && !p.slice(dir.length + 1).includes("/"))
        .map((p) => ({ name: p.slice(dir.length + 1), path: p, sha: blobSha(files.get(p)!) })),
    commitFiles: async (list: Commit["files"], message: string) => {
      const sha = crypto.randomBytes(20).toString("hex");
      for (const f of list) files.set(f.path, f.encoding === "base64" ? `base64:${f.content}` : f.content);
      commits.push({ sha, message, files: list });
      return sha;
    },
    lastCommitFor: async (path: string) => {
      const c = [...commits].reverse().find((x) => x.files.some((f) => f.path === path));
      return c ? { sha: c.sha, date: "2026-11-28T10:00:00Z", message: c.message } : null;
    },
    filesChangedSince: async (base: string) => {
      const i = commits.findIndex((c) => c.sha.startsWith(base));
      const after = i === -1 ? commits : commits.slice(i + 1);
      return { files: [...new Set(after.flatMap((c) => c.files.map((f) => f.path)))], aheadBy: after.length };
    },
    commitState: async () => ({ state: "pending", description: "Deployment is building" }),
    putFile: async () => ({}),
    getFileSha: async () => null,
    deleteFile: async () => ({}),
  };
  return { files, commits, github, blobSha };
}

export type AuditRow = { actorId: string | null; action: string; entityType: string; entityId?: string | null; before?: unknown; after?: unknown; createdAt: Date };

export function createFakeAudit() {
  const rows: AuditRow[] = [];
  return {
    rows,
    recordAudit: async (params: Omit<AuditRow, "createdAt">) => {
      rows.push({ ...params, createdAt: new Date() });
    },
    /// prisma.auditEvent.findMany, for the one query the blog makes.
    findMany: async ({ where }: { where: { actorId: string; action: string; createdAt: { gte: Date }; afterJson: { path: string[]; equals: string } } }) =>
      rows
        .filter(
          (r) =>
            r.actorId === where.actorId &&
            r.action === where.action &&
            r.createdAt >= where.createdAt.gte &&
            (r.after as Record<string, unknown> | undefined)?.[where.afterJson.path[0]] === where.afterJson.equals
        )
        .map((r) => ({ entityId: r.entityId ?? null, afterJson: r.after })),
  };
}

type Ticket = Record<string, unknown> & { id: string; tokenHash: string; usedAt: Date | null; expiresAt: Date };

export function createFakeTickets() {
  const rows: Ticket[] = [];
  return {
    rows,
    mcpFileTicket: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: `t${rows.length + 1}`, usedAt: null, ...data } as Ticket;
        rows.push(row);
        return row;
      },
      findUnique: async ({ where }: { where: { tokenHash: string } }) => rows.find((r) => r.tokenHash === where.tokenHash) ?? null,
      updateMany: async ({ where, data }: { where: { id: string; usedAt: null; expiresAt: { gt: Date } }; data: Partial<Ticket> }) => {
        const r = rows.find((x) => x.id === where.id && x.usedAt === null && x.expiresAt > where.expiresAt.gt);
        if (!r) return { count: 0 };
        Object.assign(r, data);
        return { count: 1 };
      },
      update: async ({ where, data }: { where: { id: string }; data: Partial<Ticket> }) => {
        const r = rows.find((x) => x.id === where.id)!;
        Object.assign(r, data);
        return r;
      },
    },
  };
}

/// A real 1x1 PNG.
export const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64"
);

/// Named .png, and is not one: an SVG with a script in it.
export const FAKE_PNG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>', "utf8");

/// A post that passes every error rule of the style guide (warnings allowed).
export function validPost(locale: "he" | "en", slug: string) {
  const he = locale === "he";
  const para = he
    ? "המשפט הזה מסביר בקצרה מה הפוסט אומר ולמה זה חשוב לקורא שמנהל עסק קטן ועמוס."
    : "This sentence explains briefly what the post says and why it matters to a reader running a busy small business.";
  return {
    title: he ? "האם האימייל הקר מת? מה למדנו מקמפיינים קטנים" : "Is cold email dead? What small campaigns taught us",
    slug,
    excerpt: he ? "מה למדנו משישה קמפיינים קטנים עם הרבה מענה." : "What we learned from six small campaigns with many replies.",
    category: "business-operations",
    tags: he ? ["אימייל", "מכירות", "קמפיינים", "לקוחות"] : ["email", "sales", "campaigns", "clients"],
    content: `${para}\n\n## ${he ? "למה זה עובד?" : "Why does it work?"}\n\n${para}\n`,
    faq: [1, 2, 3].map((i) => ({ q: he ? `שאלה מספר ${i}?` : `Question number ${i}?`, a: para })),
  };
}
