import { beforeEach, describe, expect, it, vi } from "vitest";
import type { User } from "@prisma/client";
import { prisma } from "./setup";
import { createTestClient, createTestUser } from "./factories";
import { addClientSource } from "@/lib/app-domain/client-sources";
import { addClientFact, factToTask } from "@/lib/app-domain/client-facts";
import { updateSystemAccess } from "@/lib/app-domain/system-map";
import { listAutoReview } from "@/lib/app-domain/auto-apply";
import { recomputeAutoCells, setCellOverride } from "@/lib/app-domain/auto-center";
import { revertProposal } from "@/lib/app-domain/knowledge-proposals";
import { AUTO_CELLS_KEY } from "@/lib/auto-cells";
import { automaticCellKeys } from "@/lib/app-domain/auto-cells";

// Stage 3 of extraction quality (12.12.2026): cells moved to automatic;
// stage 5 (13.12.2026, "אישור אוטומטי"): one rule moves every cell from its
// own numbers, every night. What is held here, through the connector as
// Claude reaches it:
//
//   - a new system and temporary information (new, and an update) of a
//     promoted cell enter on arrival, are listed under "נכנס אוטומטית" with
//     their own first days, and "ביטול" takes them back;
//   - "ביטול" of a new system is refused, in Hebrew and with why, when a
//     process needs it or it was edited since; of a new fact when a task
//     was opened from it;
//   - a check on the item itself, a pause of its kind or client, and a
//     cell sent back still keep it for a person;
//   - the nightly run moves a cell up at a lower bound at the bar and down
//     at an upper bound below it, with its history and an audit row, and
//     leaves it in between;
//   - a manager's hold wins over the rule (managers only, refusals in
//     Hebrew);
//   - a kind's pause sends its cells back at once, and they come back only
//     on evidence from after it;
//   - get_proposal_stats gives each cell's state and numbers.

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
import { setCellOverrideAction } from "@/app/(product)/app/(authenticated)/extraction-quality/actions";
import { GET as autoCellsCron } from "@/app/api/cron/auto-cells/route";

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

  it("a cell a manager holds manual", async () => {
    const { user, source } = await setup();
    const { user: manager } = await createTestUser({ role: "SUPER_ADMIN" });
    await setCellOverride(manager, SYSTEM, "FORCE_MANUAL");
    const r = await enter(user, source, [newSystem()]);
    expect(r.enteredFile ?? []).toHaveLength(0);
    expect(await prisma.knowledgeProposal.findFirstOrThrow({ where: { batchId: r.batchId } })).toMatchObject({ state: "PENDING", tierAtCreation: "QUICK" });
    // Temporary information is still moved.
    expect((await enter(user, source, [newTemporary()])).enteredFile).toHaveLength(1);
  });
});


// ---------------------------------------------------------------------------
// Stage 5: the rule
// ---------------------------------------------------------------------------

const SECRET = "s3cr3t-cron-value-auto-cells-0123";
const DAY = 86_400_000;
const daysAgo = (n: number) => new Date(Date.now() - n * DAY);

/// Decisions taken one at a time on a cell: `good` approved as they came,
/// `bad` rejected, at `decidedAt`.
async function decided(cell: { target: "SYSTEM" | "CONTACT" | "FACT"; kind?: string; level: "HIGH" | "MEDIUM" | "LOW" }, good: number, bad = 0, decidedAt = new Date()) {
  const client = await createTestClient({ name: `M${Math.random().toString(36).slice(2, 8)}` });
  const batch = await prisma.knowledgeBatch.create({ data: { clientId: client.id, via: "MCP" } });
  const payload = (i: number) => (cell.target === "FACT" ? { kind: cell.kind, body: `b${i}` } : cell.target === "SYSTEM" ? { systemName: `S${i}` } : { name: `C${i}` });
  await prisma.knowledgeProposal.createMany({
    data: Array.from({ length: good + bad }, (_, i) => ({
      clientId: client.id,
      batchId: batch.id,
      target: cell.target,
      action: "CREATE" as const,
      payload: payload(i),
      state: i < good ? ("APPROVED" as const) : ("REJECTED" as const),
      reviewLevel: cell.level,
      bulk: false,
      decidedAt,
    })),
  });
}

