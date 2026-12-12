import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { User } from "@prisma/client";
import { prisma } from "./setup";
import { createTestClient, createTestUser } from "./factories";
import { approveProposal, listOpenBatches, proposeKnowledge, rejectProposal } from "@/lib/app-domain/knowledge-proposals";
import { proposalStatsForAi } from "@/lib/app-domain/proposal-stats";
import { taskProposalFollowThrough } from "@/lib/app-domain/task-follow-through";
import { GET as expiryCron } from "@/app/api/cron/proposal-expiry/route";

// 12.12.2026, stage 2 of the extraction quality plan: task proposals
// expire after 14 days (the proposal-expiry cron), the task an approved
// one opened is followed to its end (taskOutcome), and a task proposal
// that may repeat an open task is flagged on arrival.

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

const SECRET = "s3cr3t-cron-value-0123456789";
const ORIGINAL = process.env.CRON_SECRET;
const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (n: number) => new Date(Date.now() - n * DAY);

let n = 0;
async function setup() {
  const client = await createTestClient({ name: "NUX" });
  const { user } = await createTestUser({ role: "ANKORA_ADMIN" });
  await prisma.userClientAccess.create({ data: { userId: user.id, clientId: client.id } });
  return { client, user };
}

async function propose(user: User, clientId: string, items: Parameters<typeof proposeKnowledge>[1]["items"]) {
  n++;
  const r = await proposeKnowledge(user, {
    clientId,
    source: { kind: "TRANSCRIPT", title: `פגישה ${n}`, occurredAt: new Date("2026-11-20T00:00:00Z"), externalIds: [`ff-track-${n}`] },
    items,
  });
  const proposals = await prisma.knowledgeProposal.findMany({ where: { batchId: r.batchId! }, orderBy: { createdAt: "asc" } });
  return { ...r, proposals };
}

const task = (title: string) => ({ target: "TASK" as const, reason: "הובטח בפגישה", at: "02:00", confidence: "HIGH" as const, payload: { title } });
const fact = (body: string) => ({ target: "FACT" as const, reason: "נאמר", at: "03:00", confidence: "MEDIUM" as const, payload: { knowledgeStatus: "CONFIRMED", kind: "NOTE", body } });

beforeEach(() => {
  process.env.CRON_SECRET = SECRET;
});
afterEach(() => {
  process.env.CRON_SECRET = ORIGINAL;
});

async function runCron() {
  const res = await expiryCron(new Request("https://ankora.test/api/cron/proposal-expiry", { headers: { authorization: `Bearer ${SECRET}` } }));
  expect(res.status).toBe(200);
  return res.json();
}

