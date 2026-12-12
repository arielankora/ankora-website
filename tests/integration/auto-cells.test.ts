import { beforeEach, describe, expect, it, vi } from "vitest";
import type { User } from "@prisma/client";
import { prisma } from "./setup";
import { createTestClient, createTestUser } from "./factories";
import { addClientSource } from "@/lib/app-domain/client-sources";
import { addClientFact, factToTask } from "@/lib/app-domain/client-facts";
import { updateSystemAccess } from "@/lib/app-domain/system-map";
import { listAutoReview } from "@/lib/app-domain/auto-apply";
import { demoteAutoCell, promoteAutoCell } from "@/lib/app-domain/auto-cell-decisions";
import { extractionQuality, qualityWindow } from "@/lib/app-domain/extraction-quality";
import { revertProposal } from "@/lib/app-domain/knowledge-proposals";
import { AUTO_CELLS_KEY } from "@/lib/auto-cells";
import { autoCells, promotedCellKeys } from "@/lib/app-domain/auto-cells";

// Stage 3 of extraction quality (12.12.2026): cells moved to automatic.
// What is held here, through the connector as Claude reaches it:
//
//   - a new system and temporary information (new, and an update) of a
//     promoted cell enter on arrival, are listed under "נכנס אוטומטית" with
//     their own first days, and "ביטול" takes them back;
//   - "ביטול" of a new system is refused, in Hebrew and with why, when a
//     process needs it or it was edited since; of a new fact when a task
//     was opened from it;
//   - a check on the item itself, a pause of its kind or client, and a
//     cell sent back still keep it for a person;
//   - moving a cell and sending it back: managers only, checked against
//     the numbers, with an audit row each.

const session = vi.hoisted(() => ({ user: null as User | null }));
vi.mock("@/lib/app-auth/session", () => {
  const current = async () => {
    if (!session.user) throw new Error("Unauthorized");
    return session.user;
  };
  return { requireUser: current, requireUserOrThrow: current, getCurrentUser: async () => session.user };
});
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("@/lib/mcp/auth", () => ({
  actorFromAuthInfo: (authInfo: { extra: { user: User } }) => authInfo.extra.user,
}));

import { registerAnkoraTools } from "@/lib/mcp/tools";
import { demoteAutoCellAction, promoteAutoCellAction } from "@/app/(product)/app/(authenticated)/extraction-quality/actions";

type Handler = (args: unknown, ctx: unknown) => Promise<{ content: { text: string }[]; isError?: boolean }>;
type Validated = { value?: unknown; issues?: readonly { message: string }[] };
type Schema = { "~standard"?: { validate: (v: unknown) => Validated | Promise<Validated> } };
const tools = new Map<string, { schema: Schema; handler: Handler }>();
registerAnkoraTools({ registerTool: (name: string, c: { inputSchema: Schema }, h: Handler) => tools.set(name, { schema: c.inputSchema, handler: h }) } as never);

async function call(user: User, name: string, args: unknown) {
  const tool = tools.get(name)!;
  const validated = tool.schema["~standard"] ? await tool.schema["~standard"].validate(args) : { value: args };
  if (validated.issues) throw new Error(`schema refused ${name}: ${validated.issues.map((i) => i.message).join("; ")}`);
  const result = await tool.handler(validated.value, { http: { authInfo: { extra: { user } } } });
  expect(result.isError).toBeUndefined();
  return JSON.parse(result.content[0].text);
}

const SYSTEM = "SYSTEM|CREATE|HIGH";
const TEMP_NEW = "FACT.TEMPORARY|CREATE|HIGH";
const TEMP_CHANGE = "FACT.TEMPORARY|CHANGE|HIGH";
const S1 = [{ code: "S1" }];

async function promote(keys: string[], promotedAt = new Date()) {
  const value = { cells: keys.map((key) => ({ key, promotedAt: promotedAt.toISOString(), promotedById: null, note: "אושר על ידי אריאל, 12.12.2026", demotedAt: null, demotedById: null })) };
  await prisma.appSetting.upsert({ where: { key: AUTO_CELLS_KEY }, create: { key: AUTO_CELLS_KEY, value }, update: { value } });
}

async function setup(name = "NUX") {
  const { user } = await createTestUser({ role: "ANKORA_EMPLOYEE" });
  const client = await createTestClient({ name });
  await prisma.userClientAccess.create({ data: { userId: user.id, clientId: client.id } });
  const source = await addClientSource(user, { clientId: client.id, kind: "PERSON", title: `שיחה עם ${name}` });
  return { user, client, source };
}