async function nightly() {
  const original = process.env.CRON_SECRET;
  process.env.CRON_SECRET = SECRET;
  try {
    const res = await autoCellsCron(new Request("https://ankora.test/api/cron/auto-cells", { headers: { authorization: `Bearer ${SECRET}` } }));
    expect(res.status).toBe(200);
    return res.json();
  } finally {
    process.env.CRON_SECRET = original;
  }
}

const SYSTEM_MEDIUM = "SYSTEM|CREATE|MEDIUM";
const NOTE_HIGH = "FACT.NOTE|CREATE|HIGH";

describe("the nightly rule", () => {
  it("moves a cell up at a lower bound at the bar: its row, its history, an audit row, and the next one enters on its own", async () => {
    await decided({ target: "SYSTEM", level: "MEDIUM" }, 22);
    await nightly();
    const cell = await prisma.autoCell.findUniqueOrThrow({ where: { key: SYSTEM_MEDIUM } });
    expect(cell).toMatchObject({ auto: true, source: "RULE", override: null });
    expect(cell.trialFrom).toBeInstanceOf(Date);
    expect(await prisma.autoCellChange.findFirstOrThrow({ where: { key: SYSTEM_MEDIUM } })).toMatchObject({ change: "PROMOTE", by: "RULE", actorId: null });
    const audit = await prisma.auditEvent.findFirstOrThrow({ where: { action: "knowledge.auto_cell_auto_promote", entityId: SYSTEM_MEDIUM } });
    expect(audit).toMatchObject({ actorId: null, entityType: "AutoCell" });
    expect(audit.afterJson).toMatchObject({ cell: SYSTEM_MEDIUM, label: "מערכת · חדש · רמה בינונית", by: "RULE", good: 22, bad: 0 });
    expect((await automaticCellKeys()).has(SYSTEM_MEDIUM)).toBe(true);
    // The static cells and stage 3's moved ones were kept as they were.
    expect((await automaticCellKeys()).has(NOTE_HIGH)).toBe(true);
    expect((await automaticCellKeys()).has(SYSTEM)).toBe(true);

    const { user, source } = await setup();
    const r = await enter(user, source, [{ ...newSystem(), confidence: "MEDIUM" }]);
    expect(r.enteredFile).toHaveLength(1);
    const [item] = await listAutoReview(user);
    expect(item.why).toContain("משבצת שהועברה לאוטומטי");
  });

  it("does not move a cell one clean decision short", async () => {
    await decided({ target: "SYSTEM", level: "MEDIUM" }, 21);
    const out = await nightly();
    expect(JSON.stringify(out)).not.toContain(SYSTEM_MEDIUM);
    expect((await automaticCellKeys()).has(SYSTEM_MEDIUM)).toBe(false);
  });

  it("sends a cell back at an upper bound below the bar, with the numbers in words, and the next one waits", async () => {
    await decided({ target: "FACT", kind: "NOTE", level: "HIGH" }, 10, 10);
    await nightly();
    const cell = await prisma.autoCell.findUniqueOrThrow({ where: { key: NOTE_HIGH } });
    expect(cell).toMatchObject({ auto: false, source: "RULE", reason: { code: "belowBar", bad: 10, total: 20 } });
    const audit = await prisma.auditEvent.findFirstOrThrow({ where: { action: "knowledge.auto_cell_auto_demote", entityId: NOTE_HIGH } });
    expect(audit.afterJson).toMatchObject({ by: "RULE", good: 10, bad: 10, reason: { code: "belowBar", bad: 10, total: 20 } });

    const { user, source } = await setup();
    const r = await enter(user, source, [{ target: "FACT", action: "CREATE", payload: { knowledgeStatus: "CONFIRMED", kind: "NOTE", body: "מעדיפים מייל" }, reason: "אמרה", confidence: "HIGH" }]);
    expect(r.enteredFile ?? []).toHaveLength(0);
    expect(await prisma.knowledgeProposal.findFirstOrThrow({ where: { batchId: r.batchId } })).toMatchObject({ state: "PENDING", tierAtCreation: "QUICK" });
  });

  it("leaves a cell between the bounds as it is, either way", async () => {
    // 17 of 20: the lower bound under the bar, the upper bound over it.
    await decided({ target: "CONTACT", level: "HIGH" }, 17, 3);
    await decided({ target: "SYSTEM", level: "LOW" }, 17, 3);
    const out = await nightly();
    expect(JSON.stringify(out)).not.toMatch(/CONTACT\|CREATE\|HIGH|SYSTEM\|CREATE\|LOW/);
    const keys = await automaticCellKeys();
    expect(keys.has("CONTACT|CREATE|HIGH")).toBe(true);
    expect(keys.has("SYSTEM|CREATE|LOW")).toBe(false);
  });
});