describe("task proposal expiry (proposal-expiry cron)", () => {
  it("expires only pending task proposals older than 14 days, and closes a batch left with nothing", async () => {
    const { client, user } = await setup();
    const a = await propose(user, client.id, [task("לשלוח לאורן את החוזה"), task("לקבוע פגישה עם אורן"), fact("אורן מעדיף מייל"), task("לבדוק את החשבונית")]);
    const [oldTask, youngTask, oldFact, oldRejected] = a.proposals;
    await rejectProposal(user, oldRejected.id, "לא רלוונטי");
    await prisma.knowledgeProposal.updateMany({ where: { id: { in: [oldTask.id, oldFact.id, oldRejected.id] } }, data: { createdAt: daysAgo(15) } });
    await prisma.knowledgeProposal.update({ where: { id: youngTask.id }, data: { createdAt: daysAgo(13) } });
    // A batch of one old task: nothing is left in it.
    const b = await propose(user, client.id, [task("לחדש את הביטוח")]);
    await prisma.knowledgeProposal.update({ where: { id: b.proposals[0].id }, data: { createdAt: daysAgo(20) } });

    const out = await runCron();
    expect(out).toMatchObject({ ok: true, ttlDays: 14, expired: 2, byClient: { [client.id]: 2 }, batchesClosed: 1 });

    const state = async (id: string) => (await prisma.knowledgeProposal.findUniqueOrThrow({ where: { id } })).state;
    expect(await state(oldTask.id)).toBe("EXPIRED");
    expect(await state(b.proposals[0].id)).toBe("EXPIRED");
    expect(await state(youngTask.id)).toBe("PENDING");
    expect(await state(oldFact.id)).toBe("PENDING");
    expect(await state(oldRejected.id)).toBe("REJECTED");
    expect((await prisma.knowledgeProposal.findUniqueOrThrow({ where: { id: oldTask.id } })).decidedAt).toBeNull();

    const audit = await prisma.auditEvent.findFirst({ where: { entityId: oldTask.id, action: "knowledge_proposal.expire" } });
    expect(audit).toMatchObject({ actorId: null, clientId: client.id });
    expect((await prisma.knowledgeBatch.findUniqueOrThrow({ where: { id: b.batchId! } })).closedAt).not.toBeNull();
    expect((await prisma.knowledgeBatch.findUniqueOrThrow({ where: { id: a.batchId! } })).closedAt).toBeNull();

    // Off the screen; the batch with the rest stays.
    const open = await listOpenBatches(user, { clientId: client.id });
    expect(open.map((x) => x.id)).toEqual([a.batchId]);
    expect(open[0].proposals.map((p) => p.id)).not.toContain(oldTask.id);

    // A second run finds nothing more.
    expect(await runCron()).toMatchObject({ expired: 0, batchesClosed: 0 });
  });

  it("refuses to decide an expired proposal, on the screen and through the connector in its own words", async () => {
    const { client, user } = await setup();
    const a = await propose(user, client.id, [task("לשלוח לאורן את החוזה"), task("לקבוע פגישה עם אורן")]);
    const [old, young] = a.proposals;
    await prisma.knowledgeProposal.update({ where: { id: old.id }, data: { createdAt: daysAgo(15) } });
    await runCron();

    await expect(approveProposal(user, old.id)).rejects.toMatchObject({ code: "knowledgeProposals.expired", message: expect.stringContaining("ההצעה פגה") });

    const listed = await call(user, "list_approvals", { client: "NUX" });
    expect(JSON.stringify(listed)).not.toContain(old.id);
    expect(JSON.stringify(listed)).toContain(young.id);

    const out = await call(user, "decide_knowledge_proposals", { proposalIds: [old.id], decision: "reject", reason: "לא רלוונטי" });
    expect(out).toMatchObject({ done: 0, failed: 1 });
    expect(out.errors).toEqual([{ proposalId: old.id, error: expect.stringContaining("ההצעה פגה") }]);
    expect(JSON.stringify(out)).not.toMatch(/unexpected/i);
    expect((await prisma.knowledgeProposal.findUniqueOrThrow({ where: { id: old.id } })).state).toBe("EXPIRED");
  });
});

describe("a task proposal that may repeat an open task", () => {
  it("is flagged with the open task, comes back in possibleMatches, and the flag leaves when the task closes", async () => {
    const { client, user } = await setup();
    const open = await prisma.task.create({ data: { clientId: client.id, title: "לשלוח לדקלה את טבלת השכר" } });
    // Not compared: done, deleted, "בלי AI", or another client's.
    await prisma.task.create({ data: { clientId: client.id, title: "שליחת טבלת השכר לדקלה", status: "DONE" } });
    await prisma.task.create({ data: { clientId: client.id, title: "שליחת טבלת השכר לדקלה", deletedAt: new Date() } });
    await prisma.task.create({ data: { clientId: client.id, title: "שליחת טבלת השכר לדקלה", aiExcluded: true } });
    const other = await createTestClient({ name: "Other" });
    await prisma.task.create({ data: { clientId: other.id, title: "שליחת טבלת השכר לדקלה" } });

    const r = await propose(user, client.id, [task("שליחת טבלת השכר לדקלה"), task("לקבוע פגישה עם אורן")]);
    expect(r.possibleMatches).toEqual([{ index: 0, target: "TASK", name: "שליחת טבלת השכר לדקלה", existing: [{ id: open.id, name: open.title }] }]);

    const flagsOf = async (id: string) => {
      const batch = (await listOpenBatches(user, { clientId: client.id }))[0];
      return (batch.proposals.find((p) => p.id === id)!.flags as { code: string; match?: { id: string } }[]).filter((f) => f.code === "TASK_EXISTS");
    };
    const [dup, fresh] = r.proposals;
    expect(await flagsOf(dup.id)).toEqual([expect.objectContaining({ match: { id: open.id, name: open.title }, message: expect.stringContaining("אולי כבר קיימת משימה") })]);
    expect(await flagsOf(fresh.id)).toEqual([]);

    // Claude reads it in list_approvals too.
    const listed = await call(user, "list_approvals", { client: "NUX" });
    expect(JSON.stringify(listed)).toContain("אולי כבר קיימת משימה");

    await prisma.task.update({ where: { id: open.id }, data: { status: "DONE", completedAt: new Date() } });
    expect(await flagsOf(dup.id)).toEqual([]);
  });
});

