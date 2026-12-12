import { describe, expect, it, vi } from "vitest";
import type { User } from "@prisma/client";
import { prisma } from "./setup";
import { createTestClient, createTestUser } from "./factories";
import { closeTaskProposalAsHandled, listOpenBatches, proposeKnowledge } from "@/lib/app-domain/knowledge-proposals";
import { proposalStatsForAi } from "@/lib/app-domain/proposal-stats";

// "כבר טופלה" (29.11.2026, Ariel): a task the extraction found that was
// done already, or is part of another task, closes without a task and is
// not counted as a rejection. On the screen and through the connector.

vi.mock("@/lib/mcp/auth", () => ({
  actorFromAuthInfo: (authInfo: { extra: { user: User } }) => authInfo.extra.user,
}));

import { registerAnkoraTools } from "@/lib/mcp/tools";

type Handler = (args: unknown, ctx: unknown) => Promise<{ content: { text: string }[]; isError?: boolean }>;
type Validated = { value?: unknown; issues?: readonly { message: string }[] };
type Schema = { "~standard"?: { validate: (v: unknown) => Validated | Promise<Validated> } };
const tools = new Map<string, { schema: Schema; handler: Handler }>();
registerAnkoraTools({ registerTool: (name: string, c: { inputSchema: Schema }, h: Handler) => tools.set(name, { schema: c.inputSchema, handler: h }) } as never);

async function call(user: User, name: string, args: unknown) {
  const tool = tools.get(name)!;
  const validated = await tool.schema["~standard"]!.validate(args);
  if (validated.issues) throw new Error(`schema refused ${name}: ${validated.issues.map((i) => i.message).join("; ")}`);
  const result = await tool.handler(validated.value, { http: { authInfo: { extra: { user } } } });
  expect(result.isError).toBeUndefined();
  return JSON.parse(result.content[0].text);
}

const MEETING = { kind: "TRANSCRIPT" as const, title: "Nextage & Ankora", occurredAt: new Date("2026-11-20T00:00:00Z"), externalIds: ["ff-handled"] };

async function setup() {
  const client = await createTestClient({ name: "NUX" });
  const { user } = await createTestUser({ role: "ANKORA_ADMIN" });
  await prisma.userClientAccess.create({ data: { userId: user.id, clientId: client.id } });
  const r = await proposeKnowledge(user, {
    clientId: client.id,
    source: MEETING,
    items: [
      { target: "TASK", reason: "הבטחנו", at: "02:00", confidence: "HIGH", payload: { title: "לשלוח לאורן את החוזה" } },
      { target: "TASK", reason: "הבטחנו", at: "03:00", confidence: "HIGH", payload: { title: "לקבוע פגישה עם אורן" } },
      { target: "FACT", reason: "נאמר", at: "04:00", payload: { knowledgeStatus: "CONFIRMED", kind: "NOTE", body: "אורן מעדיף מייל" } },
    ],
  });
  const proposals = (await listOpenBatches(user, { clientId: client.id })).find((b) => b.id === r.batchId)!.proposals;
  const [send, meet, fact] = ["לשלוח לאורן את החוזה", "לקבוע פגישה עם אורן", "אורן מעדיף מייל"].map((h) => proposals.find((p) => JSON.stringify(p.payload).includes(h))!);
  return { client, user, send, meet, fact };
}

describe("a task proposal closed as already handled", () => {
  it("closes with no task, is not a rejection, and counts apart from the rejected and from already in the file", async () => {
    const { client, user, send, fact } = await setup();
    const tasksBefore = await prisma.task.count({ where: { clientId: client.id } });

    const closed = await closeTaskProposalAsHandled(user, send.id, "נשלח כבר במייל ב-25.11");
    expect(closed).toMatchObject({ state: "APPROVED", attached: true, edited: false, resultId: null, rejectReason: null });
    expect(await prisma.task.count({ where: { clientId: client.id } })).toBe(tasksBefore);
    const audit = await prisma.auditEvent.findFirst({ where: { entityId: send.id, action: "knowledge_proposal.handled" } });
    expect(audit?.afterJson).toMatchObject({ note: "נשלח כבר במייל ב-25.11" });

    // Only a task, and only once.
    await expect(closeTaskProposalAsHandled(user, fact.id)).rejects.toThrow("רק הצעה למשימה");
    await expect(closeTaskProposalAsHandled(user, send.id)).rejects.toThrow("כבר הוחלט");

    const stats = await proposalStatsForAi(user, {});
    // 12.12.2026: task proposals are counted in their own block, and
    // "כבר טופלה" apart from "כבר בתיק".
    expect(stats.groups.find((g: { kind: string }) => g.kind.includes("TASK"))).toBeUndefined();
    expect(stats.tasks).toMatchObject({ pending: 1, outcomes: { alreadyDone: 1, alreadyInFile: 0, rejected: 0 } });
  });

  it("through the connector: decide_knowledge_proposals already_done, and a refusal in its own words", async () => {
    const { client, user, meet, fact } = await setup();
    const out = await call(user, "decide_knowledge_proposals", { proposalIds: [meet.id, fact.id], decision: "already_done", reason: "חלק מהמשימה לתאם עם אורן" });
    expect(out).toMatchObject({ done: 1, failed: 1 });
    expect(out.results[0]).toMatchObject({ proposalId: meet.id });
    expect(out.results[0].task).toBeUndefined();
    expect(out.errors).toEqual([{ proposalId: fact.id, error: expect.stringContaining("רק הצעה למשימה") }]);
    expect(await prisma.knowledgeProposal.findUniqueOrThrow({ where: { id: meet.id } })).toMatchObject({ state: "APPROVED", attached: true });
    expect(await prisma.task.count({ where: { clientId: client.id, title: { contains: "פגישה עם אורן" } } })).toBe(0);
  });
});