const newSystem = (over: Record<string, unknown> = {}) => ({
  target: "SYSTEM",
  action: "CREATE",
  payload: { knowledgeStatus: "CONFIRMED", systemName: "Mercury", purpose: "בנק", ...over },
  reason: "אמרו בשיחה שהבנק הוא Mercury",
  confidence: "HIGH",
});
const newTemporary = (body = "Anthropic בכרטיס הפרטי עד שיגיע כרטיס החברה") => ({
  target: "FACT",
  action: "CREATE",
  payload: { knowledgeStatus: "CONFIRMED", kind: "TEMPORARY", body, validUntil: "2027-01-31" },
  reason: "אמרה בשיחה",
  confidence: "HIGH",
});

async function enter(user: User, source: { code: string }, items: unknown[], client = "NUX") {
  const r = await call(user, "propose_knowledge", { client, sourceCode: source.code, items });
  return r as { enteredFile?: { proposalId: string }[]; batchId: string };
}

beforeEach(async () => {
  session.user = null;
  await promote([SYSTEM, TEMP_NEW, TEMP_CHANGE]);
});

describe("a promoted cell enters on its own, and ביטול takes it back", () => {
  it("a new system: in the map, on 'נכנס אוטומטית' with its cell's first days, and revert through the connector takes it out", async () => {
    const { user, client, source } = await setup();
    const r = await enter(user, source, [newSystem()]);
    expect(r.enteredFile).toHaveLength(1);
    const id = r.enteredFile![0].proposalId;
    const p = await prisma.knowledgeProposal.findUniqueOrThrow({ where: { id } });
    expect(p).toMatchObject({ state: "APPROVED", autoApplied: true, tierAtCreation: "AUTO", reviewLevel: "HIGH" });
    expect(await prisma.systemAccess.findUniqueOrThrow({ where: { id: p.resultId! } })).toMatchObject({ clientId: client.id, systemName: "Mercury", deletedAt: null });

    const [item] = await listAutoReview(user);
    expect(item).toMatchObject({ id, revertible: true, why: "משבצת שהועברה לאוטומטי, 14 הימים הראשונים: בודקים כל פריט" });
    const listed = await call(user, "list_approvals", { kind: "knowledge" });
    expect(listed.enteredAutomatically.find((x: { proposalId: string }) => x.proposalId === id)).toMatchObject({ decisions: ["reviewed_ok", "revert"] });

    const out = await call(user, "decide_knowledge_proposals", { proposalIds: [id], decision: "revert" });
    expect(out).toMatchObject({ done: 1, failed: 0 });
    expect((await prisma.systemAccess.findUniqueOrThrow({ where: { id: p.resultId! } })).deletedAt).toBeInstanceOf(Date);
    expect((await prisma.knowledgeProposal.findUniqueOrThrow({ where: { id } })).revertedAt).toBeInstanceOf(Date);
  });

  it("reviewed_ok marks a promoted item right", async () => {
    const { user, source } = await setup();
    const r = await enter(user, source, [newSystem()]);
    const out = await call(user, "decide_knowledge_proposals", { proposalIds: [r.enteredFile![0].proposalId], decision: "reviewed_ok" });
    expect(out).toMatchObject({ done: 1 });
    expect(await listAutoReview(user)).toHaveLength(0);
  });

  it("new temporary information: enters, keeps its end, and revert takes it out", async () => {
    const { user, source } = await setup();
    const r = await enter(user, source, [newTemporary()]);
    expect(r.enteredFile).toHaveLength(1);
    const id = r.enteredFile![0].proposalId;
    const p = await prisma.knowledgeProposal.findUniqueOrThrow({ where: { id } });
    const fact = await prisma.clientFact.findUniqueOrThrow({ where: { id: p.resultId! } });
    expect(fact).toMatchObject({ kind: "TEMPORARY", deletedAt: null });
    expect(fact.validUntil?.toISOString().slice(0, 10)).toBe("2027-01-31");
    const out = await call(user, "decide_knowledge_proposals", { proposalIds: [id], decision: "revert" });
    expect(out).toMatchObject({ done: 1 });
    expect((await prisma.clientFact.findUniqueOrThrow({ where: { id: p.resultId! } })).deletedAt).toBeInstanceOf(Date);
  });

  it("an update of temporary information: enters, and revert puts the old version back with its end", async () => {
    const { user, client, source } = await setup();
    const old = await addClientFact(user, { clientId: client.id, kind: "TEMPORARY", body: "Anthropic בכרטיס הפרטי", validUntil: new Date("2027-01-31T00:00:00Z"), sources: S1 });
    const r = await enter(user, source, [{ target: "FACT", action: "SUPERSEDE", targetId: old.id, payload: { knowledgeStatus: "CONFIRMED", kind: "TEMPORARY", body: "Anthropic בכרטיס הפרטי עד סוף פברואר", validUntil: "2027-02-28" }, reason: "עודכן בשיחה", confidence: "HIGH" }]);
    expect(r.enteredFile).toHaveLength(1);
    const id = r.enteredFile![0].proposalId;
    const p = await prisma.knowledgeProposal.findUniqueOrThrow({ where: { id } });
    expect(p).toMatchObject({ action: "SUPERSEDE", autoApplied: true });
    expect((await prisma.clientFact.findUniqueOrThrow({ where: { id: old.id } })).knowledgeStatus).toBe("SUPERSEDED");
    const [item] = await listAutoReview(user);
    expect(item).toMatchObject({ id, action: "SUPERSEDE", why: "עדכונים, 14 הימים הראשונים: בודקים כל עדכון" });

    const out = await call(user, "decide_knowledge_proposals", { proposalIds: [id], decision: "revert" });
    expect(out).toMatchObject({ done: 1 });
    const back = await prisma.clientFact.findUniqueOrThrow({ where: { id: old.id } });
    expect(back).toMatchObject({ knowledgeStatus: "CONFIRMED", supersededById: null, deletedAt: null });
    expect(back.validUntil?.toISOString().slice(0, 10)).toBe("2027-01-31");
    expect((await prisma.clientFact.findUniqueOrThrow({ where: { id: p.resultId! } })).deletedAt).toBeInstanceOf(Date);
  });
});

