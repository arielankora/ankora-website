// Server-only helper around the GitHub Contents API. This is how the admin
// panel "publishes" a blog post: writing/updating/deleting a file in this
// repo, which triggers Vercel's normal git-based deploy. There is no
// database — content stays versioned in git, consistent with the rest of
// the site (content/he.ts, content/en.ts).
//
// Required env vars (set in Vercel, never hardcoded):
//   GITHUB_TOKEN   - a token with contents:write on this repo
//   GITHUB_OWNER   - repo owner, e.g. "arielankora"
//   GITHUB_REPO    - repo name, e.g. "ankora-website"
//   GITHUB_BRANCH  - branch to commit to. If unset, falls back to
//                     VERCEL_GIT_COMMIT_REF (the branch this deployment was
//                     built from, set automatically by Vercel) and then
//                     "main". This means every Preview deployment publishes
//                     to its OWN branch by default, so a post saved from a
//                     given preview URL always shows up on that same
//                     preview URL - no per-branch env var needed.

function config() {
  const token = process.env.GITHUB_TOKEN;
  const owner = process.env.GITHUB_OWNER;
  const repo = process.env.GITHUB_REPO;
  const branch = process.env.GITHUB_BRANCH || process.env.VERCEL_GIT_COMMIT_REF || "main";
  if (!token || !owner || !repo) {
    throw new Error(
      "Blog publishing isn't configured yet. GITHUB_TOKEN, GITHUB_OWNER, and GITHUB_REPO must be set."
    );
  }
  return { token, owner, repo, branch };
}

function apiUrl(path: string) {
  const { owner, repo } = config();
  return `https://api.github.com/repos/${owner}/${repo}/contents/${path}`;
}

function authHeaders() {
  const { token } = config();
  return {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "Content-Type": "application/json",
  };
}

