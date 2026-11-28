import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commitFiles, commitState, deleteFile, filesChangedSince, getFile, getFileSha, githubBranch, isGithubConfigured, lastCommitFor, listFolder, putFile } from "@/lib/github";

// lib/github.ts (28.11.2026 coverage pass): the GitHub calls the blog is
// written through, from the admin screen and from the Ankora MCP. A fake
// GitHub API stands in for fetch, so each test sees the requests made.

type Call = { method: string; url: string; body: Record<string, any> | null };
let calls: Call[];
let reply: (c: Call) => Response;

beforeEach(() => {
  calls = [];
  vi.stubEnv("GITHUB_TOKEN", "test-token");
  vi.stubEnv("GITHUB_OWNER", "arielankora");
  vi.stubEnv("GITHUB_REPO", "ankora-website");
  vi.stubEnv("GITHUB_BRANCH", "main");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const c = { method: init?.method ?? "GET", url: String(url), body: init?.body ? JSON.parse(String(init.body)) : null };
      calls.push(c);
      return reply(c);
    })
  );
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const API = "https://api.github.com/repos/arielankora/ankora-website";

describe("configuration", () => {
  it("is configured with the three variables, and names the branch", () => {
    expect(isGithubConfigured()).toBe(true);
    expect(githubBranch()).toBe("main");
    vi.stubEnv("GITHUB_TOKEN", "");
    expect(isGithubConfigured()).toBe(false);
    expect(() => githubBranch()).toThrow(/isn't configured/);
  });
});

describe("reading", () => {
  it("getFile decodes the file and gives its blob sha, on the branch", async () => {
    reply = () => Response.json({ type: "file", encoding: "base64", content: Buffer.from("שלום\n").toString("base64"), sha: "abc" });
    expect(await getFile("content/blog/he/x.mdx")).toEqual({ content: "שלום\n", sha: "abc" });
    expect(calls[0].url).toBe(`${API}/contents/content/blog/he/x.mdx?ref=main`);
  });

  it("getFile is null for a missing file or a folder", async () => {
    reply = () => new Response("nf", { status: 404 });
    expect(await getFile("nope")).toBeNull();
    reply = () => Response.json([{ type: "file" }]);
    expect(await getFile("content/blog/he")).toBeNull();
  });

  it("listFolder keeps files only", async () => {
    reply = () =>
      Response.json([
        { type: "file", name: "a.mdx", path: "content/blog/he/a.mdx", sha: "1" },
        { type: "dir", name: "x", path: "content/blog/he/x", sha: "2" },
      ]);
    expect(await listFolder("content/blog/he")).toEqual([{ name: "a.mdx", path: "content/blog/he/a.mdx", sha: "1" }]);
  });

  it("lastCommitFor gives the newest commit on the path", async () => {
    reply = () => Response.json([{ sha: "c1", commit: { message: "blog: save\n\nbody", committer: { date: "2026-11-28T10:00:00Z" } } }]);
    expect(await lastCommitFor("content/blog/he/x.mdx")).toEqual({ sha: "c1", date: "2026-11-28T10:00:00Z", message: "blog: save" });
    expect(calls[0].url).toBe(`${API}/commits?sha=main&path=content%2Fblog%2Fhe%2Fx.mdx&per_page=1`);
  });

  it("filesChangedSince lists files after a commit, and is null when it cannot tell", async () => {
    reply = () => Response.json({ status: "ahead", ahead_by: 2, files: [{ filename: "content/blog/he/x.mdx" }] });
    expect(await filesChangedSince("abc1234")).toEqual({ files: ["content/blog/he/x.mdx"], aheadBy: 2 });
    expect(calls[0].url).toBe(`${API}/compare/abc1234...main`);
    reply = () => Response.json({ status: "diverged", ahead_by: 1 });
    expect(await filesChangedSince("abc1234")).toBeNull();
  });

  it("commitState prefers Vercel's status, and never throws", async () => {
    reply = () => Response.json({ state: "pending", statuses: [{ context: "ci", state: "success", description: null }, { context: "Vercel", state: "pending", description: "Building" }] });
    expect(await commitState("c1")).toEqual({ state: "pending", description: "Building" });
    reply = () => new Response("boom", { status: 500 });
    expect(await commitState("c1")).toBeNull();
  });

  it("throws with the status on any other failure", async () => {
    reply = () => new Response("rate limited", { status: 403 });
    await expect(getFile("x")).rejects.toThrow(/failed \(403\)/);
  });
});

describe("commitFiles", () => {
  function happy(c: Call): Response {
    if (c.url.endsWith("/git/ref/heads/main")) return Response.json({ object: { sha: "parent" } });
    if (c.url.endsWith("/git/commits/parent")) return Response.json({ tree: { sha: "base-tree" } });
    if (c.url.endsWith("/git/blobs")) return Response.json({ sha: "blob-1" });
    if (c.url.endsWith("/git/trees")) return Response.json({ sha: "new-tree" });
    if (c.url.endsWith("/git/commits")) return Response.json({ sha: "new-commit" });
    if (c.url.endsWith("/git/refs/heads/main")) return Response.json({});
    return new Response("unexpected", { status: 500 });
  }

  it("writes several files in one commit on the branch, never forced", async () => {
    reply = happy;
    const sha = await commitFiles(
      [
        { path: "content/blog/he/a.mdx", content: "he" },
        { path: "content/blog/en/a.mdx", content: "en" },
      ],
      "blog: save pair"
    );
    expect(sha).toBe("new-commit");
    const tree = calls.find((c) => c.url.endsWith("/git/trees"))!.body!;
    expect(tree.base_tree).toBe("base-tree");
    expect(tree.tree).toEqual([
      { path: "content/blog/he/a.mdx", mode: "100644", type: "blob", content: "he" },
      { path: "content/blog/en/a.mdx", mode: "100644", type: "blob", content: "en" },
    ]);
    expect(calls.find((c) => c.url.endsWith("/git/commits"))!.body).toEqual({ message: "blog: save pair", tree: "new-tree", parents: ["parent"] });
    const move = calls.find((c) => c.method === "PATCH")!;
    expect(move.body).toEqual({ sha: "new-commit", force: false });
  });

  it("uploads a binary file as a blob first", async () => {
    reply = happy;
    await commitFiles([{ path: "public/blog/a-1.png", content: "iVBORw0KGgo=", encoding: "base64" }], "blog: image");
    expect(calls.find((c) => c.url.endsWith("/git/blobs"))!.body).toEqual({ content: "iVBORw0KGgo=", encoding: "base64" });
    expect(calls.find((c) => c.url.endsWith("/git/trees"))!.body!.tree[0]).toEqual({ path: "public/blog/a-1.png", mode: "100644", type: "blob", sha: "blob-1" });
  });

  it("starts again from the new head when someone committed meanwhile", async () => {
    let moves = 0;
    reply = (c) => (c.method === "PATCH" && moves++ === 0 ? new Response("not a fast forward", { status: 422 }) : happy(c));
    expect(await commitFiles([{ path: "a", content: "x" }], "m")).toBe("new-commit");
    expect(calls.filter((c) => c.url.endsWith("/git/ref/heads/main"))).toHaveLength(2);
  });

  it("gives up after three tries rather than looping", async () => {
    reply = (c) => (c.method === "PATCH" ? new Response("not a fast forward", { status: 422 }) : happy(c));
    await expect(commitFiles([{ path: "a", content: "x" }], "m")).rejects.toThrow(/update ref failed \(422\)/);
    expect(calls.filter((c) => c.method === "PATCH")).toHaveLength(3);
  });
});

describe("the admin screen's calls", () => {
  it("putFile updates with the current sha, and getFileSha is null for a new file", async () => {
    reply = (c) => (c.method === "GET" ? Response.json({ sha: "old" }) : Response.json({ commit: { sha: "c" } }));
    await putFile("content/blog/he/a.mdx", "text", "blog: update");
    const put = calls.find((c) => c.method === "PUT")!;
    expect(put.body).toEqual({ message: "blog: update", branch: "main", content: Buffer.from("text").toString("base64"), sha: "old" });
    reply = () => new Response("nf", { status: 404 });
    expect(await getFileSha("content/blog/he/new.mdx")).toBeNull();
  });

  it("deleteFile skips a file that is not there", async () => {
    reply = () => new Response("nf", { status: 404 });
    expect(await deleteFile("content/blog/he/gone.mdx", "blog: delete")).toEqual({ skipped: true });
  });
});