describe("ביטול is refused when it would leave something behind, in Claude's own words", () => {
  it("a system a process needs", async () => {
    const { user, client, source } = await setup();
    const r = await enter(user, source, [newSystem()]);
    const id = r.enteredFile![0].proposalId;
    const systemId = (await prisma.knowledgeProposal.findUniqueOrThrow({ where: { id } })).resultId!;
    await prisma.process.create({ data: { clientId: client.id, seq: 1, code: "P1", title: "תשלומי ספקים", requiredSystemIds: [systemId] } });
    const out = await call(user, "decide_knowledge_proposals", { proposalIds: [id], decision: "revert" });
    expect(out).toMatchObject({ done: 0, failed: 1 });
    expect(out.errors[0].error).toContain('המערכת כבר מקושרת לתהליך "תשלומי ספקים"');
    expect(out.errors[0].error).not.toMatch(/unexpected|לא צפויה/i);
    expect((await prisma.systemAccess.findUniqueOrThrow({ where: { id: systemId } })).deletedAt).toBeNull();
    expect((await prisma.knowledgeProposal.findUniqueOrThrow({ where: { id } })).revertedAt).toBeNull();
  });

  it("a system a step of a procedure names", async () => {
    const { user, client, source } = await setup();
    const r = await enter(user, source, [newSystem()]);
    const id = r.enteredFile![0].proposalId;
    const systemId = (await prisma.knowledgeProposal.findUniqueOrThrow({ where: { id } })).resultId!;
    const process = await prisma.process.create({ data: { clientId: client.id, seq: 1, code: "P1", title: "קליטת חשבוניות" } });
    await prisma.processVersion.create({ data: { processId: process.id, version: 1, steps: [{ title: "להעלות", mode: "MANUAL", systemIds: [systemId] }] } });
    await expect(revertProposal(user, id)).rejects.toMatchObject({ code: "knowledgeProposals.systemInUse", values: { process: "קליטת חשבוניות" } });
  });

  it("a system edited since", async () => {
    const { user, source } = await setup();
    const r = await enter(user, source, [newSystem()]);
    const id = r.enteredFile![0].proposalId;
    const systemId = (await prisma.knowledgeProposal.findUniqueOrThrow({ where: { id } })).resultId!;
    await updateSystemAccess(user, systemId, { purpose: "בנק ראשי" });
    const out = await call(user, "decide_knowledge_proposals", { proposalIds: [id], decision: "revert" });
    expect(out.errors[0].error).toContain("המערכת נערכה אחרי שנכנסה לתיק");
    expect((await prisma.systemAccess.findUniqueOrThrow({ where: { id: systemId } })).deletedAt).toBeNull();
  });

  it("temporary information a task was opened from", async () => {
    const { user, source } = await setup();
    const r = await enter(user, source, [newTemporary()]);
    const id = r.enteredFile![0].proposalId;
    const factId = (await prisma.knowledgeProposal.findUniqueOrThrow({ where: { id } })).resultId!;
    await factToTask(user, factId);
    const out = await call(user, "decide_knowledge_proposals", { proposalIds: [id], decision: "revert" });
    expect(out.errors[0].error).toContain("נפתחה משימה מהפריט הזה");
    expect((await prisma.clientFact.findUniqueOrThrow({ where: { id: factId } })).deletedAt).toBeNull();
  });
});