export async function getFileSha(path: string): Promise<string | null> {
  const { branch } = config();
  const res = await fetch(`${apiUrl(path)}?ref=${encodeURIComponent(branch)}`, {
    headers: authHeaders(),
    cache: "no-store",
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`GitHub getFileSha failed (${res.status}): ${await res.text()}`);
  const json = await res.json();
  return json.sha as string;
}

export async function putFile(path: string, content: string, message: string, isBase64 = false) {
  const { branch } = config();
  const sha = await getFileSha(path);
  const body: Record<string, unknown> = {
    message,
    branch,
    content: isBase64 ? content : Buffer.from(content, "utf8").toString("base64"),
  };
  if (sha) body.sha = sha;

  const res = await fetch(apiUrl(path), {
    method: "PUT",
    headers: authHeaders(),
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`GitHub putFile failed (${res.status}): ${await res.text()}`);
  return res.json();
}

export async function deleteFile(path: string, message: string) {
  const { branch } = config();
  const sha = await getFileSha(path);
  if (!sha) return { skipped: true };

  const res = await fetch(apiUrl(path), {
    method: "DELETE",
    headers: authHeaders(),
    body: JSON.stringify({ message, branch, sha }),
  });
  if (!res.ok) throw new Error(`GitHub deleteFile failed (${res.status}): ${await res.text()}`);
  return res.json();
}

export function isGithubConfigured(): boolean {
  return !!(process.env.GITHUB_TOKEN && process.env.GITHUB_OWNER && process.env.GITHUB_REPO);
}

// ---------------------------------------------------------------------------
// Blog tools on the Ankora MCP (28.11.2026, lib/app-domain/blog-posts.ts).
//
// The server reads posts from its own deployed build, which lags a write by
// the deploy it triggers (1 to 2 minutes). The MCP tools read the branch
// instead, so an update right after a create finds the post, and they need
// to know which writes are deployed. These helpers are the reads that takes,
// plus a multi-file commit so a he + en pair lands in one commit and one
// deploy, and the language toggle works the moment it is live.

function repoUrl(path: string) {
  const { owner, repo } = config();
  return `https://api.github.com/repos/${owner}/${repo}/${path}`;
}

async function github<T>(path: string, init?: RequestInit): Promise<{ status: number; json: T | null }> {
  const res = await fetch(repoUrl(path), { ...init, headers: authHeaders(), cache: "no-store" });
  if (res.status === 404) return { status: 404, json: null };
  if (!res.ok) throw new Error(`GitHub ${init?.method ?? "GET"} ${path.split("?")[0]} failed (${res.status}): ${(await res.text()).slice(0, 300)}`);
  return { status: res.status, json: (await res.json()) as T };
}

export function githubBranch(): string {
  return config().branch;
}

/** A file on the branch as it is now: its text and its git blob sha. */
export async function getFile(path: string): Promise<{ content: string; sha: string } | null> {
  const { branch } = config();
  const { json } = await github<{ content?: string; encoding?: string; sha: string; type?: string }>(
    `contents/${path}?ref=${encodeURIComponent(branch)}`
  );
  if (!json || json.type !== "file") return null;
  const content = json.encoding === "base64" ? Buffer.from(json.content ?? "", "base64").toString("utf8") : json.content ?? "";
  return { content, sha: json.sha };
}

/** The files directly in a folder on the branch, with their blob shas. */
export async function listFolder(path: string): Promise<{ name: string; path: string; sha: string }[]> {
  const { branch } = config();
  const { json } = await github<{ name: string; path: string; sha: string; type: string }[]>(
    `contents/${path}?ref=${encodeURIComponent(branch)}`
  );
  return (json ?? []).filter((e) => e.type === "file").map(({ name, path: p, sha }) => ({ name, path: p, sha }));
}

export type CommitFile = { path: string; content: string; encoding?: "utf-8" | "base64" };

/**
 * Several files in ONE commit on the branch (Git Data API). Retries
 * when the branch moved between reading its head and moving it, which is
 * what a second writer at the same moment looks like.
 */
export async function commitFiles(files: CommitFile[], message: string): Promise<string> {
  const { branch } = config();
  // Binary content goes up as a blob first; text goes into the tree as is.
  const entries = await Promise.all(
    files.map(async (f) => ({
      path: f.path,
      mode: "100644",
      type: "blob",
      ...(f.encoding === "base64" ? { sha: await uploadBlob(f.content) } : { content: f.content }),
    }))
  );
  for (let attempt = 0; ; attempt++) {
    const ref = await github<{ object: { sha: string } }>(`git/ref/heads/${encodeURIComponent(branch)}`);
    if (!ref.json) throw new Error(`GitHub branch ${branch} not found.`);
    const parent = ref.json.object.sha;
    const parentCommit = await github<{ tree: { sha: string } }>(`git/commits/${parent}`);
    const tree = await github<{ sha: string }>("git/trees", {
      method: "POST",
      body: JSON.stringify({ base_tree: parentCommit.json!.tree.sha, tree: entries }),
    });
    const commit = await github<{ sha: string }>("git/commits", {
      method: "POST",
      body: JSON.stringify({ message, tree: tree.json!.sha, parents: [parent] }),
    });
    const res = await fetch(repoUrl(`git/refs/heads/${encodeURIComponent(branch)}`), {
      method: "PATCH",
      headers: authHeaders(),
      body: JSON.stringify({ sha: commit.json!.sha, force: false }),
    });
    if (res.ok) return commit.json!.sha;
    // 422: not a fast forward, someone else committed meanwhile.
    if (res.status !== 422 || attempt >= 2) throw new Error(`GitHub update ref failed (${res.status}): ${(await res.text()).slice(0, 300)}`);
  }
}

async function uploadBlob(base64: string): Promise<string> {
  const { json } = await github<{ sha: string }>("git/blobs", { method: "POST", body: JSON.stringify({ content: base64, encoding: "base64" }) });
  return json!.sha;
}

/** The newest commit on the branch that touched this path. */
export async function lastCommitFor(path: string): Promise<{ sha: string; date: string | null; message: string } | null> {
  const { branch } = config();
  const { json } = await github<{ sha: string; commit: { message: string; committer?: { date?: string } } }[]>(
    `commits?sha=${encodeURIComponent(branch)}&path=${encodeURIComponent(path)}&per_page=1`
  );
  const c = json?.[0];
  return c ? { sha: c.sha, date: c.commit.committer?.date ?? null, message: c.commit.message.split("\n")[0] } : null;
}

/**
 * The files changed on the branch since `base`, or null when GitHub cannot
 * say (base unknown, or not an ancestor of the branch).
 */
export async function filesChangedSince(base: string): Promise<{ files: string[]; aheadBy: number } | null> {
  const { branch } = config();
  const { json } = await github<{ status: string; ahead_by: number; files?: { filename: string }[] }>(
    `compare/${encodeURIComponent(base)}...${encodeURIComponent(branch)}`
  );
  if (!json || json.status === "diverged" || json.status === "behind") return null;
  return { files: (json.files ?? []).map((f) => f.filename), aheadBy: json.ahead_by };
}

/** The combined commit status (Vercel reports its deploy there), best effort. */
export async function commitState(sha: string): Promise<{ state: string; description: string | null } | null> {
  try {
    const { json } = await github<{ state: string; statuses: { context: string; state: string; description: string | null }[] }>(
      `commits/${encodeURIComponent(sha)}/status`
    );
    if (!json) return null;
    const vercel = json.statuses.find((s) => /vercel/i.test(s.context));
    if (vercel) return { state: vercel.state, description: vercel.description };
    return json.statuses.length ? { state: json.state, description: null } : null;
  } catch {
    return null;
  }
}
