import "server-only";
import { z } from "zod";
import type { McpServer, ServerContext } from "@modelcontextprotocol/server";
import { toolFailure, toolJson } from "@/lib/mcp/errors";
import { actorOf } from "@/lib/mcp/task-extra-tools";
import { TOOL_ANNOTATIONS } from "@/lib/mcp/annotations";
import { appBaseUrl } from "@/lib/email-templates";
import { annotateSystemIssue, cronHealth, issuesForAi, listSystemIssues, resolveSystemIssue } from "@/lib/app-domain/system-issues";

// System issues (27.11.2026, silent failures plan, stage 1b): the failures
// the system recorded and the nightly runs, as on /app/system-issues, for
// the nightly analysis and for an admin who asks Claude what is broken.
// Admins only; anyone else gets the domain's refusal in its own words.
//
// Claude leaves a note and the link of a pull request that fixes an issue
// (annotate_system_issue). Closing says "this is handled", and that is a
// person's call: until 4.12.2026 only on the screen. Now also through the
// connector (resolve_system_issue, Ariel), when the user asked Claude to
// close it. The nightly analysis never closes one on its own: an issue that
// was fixed closes by itself when the check passes, or waits for a person.

export function registerSystemIssueTools(server: McpServer): void {
  server.registerTool(
    "list_system_issues",
    {
      title: "List Ankora's system issues",
      description: [
        "The failures Ankora recorded (an email that did not go out, a nightly step that failed, a connector tool that failed, a server error) and the latest run of each nightly job, as on the screen /app/system-issues. Admins only.",
        "Each issue is one row per failure, counted when it happens again, with its first and last time, its error, and any note or pull request link left on it.",
        "Pass sinceHours to read only issues seen lately (24 for the last day). Use it to say what is broken now and what keeps coming back.",
      ].join(" "),
      inputSchema: z.object({
        status: z.enum(["OPEN", "RESOLVED", "ALL"]).optional().describe("OPEN (default), RESOLVED (closed in the last 14 days) or ALL."),
        sinceHours: z.number().int().min(1).max(720).optional().describe("Only issues seen in this many hours."),
        area: z.string().max(40).optional().describe("Only one area: email, cron, mcp, server, after-response, comms."),
      }),
      annotations: TOOL_ANNOTATIONS.list_system_issues,
    },
    async (args: { status?: "OPEN" | "RESOLVED" | "ALL"; sinceHours?: number; area?: string }, ctx: ServerContext) => {
      try {
        const actor = actorOf(ctx);
        const { open, resolved } = await listSystemIssues(actor, { status: args.status ?? "OPEN", sinceHours: args.sinceHours, area: args.area });
        const jobs = await cronHealth(actor);
        return toolJson({
          url: `${appBaseUrl()}/app/system-issues`,
          units: "Times in UTC. severity CRITICAL emails the admins (at most once in 20 hours); WARNING does not.",
          open: issuesForAi(open),
          resolved: issuesForAi(resolved),
          nightlyJobs: jobs,
        });
      } catch (err) {
        console.error("[mcp] list_system_issues failed", err);
        return toolFailure(err);
      }
    },
  );

  server.registerTool(
    "annotate_system_issue",
    {
      title: "Leave a note or a pull request link on a system issue",
      description: [
        "Saves a note and/or the link of a pull request that fixes a system issue, so the screen and the next analysis see it is being handled. Admins only. It does not close the issue: resolve_system_issue does, when the user asks.",
        "Take issueId from list_system_issues. The link must be a pull request in Ankora's GitHub repositories.",
      ].join(" "),
      inputSchema: z.object({
        issueId: z.string().min(1).max(40),
        note: z.string().max(1000).optional().describe("What was found or done, in Hebrew."),
        prUrl: z.string().max(200).optional().describe("https://github.com/arielankora/<repo>/pull/<number>"),
      }),
      annotations: TOOL_ANNOTATIONS.annotate_system_issue,
    },
    async (args: { issueId: string; note?: string; prUrl?: string }, ctx: ServerContext) => {
      try {
        const actor = actorOf(ctx);
        const [issue] = issuesForAi([await annotateSystemIssue(actor, args.issueId, { note: args.note, prUrl: args.prUrl })]);
        return toolJson({ saved: true, url: `${appBaseUrl()}/app/system-issues`, issue });
      } catch (err) {
        console.error("[mcp] annotate_system_issue failed", err);
        return toolFailure(err);
      }
    },
  );

  server.registerTool(
    "resolve_system_issue",
    {
      title: "Close a system issue",
      description: [
        "Closes a system issue: it is handled, as the button on /app/system-issues does. Admins only. If the failure happens again, the issue opens again.",
        "Call it only when the user asked to close that issue, never on your own and never in a scheduled run. Read it with list_system_issues first and take issueId from there.",
        "The note says why it is handled, in Hebrew, and replaces the issue's note.",
      ].join(" "),
      inputSchema: z.object({
        issueId: z.string().min(1).max(40),
        note: z.string().trim().min(1).max(1000).describe("Why it is handled, in Hebrew (\"#689 עלה ב-2.12 ולא חזר\")."),
      }),
      annotations: TOOL_ANNOTATIONS.resolve_system_issue,
    },
    async (args: { issueId: string; note: string }, ctx: ServerContext) => {
      try {
        const actor = actorOf(ctx);
        const outcome = await resolveSystemIssue(actor, args.issueId, args.note);
        return toolJson({ resolved: outcome === "resolved", alreadyResolved: outcome === "alreadyResolved", issueId: args.issueId, url: `${appBaseUrl()}/app/system-issues` });
      } catch (err) {
        console.error("[mcp] resolve_system_issue failed", err);
        return toolFailure(err);
      }
    },
  );
}
