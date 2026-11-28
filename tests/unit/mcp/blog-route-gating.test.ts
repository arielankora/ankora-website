import { beforeEach, describe, expect, it, vi } from "vitest";
import { CLIENT_CAPABILITIES_META_KEY, CLIENT_INFO_META_KEY, PROTOCOL_VERSION_META_KEY } from "@modelcontextprotocol/server";
import { canonicalDefinitions, listToolDefinitions, toolDefinitionsHash, type ToolDefinition } from "@/lib/mcp/tool-definitions";
import { registerBlogTools, BLOG_TOOL_NAMES } from "@/lib/mcp/blog-tools";
import { registerAnkoraTools } from "@/lib/mcp/tools";

// The blog tools on /api/mcp (28.11.2026) are listed only to a person on
// BLOG_WRITERS. Being signed in to Ankora grants nothing on the blog: anyone
// else sees exactly the staff tools, with the same serverInfo.version as
// before, so nobody else is asked to re-approve anything.
//
// The blog definitions are kept in their own snapshot, like the staff ones
// in tool-definitions.test.ts: update it on purpose with
//   npx vitest run tests/unit/mcp/blog-route-gating.test.ts -u

const who = vi.hoisted(() => ({ user: {} as Record<string, unknown> }));

vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/mcp/auth", () => ({
  verifyMcpBearerToken: async () => ({ token: "stub", clientId: "ankora-pat:stub", scopes: [], extra: { user: who.user } }),
  actorFromAuthInfo: () => who.user,
}));
vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: async () => ({ allowed: true, retryAfterSeconds: 0 }),
  rateLimitResponse: async () => null,
  clientIpFrom: () => "127.0.0.1",
}));

const URL = "https://www.ankora.co.il/api/mcp";
const META = { [PROTOCOL_VERSION_META_KEY]: "2026-07-28", [CLIENT_INFO_META_KEY]: { name: "ankora-qa", version: "1" }, [CLIENT_CAPABILITIES_META_KEY]: {} };

function rpc(method: string, params: Record<string, unknown>, protocol: string): Request {
  return new Request(URL, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: "Bearer stub", "mcp-protocol-version": protocol, "mcp-method": method },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
}

async function body(res: Response): Promise<{ result?: Record<string, any>; error?: unknown }> {
  const text = await res.text();
  const json = text.trim().startsWith("{") ? text : text.split("\n").find((l) => l.startsWith("data:"))!.slice(5);
  return JSON.parse(json);
}

async function listed(): Promise<ToolDefinition[]> {
  const { POST } = await import("@/app/api/mcp/route");
  const tools: ToolDefinition[] = [];
  let cursor: string | undefined;
  do {
    const reply = await body(await POST(rpc("tools/list", { ...(cursor ? { cursor } : {}), _meta: META }, "2026-07-28")));
    tools.push(...(reply.result!.tools as ToolDefinition[]));
    cursor = reply.result!.nextCursor;
  } while (cursor);
  return tools;
}

async function initialize() {
  const { POST } = await import("@/app/api/mcp/route");
  const reply = await body(await POST(rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "ankora-qa", version: "1" } }, "2025-06-18")));
  return reply.result as { serverInfo: { version: string }; instructions: string };
}

const blogNames = (tools: ToolDefinition[]) => tools.map((t) => t.name).filter((n) => n.startsWith("blog_")).sort();

beforeEach(() => {
  vi.stubEnv("BLOG_WRITERS", "ariel@ankora.co.il:ariel:publish,hadas@ankora.co.il:hadas:draft");
});

describe("who sees the blog tools on /api/mcp", () => {
  it("a person on BLOG_WRITERS sees all ten, after the staff tools", async () => {
    who.user = { id: "u1", email: "ariel@ankora.co.il", role: "ADMIN", status: "ACTIVE" };
    const tools = await listed();
    expect(blogNames(tools)).toEqual([...BLOG_TOOL_NAMES].sort());
    expect(tools.length).toBe(listToolDefinitions(registerAnkoraTools as never).length + BLOG_TOOL_NAMES.length);
  });

  it("a draft-level writer sees them too (the level decides what they may do, not what is listed)", async () => {
    who.user = { id: "u2", email: "hadas@ankora.co.il", role: "ANKORA_EMPLOYEE", status: "ACTIVE" };
    expect(blogNames(await listed())).toHaveLength(BLOG_TOOL_NAMES.length);
  });

  it("an Ankora user who is not on the list sees none of them, and no blog instructions", async () => {
    who.user = { id: "u3", email: "shira@ankora.co.il", role: "ADMIN", status: "ACTIVE" };
    expect(blogNames(await listed())).toEqual([]);
    expect((await initialize()).instructions).not.toContain("blog_");
  });

  it("nobody sees them while BLOG_WRITERS is unset", async () => {
    vi.stubEnv("BLOG_WRITERS", "");
    who.user = { id: "u1", email: "ariel@ankora.co.il", role: "ADMIN", status: "ACTIVE" };
    expect(blogNames(await listed())).toEqual([]);
  });

  it("everyone else keeps the exact serverInfo.version of the staff tools", async () => {
    who.user = { id: "u3", email: "shira@ankora.co.il", role: "ADMIN", status: "ACTIVE" };
    expect((await initialize()).serverInfo.version).toBe(`0.1.0+${toolDefinitionsHash(listToolDefinitions(registerAnkoraTools as never))}`);
  });

  it("a writer gets a version over both sets, and the blog section in the instructions", async () => {
    who.user = { id: "u1", email: "ariel@ankora.co.il", role: "ADMIN", status: "ACTIVE" };
    const init = await initialize();
    expect(init.serverInfo.version).toBe(`0.1.0+${toolDefinitionsHash(await listed())}`);
    expect(init.instructions).toContain("blog_start_image_upload");
    expect(init.instructions).toContain("blog_status");
  });
});

describe("blog tool definitions", () => {
  it("match the snapshot, so a changed definition is a reviewed change", async () => {
    const defs = canonicalDefinitions(listToolDefinitions(registerBlogTools as never));
    await expect(`${JSON.stringify(defs, null, 2)}\n`).toMatchFileSnapshot("./__snapshots__/tool-definitions.blog.json");
  });

  it("each say what the tool never does", () => {
    for (const t of listToolDefinitions(registerBlogTools as never)) {
      expect(t.description, t.name).toMatch(/never|nothing|does not|Only for/i);
    }
  });
});