describe("a manager's hold wins over the rule", () => {
  it("managers only, refused in Hebrew, audited, and the rule leaves it", async () => {
    const { user: employee } = await createTestUser({ role: "ANKORA_EMPLOYEE" });
    const { user: manager } = await createTestUser({ role: "SUPER_ADMIN" });
    await decided({ target: "SYSTEM", level: "MEDIUM" }, 30);

    await expect(setCellOverride(employee, SYSTEM_MEDIUM, "FORCE_MANUAL")).rejects.toMatchObject({ name: "ForbiddenError" });
    session.user = employee;
    expect(await setCellOverrideAction(SYSTEM_MEDIUM, "FORCE_MANUAL")).toEqual({ error: "רק מנהל קובע איך משבצת נכנסת או מסיר עצירה." });

    session.user = manager;
    expect(await setCellOverrideAction(SYSTEM_MEDIUM, "FORCE_MANUAL")).toEqual({ ok: true });
    await nightly();
    expect(await prisma.autoCell.findUniqueOrThrow({ where: { key: SYSTEM_MEDIUM } })).toMatchObject({ auto: false, override: "FORCE_MANUAL", overrideById: manager.id });
    expect((await automaticCellKeys()).has(SYSTEM_MEDIUM)).toBe(false);
    const audit = await prisma.auditEvent.findFirstOrThrow({ where: { action: "knowledge.auto_cell_override", entityId: SYSTEM_MEDIUM } });
    expect(audit).toMatchObject({ actorId: manager.id, entityType: "AutoCell" });
    expect(audit.afterJson).toMatchObject({ cell: SYSTEM_MEDIUM, override: "FORCE_MANUAL", auto: false });

    // The same hold twice, a cell that does not exist, and "automatic" for a kind with no undo: refused in words.
    expect(await setCellOverrideAction(SYSTEM_MEDIUM, "FORCE_MANUAL")).toEqual({ error: "המשבצת כבר מוגדרת כך." });
    expect((await setCellOverrideAction("nonsense", "FORCE_AUTO")).error).toBe("המשבצת לא מוכרת.");
    expect((await setCellOverrideAction("TASK|CREATE|HIGH", "FORCE_AUTO")).error).toContain("אין ביטול לסוג הזה");

    // Back to the rule: it goes up on its numbers.
    expect(await setCellOverrideAction(SYSTEM_MEDIUM, null)).toEqual({ ok: true });
    expect(await prisma.autoCell.findUniqueOrThrow({ where: { key: SYSTEM_MEDIUM } })).toMatchObject({ auto: true, override: null });
  });

  it("automatic even below the bar, until the hold is cleared", async () => {
    const { user: manager } = await createTestUser({ role: "SUPER_ADMIN" });
    await decided({ target: "FACT", kind: "NOTE", level: "HIGH" }, 10, 10);
    await setCellOverride(manager, NOTE_HIGH, "FORCE_AUTO");
    await nightly();
    expect((await automaticCellKeys()).has(NOTE_HIGH)).toBe(true);
    expect(await prisma.autoCell.findUniqueOrThrow({ where: { key: NOTE_HIGH } })).toMatchObject({ override: "FORCE_AUTO" });
    await setCellOverride(manager, NOTE_HIGH, null);
    expect((await automaticCellKeys()).has(NOTE_HIGH)).toBe(false);
    expect(await prisma.autoCell.findUniqueOrThrow({ where: { key: NOTE_HIGH } })).toMatchObject({ auto: false, reason: { code: "belowBar" } });
  });
});