describe("what still keeps it for a person", () => {
  it("a check on the item itself (client-visible)", async () => {
    const { user, source } = await setup();
    const r = await enter(user, source, [newSystem({ clientVisible: true })]);
    expect(r.enteredFile ?? []).toHaveLength(0);
    expect(await prisma.knowledgeProposal.findFirstOrThrow({ where: { batchId: r.batchId } })).toMatchObject({ state: "PENDING", tierAtCreation: "INDIVIDUAL" });
  });

  it("a medium review level", async () => {
    const { user, source } = await setup();
    const r = await enter(user, source, [{ ...newSystem(), confidence: "MEDIUM" }]);
    expect(r.enteredFile ?? []).toHaveLength(0);
  });

  it("a pause of its kind, of its updates, and of its client", async () => {
    const { user, client, source } = await setup();
    await prisma.autoApplyPause.create({ data: { scope: "KIND", key: "SYSTEM", errors: 3, reason: "3 מתוך 30" } });
    expect((await enter(user, source, [newSystem()])).enteredFile ?? []).toHaveLength(0);
    // Temporary information still enters: its own kind is not paused.
    expect((await enter(user, source, [newTemporary()])).enteredFile).toHaveLength(1);

    const old = await addClientFact(user, { clientId: client.id, kind: "TEMPORARY", body: "פער מול רשות המס", validUntilEvent: "עד ההחזר", sources: S1 });
    await prisma.autoApplyPause.create({ data: { scope: "KIND", key: "FACT.TEMPORARY:SUPERSEDE", errors: 3, reason: "3 מתוך 30" } });
    const update = { target: "FACT", action: "SUPERSEDE", targetId: old.id, payload: { knowledgeStatus: "CONFIRMED", kind: "TEMPORARY", body: "פער של 6,000$ מול רשות המס", validUntilEvent: "עד ההחזר" }, reason: "עודכן", confidence: "HIGH" };
    expect((await enter(user, source, [update])).enteredFile ?? []).toHaveLength(0);

    await prisma.autoApplyPause.create({ data: { scope: "CLIENT", key: client.id, errors: 2, reason: "2 בתוך 14 יום" } });
    expect((await enter(user, source, [newTemporary("עוד מידע זמני")])).enteredFile ?? []).toHaveLength(0);
  });

  it("a cell sent back", async () => {
    const { user, source } = await setup();
    const { user: manager } = await createTestUser({ role: "SUPER_ADMIN" });
    await demoteAutoCell(manager, SYSTEM);
    const r = await enter(user, source, [newSystem()]);
    expect(r.enteredFile ?? []).toHaveLength(0);
    expect(await prisma.knowledgeProposal.findFirstOrThrow({ where: { batchId: r.batchId } })).toMatchObject({ state: "PENDING", tierAtCreation: "QUICK" });
    // Temporary information is still moved.
    expect((await enter(user, source, [newTemporary()])).enteredFile).toHaveLength(1);
  });
});

