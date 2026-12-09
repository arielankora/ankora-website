import { reportIssue } from "@/lib/system-issues";
import { mcpServerVersion } from "@/lib/mcp/server-version";
import { createMcpHandler, withMcpAuth } from "mcp-handler";
import { registerAnkoraTools } from "@/lib/mcp/tools";
import { registerBlogTools } from "@/lib/mcp/blog-tools";
import { blogWriterForUser } from "@/lib/blog-agent-auth";
import type { McpServer } from "@modelcontextprotocol/server";
import { verifyMcpBearerToken } from "@/lib/mcp/auth";
import { checkRateLimit, clientIpFrom } from "@/lib/rate-limit";
import { hashMcpToken, looksLikeMcpToken, parseBearerToken } from "@/lib/mcp/token";
import { isProductionBuild } from "@/lib/env";
import { TOOL_INPUT_LIMIT } from "@/lib/mcp/limits";
import { withToolMeasurement } from "@/lib/claude-usage/measure";
import { recordToolCall } from "@/lib/claude-usage/record";

// Phase 13 (MCP server, docs/adr/0005). The Model Context Protocol
// endpoint that lets an Ankora employee reach the Time Tracking app from
// their own Claude Desktop.
//
// It sits inside this app rather than in a service of its own for the
// reason docs/adr/0005 records: lib/app-domain/* is `server-only` and
// imports Prisma directly, so a separate service would have to either
// duplicate that layer or grow a REST API in front of it first. Living
// here, the MCP surface inherits lib/app-auth/permissions.ts, the
// UserClientAccess scoping, the AuditEvent trail and the billing policy
// with no second implementation to keep in step.
//
// Phase 1 authenticates with a per-user personal access token (see
// lib/mcp/auth.ts). Claude Desktop reaches it through the small stdio
// bridge in scripts/mcp-bridge.mjs, which holds the employee's token and
// forwards JSON-RPC here. Phase 2 adds a real OAuth authorization server
// so the same endpoint can be added as a Claude custom connector without
// a local bridge; `withMcpAuth` already emits the RFC 9728 401 challenge
// that flow needs, so nothing about this file changes when it lands.

// Prisma needs the Node runtime - it does not run on the Edge runtime.
export const runtime = "nodejs";

// Every request carries a per-user bearer token, so there is nothing here
// that could ever be statically rendered or cached.
export const dynamic = "force-dynamic";

// A tool call runs one or two domain queries. 60s is generous and well
// inside Vercel's limit; it exists so a pathological query fails as a
// timeout rather than hanging a user's Claude session.
export const maxDuration = 60;

// Claude usage measurement (17.11.2026): every tool call is logged with its
// size and timing (never its arguments or result), so Ankora can see which
// tools cost each employee's Claude allowance the most. The wrapper sits
// here rather than inside registerAnkoraTools so the tool tests, which
// register against a stand-in server, are untouched by it.
/// An unexpected error inside a tool is a bug: a system issue per tool
/// (27.11.2026). Refusals of the domain never get here.
async function reportUnexpectedToolError(tool: string, err: unknown): Promise<void> {
  await reportIssue({
    area: "mcp",
    key: `tool:${tool}`,
    title: `כלי המחבר ${tool} נכשל בשגיאה לא צפויה`,
    error: err,
    severity: "CRITICAL",
  });
}