describe("get_proposal_stats: expired and the task's outcome", () => {
  it("rows say EXPIRED and taskOutcome, groups count expired apart from rejected", async () => {
    const { client, user } = await setup();
    const a = await propose(user, client.id, [task("לשלוח לאורן את החוזה"), task("לקבוע פגישה עם אורן"), task("לחדש את הביטוח")]);
    const [done, open, stale] = a.proposals;
    const approvedDone = await approveProposal(user, done.id);
    const approvedOpen = await approveProposal(user, open.id);
    const t = await prisma.task.findUniqueOrThrow({ where: { id: approvedDone.resultId! } });
    await prisma.task.update({ where: { id: t.id }, data: { status: "DONE", completedAt: new Date(t.createdAt.getTime() + 2.5 * DAY) } });
    await prisma.knowledgeProposal.update({ where: { id: stale.id }, data: { createdAt: daysAgo(15) } });
    await runCron();

    const stats = await proposalStatsForAi(user, { rows: true });
    const row = (id: string) => stats.rows!.find((r) => r.id === id)!;
    expect(row(done.id)).toMatchObject({ state: "APPROVED", taskOutcome: "DONE", daysToDone: 2.5 });
    expect(row(open.id)).toMatchObject({ state: "APPROVED", taskOutcome: "OPEN", daysToDone: null });
    expect(row(stale.id)).toMatchObject({ state: "EXPIRED", rejected: false, hoursToDecision: null });
    expect(row(stale.id).taskOutcome).toBeUndefined();
    // Since stage 1 of the plan (extraction quality), task proposals are
    // counted in their own block, not in groups; expired apart from rejected.
    expect(stats.groups.find((g) => g.kind.includes("TASK"))).toBeUndefined();
    expect(stats.tasks).toMatchObject({ total: 3, decided: 2, pending: 0, outcomes: { expired: 1, rejected: 0, asIs: 2 }, followThrough: { expired: 1, opened: 2 } });

    // Through the connector, with the field notes that explain them.
    const out = await call(user, "get_proposal_stats", { rows: true });
    expect(out.rows.find((r: { id: string }) => r.id === stale.id)).toMatchObject({ state: "EXPIRED" });
    expect(out.rows.find((r: { id: string }) => r.id === done.id)).toMatchObject({ taskOutcome: "DONE", daysToDone: 2.5 });
    expect(out.fieldNotes).toMatchObject({ expired: expect.any(String), taskOutcome: expect.any(String), daysToDone: expect.any(String) });

    // The helper the extraction quality screen reads.
    expect(approvedOpen.resultId).not.toBeNull();
    expect(await taskProposalFollowThrough({ clientId: client.id })).toMatchObject({
      total: 3,
      opened: 2,
      outcomes: { DONE: 1, OPEN: 1, CANCELLED: 0 },
      medianDaysToDone: 2.5,
      expired: 1,
      rejected: 0,
      pending: { total: 0 },
    });
  });
});