describe("moving a cell and sending it back", () => {
  /// A cell that may be moved: a new system, with no cell moved yet, and
  /// 30 decisions one at a time, all approved as they came.
  async function passingSystemCell() {
    await prisma.appSetting.delete({ where: { key: AUTO_CELLS_KEY } });
    const client = await createTestClient({ name: "MEASURED" });
    const batch = await prisma.knowledgeBatch.create({ data: { clientId: client.id, via: "MCP" } });
    const decidedAt = new Date();
    await prisma.knowledgeProposal.createMany({
      data: Array.from({ length: 30 }, (_, i) => ({
        clientId: client.id,
        batchId: batch.id,
        target: "SYSTEM" as const,
        action: "CREATE" as const,
        payload: { systemName: `S${i}` },
        state: "APPROVED" as const,
        reviewLevel: "HIGH",
        bulk: false,
        decidedAt,
      })),
    });
  }

  it("managers only, checked against the numbers, with an audit row each way", async () => {
    await passingSystemCell();
    const { user: employee } = await createTestUser({ role: "ANKORA_EMPLOYEE" });
    const { user: manager } = await createTestUser({ role: "SUPER_ADMIN" });
    const window = qualityWindow({ days: 30 });

    await expect(promoteAutoCell(employee, SYSTEM, window)).rejects.toMatchObject({ name: "ForbiddenError" });
    session.user = employee;
    expect(await promoteAutoCellAction(SYSTEM, { days: 30 })).toEqual({ error: "רק מנהל מעביר משבצת לאוטומטי או מחזיר אותה לאישור ידני." });

    // A cell below the bar, one of a kind with no undo, one not at a high level.
    await expect(promoteAutoCell(manager, "SYSTEM|CREATE|MEDIUM", window)).rejects.toMatchObject({ code: "autoCells.unknownCell" });
    const report = await extractionQuality(manager, window);
    expect(report.cells.find((c) => c.key === SYSTEM)).toMatchObject({ status: "passes", tier: "QUICK", promotion: null, decided: 30 });
    expect(report.promoted).toEqual([]);

    session.user = manager;
    expect(await promoteAutoCellAction(SYSTEM, { days: 30 })).toEqual({ ok: true });
    const promote = await prisma.auditEvent.findFirstOrThrow({ where: { action: "knowledge.auto_cell_promote" } });
    expect(promote).toMatchObject({ actorId: manager.id, entityType: "AppSetting", entityId: AUTO_CELLS_KEY });
    expect(promote.afterJson).toMatchObject({ cell: SYSTEM, decided: 30, good: 30 });
    expect([...(await promotedCellKeys())]).toEqual([SYSTEM]);
    // Moving it twice is refused, in words.
    await expect(promoteAutoCell(manager, SYSTEM, window)).rejects.toMatchObject({ code: "autoCells.notEligible", values: { reason: "promoted" } });

    const after = await extractionQuality(manager, window);
    expect(after.cells.find((c) => c.key === SYSTEM)).toMatchObject({ tier: "AUTO", promotion: "promoted" });
    expect(after.promoted).toEqual([expect.objectContaining({ key: SYSTEM, promotedById: manager.id, promotedByName: manager.name, autoApplied: 0, autoErrorRate: null })]);
    expect(after.promoted[0].reviewUntil.getTime() - after.promoted[0].promotedAt.getTime()).toBe(14 * 86_400_000);

    session.user = employee;
    expect((await demoteAutoCellAction(SYSTEM)).error).toBeTruthy();
    session.user = manager;
    expect(await demoteAutoCellAction(SYSTEM)).toEqual({ ok: true });
    expect(await prisma.auditEvent.findFirstOrThrow({ where: { action: "knowledge.auto_cell_demote" } })).toMatchObject({ actorId: manager.id });
    await expect(demoteAutoCell(manager, SYSTEM)).rejects.toMatchObject({ code: "autoCells.notPromoted" });
    expect((await promotedCellKeys()).size).toBe(0);
    expect((await autoCells())[0]).toMatchObject({ key: SYSTEM, promotedById: manager.id, demotedById: manager.id });
    // History kept: moving it again adds an entry.
    await promoteAutoCell(manager, SYSTEM, window);
    const stored = (await prisma.appSetting.findUniqueOrThrow({ where: { key: AUTO_CELLS_KEY } })).value as { cells: unknown[] };
    expect(stored.cells).toHaveLength(2);
  });

  it("a kind 'ביטול' cannot take back is not moved", async () => {
    const { user: manager } = await createTestUser({ role: "SUPER_ADMIN" });
    const client = await createTestClient({ name: "RT" });
    const batch = await prisma.knowledgeBatch.create({ data: { clientId: client.id, via: "MCP" } });
    await prisma.knowledgeProposal.createMany({
      data: Array.from({ length: 30 }, (_, i) => ({ clientId: client.id, batchId: batch.id, target: "REQUEST_TYPE" as const, action: "CREATE" as const, payload: { title: `R${i}` }, state: "APPROVED" as const, reviewLevel: "HIGH", bulk: false, decidedAt: new Date() })),
    });
    const window = qualityWindow({ days: 30 });
    expect((await extractionQuality(manager, window)).cells.find((c) => c.key === "REQUEST_TYPE|CREATE|HIGH")).toMatchObject({ status: "passes", promotion: "noRevert" });
    await expect(promoteAutoCell(manager, "REQUEST_TYPE|CREATE|HIGH", window)).rejects.toMatchObject({ code: "autoCells.notEligible", values: { reason: "noRevert" } });
  });
});