const STAFF_INSTRUCTIONS = [
  "This server exposes Ankora's Time Tracking app for the signed-in employee.",
  "Identity comes from the connection, not from arguments: you never pass a user id, and you cannot act as anyone else. The one exception: a manager or admin may record time in another employee's name (create_time_entry with `employee`), and only after the user explicitly confirmed it.",
  "Never invent an Ankora id. Pass client, category, task and person names as the user said them - the tools match them for you. Only call a list tool when a name comes back as unrecognised or ambiguous, or when the user actually asks what exists; do not list first as a matter of course.",
  "Reading another person's time needs a manager or admin role. If a team tool is refused, say so plainly instead of retrying.",
  "Writes create real records that colleagues and clients see. Confirm the client, category and times with the user before calling a write tool, and never call create_time_entry twice for the same work - it makes two entries.",
  "Tasks are the exception for category: never ask the user for a task's category. When they did not name one, choose it yourself or let create_task and update_task choose it, then tell the user which category was set and give the task's link, so they can change it if they want.",
  "Documents in a client's file can be listed (list_documents), read (read_document) and filed (start_document_upload when you can run curl, upload_document otherwise). Read a task's documents when they matter to the work.",
  "Links: tools return `url` fields that open the exact item in Ankora (a row on the approvals screen, a proposal, a process, a decision, a task). Hand them to the user as they are, and never build a link by hand. The user's approvals can be worked from here: list_approvals shows what waits on them with a link and a recommendation for each, decide_approval and decide_knowledge_proposals carry out a decision once the user has said which one.",
  "Each client has a file in Ankora that the team keeps current: people, rules, processes, dates, what not to tell whom. It is the source of truth, and it changes every day. Before you answer about a client, draft anything to or about them, or work on their task, read it: get_client_brief for a short question or message, get_client_file for anything deeper. Do not rely on what you remember from an earlier conversation or a saved note. Already read in this conversation, or in a run that repeats: get_client_changes since then. Follow the client's rules and every \"do not tell\" in it.",
];

// The blog (28.11.2026), for the people on BLOG_WRITERS only: the tools in
// lib/mcp/blog-tools.ts and how to use them. Nobody else sees either.
const BLOG_INSTRUCTIONS = [
  "Blog: you can write the Ankora blog for this person (blog_* tools), with their own identity; never ask for the blog admin password.",
  "Check before saving (blog_check_post) and fix every error. Upload each cover with blog_start_image_upload and curl, never as base64 when you can run curl. Save a new post as a he + en pair with blog_save_post_pair and an idempotencyKey; it saves drafts.",
  "Publish only when the person asked, with blog_publish (pair: true for both languages) and confirm: true.",
  "A write reaches the site with its deploy, 1 to 2 minutes later: wait with blog_status and waitSeconds instead of polling or guessing, and give the person the admin and public links the tools return.",
];

function buildHandler(withBlog: boolean) {
  const register = (server: McpServer) => {
    registerAnkoraTools(server);
    if (withBlog) registerBlogTools(server);
  };
  return createMcpHandler((server) => register(withToolMeasurement(server, recordToolCall, Date.now, reportUnexpectedToolError)), {
    // Caps the number of array elements and object members one tools/call
    // may ask the SDK to validate. See lib/mcp/limits.ts: without it, the
    // 2.3.0 upgrade that closed GHSA-46jr-4wx8-v453 does nothing, because
    // the option ships off by default.
    ...TOOL_INPUT_LIMIT,
    serverInfo: {
      name: "ankora-time-tracking",
      // Changes only when this endpoint's tool definitions change (lib/mcp/server-version.ts).
      version: mcpServerVersion(register as (server: never) => void),
    },
    // Refuse `subscriptions/listen` instead of opening a stream for it.
    //
    // This endpoint cost 362 sixty-second function timeouts across 26 users in
    // the seventeen hours after /app/integrations started inviting people to
    // connect Claude. Every one of them was this: the 2026 protocol lets a client
    // open a long-lived SSE stream to receive server-initiated notifications, the
    // SDK's default allows 1024 of them, and it keep-alives the stream so it
    // never idles out. On a serverless function that means the platform kills it
    // at maxDuration, the client reads a stream that closed without a result as a
    // disconnect (the SDK says so in as many words), and reconnects. Forever.
    //
    // Nothing was ever going to arrive on that stream. `legacy: "stateless"`
    // inside mcp-handler builds a fresh McpServer per request, so there is no
    // process that outlives a response and could emit a notification into one;
    // and this server registers fourteen tools and zero resources, prompts or
    // subscribable anything. The stream was structurally incapable of carrying a
    // single event, and it was the loudest thing in the runtime log - which is
    // the real damage, because it buried a genuine 500 on the Hebrew export for a
    // week.
    //
    // 0 makes the SDK answer -32603 and return, with no stream and no timeout.
    // This is the option the library documents for exactly this situation.
    maxSubscriptions: 0,
    // Read by the model before it picks a tool. Worth as much care as the
    // tool descriptions themselves: the rules in STAFF_INSTRUCTIONS are the ones that stop
    // the most common failure modes - inventing an id, and assuming a write
    // succeeded.
    //
    // Phase 17: these instructions used to open with "Call list_my_clients
    // and list_categories first." That was belt and braces, and the braces
    // were enough: every tool resolves names through lib/mcp/lookup.ts,
    // which already answers a miss with "did you mean X or Y" built from
    // what this actor may see. The preamble bought no safety and cost two
    // extra tool calls before every real action - and in Claude each tool
    // call is a permission prompt the person has to click, so the rule was
    // spending the user's attention on round trips that told the model
    // nothing it could not have learned by simply trying the name.
    //
    // Listing is now what you do when a name does not resolve, not before.
    instructions: [...STAFF_INSTRUCTIONS, ...(withBlog ? BLOG_INSTRUCTIONS : [])].join(" "),
    verboseLogs: !isProductionBuild(),
  });
}