describe("a kind's pause", () => {
  it("sends the kind's automatic cells back at once, and they come back only on evidence from after it", async () => {
    // A month of clean decisions before the pause.
    await decided({ target: "CONTACT", level: "HIGH" }, 30, 0, daysAgo(10));
    const pause = await prisma.autoApplyPause.create({ data: { scope: "KIND", key: "CONTACT", errors: 3, reason: "3 מתוך 30", createdAt: daysAgo(1) } });
    const out = await nightly();
    expect(JSON.stringify(out)).toContain("CONTACT|CREATE|HIGH");
    const cell = await prisma.autoCell.findUniqueOrThrow({ where: { key: "CONTACT|CREATE|HIGH" } });
    expect(cell).toMatchObject({ auto: false, reason: { code: "kindPause", errors: 3, counted: 30 } });
    expect(cell.evidenceFrom?.getTime()).toBe(pause.createdAt.getTime());
    expect(await prisma.autoCellChange.findFirstOrThrow({ where: { key: "CONTACT|CREATE|HIGH", by: "KIND_PAUSE" } })).toMatchObject({ change: "DEMOTE", detail: expect.objectContaining({ pauseId: pause.id }) });
    // The pause is closed by no one: the cells hold the brake now.
    expect(await prisma.autoApplyPause.findUniqueOrThrow({ where: { id: pause.id } })).toMatchObject({ liftedById: null });
    expect((await prisma.autoApplyPause.findUniqueOrThrow({ where: { id: pause.id } })).liftedAt).toBeInstanceOf(Date);
    // Updates of contacts were not paused.
    expect((await automaticCellKeys()).has("CONTACT|CHANGE|HIGH")).toBe(true);

    // The evidence from before the pause does not bring it back.
    await nightly();
    expect((await automaticCellKeys()).has("CONTACT|CREATE|HIGH")).toBe(false);

    // Clean decisions after it do.
    await decided({ target: "CONTACT", level: "HIGH" }, 22);
    await nightly();
    expect(await prisma.autoCell.findUniqueOrThrow({ where: { key: "CONTACT|CREATE|HIGH" } })).toMatchObject({ auto: true, source: "RULE", evidenceFrom: null });
  });
});

describe("get_proposal_stats gives each cell, through the connector", () => {
  it("state, source, trial, numbers, bounds, what is still needed, the hold, and the moves of the week", async () => {
    const { user: manager } = await createTestUser({ role: "SUPER_ADMIN" });
    await decided({ target: "SYSTEM", level: "MEDIUM" }, 22);
    await decided({ target: "SYSTEM", level: "LOW" }, 5);
    await nightly();
    await setCellOverride(manager, "FACT.NOTE|CREATE|MEDIUM", "FORCE_MANUAL");

    const out = await call(manager, "get_proposal_stats", {});
    const cells = out.autoApply.cells as Record<string, unknown>[];
    const up = cells.find((c) => c.key === SYSTEM_MEDIUM)!;
    expect(up).toMatchObject({ state: "AUTO", group: "auto", source: "RULE", good: 22, bad: 0, override: null, eligible: true });
    expect(typeof up.since).toBe("string");
    expect(new Date(up.trialUntil as string).getTime() - new Date(up.since as string).getTime()).toBe(14 * DAY);
    expect(up.lowerBound as number).toBeGreaterThanOrEqual(0.85);
    expect(cells.find((c) => c.key === "SYSTEM|CREATE|LOW")).toMatchObject({ state: "MANUAL", group: "onTheWay", good: 5, bad: 0, cleanNeeded: 17, upperBound: 1 });
    expect(cells.find((c) => c.key === "FACT.NOTE|CREATE|MEDIUM")).toMatchObject({ state: "MANUAL", group: "manual", override: "FORCE_MANUAL", why: { code: "forcedManual", text: "ידני לפי החלטה של מנהל" } });
    expect(cells.find((c) => c.key === NOTE_HIGH)).toMatchObject({ state: "AUTO", source: "STATIC", trialUntil: null });
    expect(out.autoApply.recentChanges).toEqual(expect.arrayContaining([expect.objectContaining({ key: SYSTEM_MEDIUM, change: "PROMOTE", by: "RULE" })]));
    // Who set a hold is a person: not in the result.
    expect(JSON.stringify(out.autoApply)).not.toContain(manager.id);
    expect(out.fieldNotes).toHaveProperty("cells");
    expect(out.fieldNotes).toHaveProperty("recentChanges");
  });
});