/// Two handlers, one per tool set. Being signed in to Ankora grants nothing
/// on the blog: only a person on BLOG_WRITERS (lib/blog-agent-auth.ts) gets
/// the handler that lists the blog tools, and everyone else never sees them.
const handler = buildHandler(false);
const blogHandler = buildHandler(true);

/// Picks the handler for the person withMcpAuth has just verified.
async function toolsForActor(req: Request): Promise<Response> {
  const user = (req as Request & { auth?: { extra?: { user?: Parameters<typeof blogWriterForUser>[0] } } }).auth?.extra?.user;
  return blogWriterForUser(user) ? blogHandler(req) : handler(req);
}

// `required: true` means an unauthenticated request is refused outright
// rather than falling through to the tools with no actor attached. Every
// tool then reads its User from the verified AuthInfo - see
// actorFromAuthInfo in lib/mcp/auth.ts.
const authenticatedHandler = withMcpAuth(toolsForActor, verifyMcpBearerToken, {
  required: true,
});

/// Requests allowed per token (or per IP, for junk tokens) per window. An
/// agent loop that goes wrong calls a tool in a tight cycle, so this is
/// about protecting the database from one misbehaving client rather than
/// about abuse: a human-paced session is nowhere near 120 calls a minute.
const MCP_RATE_LIMIT = 120;
const MCP_RATE_WINDOW_MS = 60_000;

/// Keyed on the token's hash when one is present, so each employee gets
/// their own budget instead of the whole Tel Aviv office sharing one
/// office-IP bucket. Anything without a well-formed token falls back to
/// the IP bucket, which is what throttles a scanner spraying bearer
/// values before it can reach Postgres at all.
///
/// The hash - never the raw token - is what goes into the key, because
/// rate-limit keys reach Redis and, on failure paths, logs.
function rateLimitKey(req: Request): string {
  const token = parseBearerToken(req.headers.get("authorization"));
  if (token && looksLikeMcpToken(token)) {
    return `mcp:tok:${hashMcpToken(token).slice(0, 32)}`;
  }
  return `mcp:ip:${clientIpFrom(req.headers)}`;
}

async function rateLimitedHandler(req: Request): Promise<Response> {
  const result = await checkRateLimit(rateLimitKey(req), MCP_RATE_LIMIT, MCP_RATE_WINDOW_MS);
  if (!result.allowed) {
    return Response.json(
      { error: "Too many requests. Please try again later." },
      {
        status: 429,
        headers: {
          "Retry-After": String(result.retryAfterSeconds),
          "Cache-Control": "no-store",
        },
      }
    );
  }
  return authenticatedHandler(req);
}

export { rateLimitedHandler as GET, rateLimitedHandler as POST };
