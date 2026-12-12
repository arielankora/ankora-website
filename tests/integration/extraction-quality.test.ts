import { describe, expect, it, vi } from "vitest";
import type { User } from "@prisma/client";
import { prisma } from "./setup";
import { createTestClient, createTestUser } from "./factories";
import {
  approveProposal,
  closeTaskProposalAsHandled,
  decideProposals,
  listOpenBatches,
  proposalQuality,
  proposalToTask,
  proposeKnowledge,
  rejectProposal,
  type ProposalItemInput,
} from "@/lib/app-domain/knowledge-proposals";
import { extractionQuality, qualityWindow } from "@/lib/app-domain/extraction-quality";
import { groupCellsByKind } from "@/lib/quality-cell-groups";
import { markAutoReviewed } from "@/lib/app-domain/auto-apply";
import { DomainError } from "@/lib/domain-error";
import { parseReviewFilters, proposalMatches } from "@/lib/knowledge-review-filters";
import { resolveLevel } from "@/lib/proposal-quality";

// Extraction quality (12.12.2026): what a proposal arrived with is stored
// on it (review level, tier, guide version), every decision says whether
// it was taken together with others, get_proposal_stats reads both with
// deciders as opaque keys and tasks apart, and the manager screen's read
// builds its cells, people, queue and tasks from them.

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

let n = 0;
const note = (body: string, extra: Partial<ProposalItemInput> = {}): ProposalItemInput => ({
  target: "FACT",
  reason: "נאמר בפגישה",
  at: "01:00",
  confidence: "MEDIUM",
  payload: { knowledgeStatus: "CONFIRMED", kind: "NOTE", body },
  ...extra,
});
const task = (title: string): ProposalItemInput => ({ target: "TASK", reason: "הבטחנו", at: "02:00", confidence: "HIGH", payload: { title } });

async function propose(user: User, clientId: string, items: ProposalItemInput[], autoApply = false) {
  n++;
  const r = await proposeKnowledge(
    user,
    { clientId, source: { kind: "TRANSCRIPT", title: `פגישה ${n}`, occurredAt: new Date("2026-12-01T00:00:00Z"), externalIds: [`ff-quality-${n}`] }, items },
    { autoApply }
  );
  const batch = (await listOpenBatches(user, { clientId })).find((b) => b.id === r.batchId);
  return { r, proposals: batch?.proposals ?? [] };
}

async function setup() {
  const client = await createTestClient({ name: "NUX" });
  const { user: hadas } = await createTestUser({ role: "ANKORA_ADMIN" });
  const { user: maya } = await createTestUser({ role: "ANKORA_ADMIN" });
  await prisma.userClientAccess.createMany({ data: [hadas, maya].map((u) => ({ userId: u.id, clientId: client.id })) });
  const byBody = (ps: { id: string; payload: unknown }[], text: string) => ps.find((p) => JSON.stringify(p.payload).includes(text))!;
  return { client, hadas, maya, byBody };
}

const row = (id: string) => prisma.knowledgeProposal.findUniqueOrThrow({ where: { id } });

describe("the snapshot on a proposal", () => {
  it("stores the review level, the tier and the guide version on arrival", async () => {
    const { client, hadas, byBody } = await setup();
    await prisma.extractionGuide.createMany({
      data: [
        { version: 1, body: "v1", state: "APPROVED" },
        { version: 2, body: "v2", state: "APPROVED" },
        { version: 3, body: "v3", state: "DRAFT" },
      ],
    });
    const { proposals } = await propose(hadas, client.id, [
      note("גבוה עם דקה", { confidence: "HIGH" }),
      note("גבוה בלי דקה", { confidence: "HIGH", at: undefined }),
      note("בינוני"),
      task("לשלוח את החוזה"),
    ]);
    expect(await row(byBody(proposals, "גבוה עם דקה").id)).toMatchObject({ reviewLevel: "HIGH", tierAtCreation: "AUTO", guideVersion: 2, bulk: null });
    // A recording without a minute is read one level lower (reviewConfidence).
    expect(await row(byBody(proposals, "גבוה בלי דקה").id)).toMatchObject({ reviewLevel: "MEDIUM", tierAtCreation: "QUICK" });
    expect(await row(byBody(proposals, "בינוני").id)).toMatchObject({ reviewLevel: "MEDIUM", tierAtCreation: "QUICK" });
    expect(await row(byBody(proposals, "החוזה").id)).toMatchObject({ reviewLevel: "HIGH", tierAtCreation: "INDIVIDUAL" });
  });

  it("with no approved guide, the version is null", async () => {
    const { client, hadas } = await setup();
    const { proposals } = await propose(hadas, client.id, [note("בלי הנחיות")]);
    expect(await row(proposals[0].id)).toMatchObject({ guideVersion: null, reviewLevel: "MEDIUM" });
  });

  it("sets bulk on every decision path: true only together with others", async () => {
    const { client, hadas, byBody } = await setup();
    const { proposals } = await propose(hadas, client.id, [
      note("יחד 1"),
      note("יחד 2"),
      note("לבד"),
      note("נדחה לבד"),
      note("נדחה יחד"),
      note("למשימה"),
      task("כבר נעשה"),
    ]);
    const id = (t: string) => byBody(proposals, t).id;
    expect((await decideProposals(hadas, [id("יחד 1"), id("יחד 2")], { approve: true })).done).toHaveLength(2);
    await approveProposal(hadas, id("לבד"));
    await rejectProposal(hadas, id("נדחה לבד"), "לא נכון");
    await decideProposals(hadas, [id("נדחה יחד")], { approve: false, reason: "לא נכון" });
    await proposalToTask(hadas, id("למשימה"), { title: "לבדוק את ההערה" });
    await closeTaskProposalAsHandled(hadas, id("כבר נעשה"));
    const bulk = Object.fromEntries((await prisma.knowledgeProposal.findMany({ where: { id: { in: proposals.map((p) => p.id) } }, select: { id: true, bulk: true } })).map((p) => [p.id, p.bulk]));
    expect(bulk).toEqual({
      [id("יחד 1")]: true,
      [id("יחד 2")]: true,
      [id("לבד")]: false,
      [id("נדחה לבד")]: false,
      [id("נדחה יחד")]: true,
      [id("למשימה")]: false,
      [id("כבר נעשה")]: false,
    });
  });

  it("an auto-applied proposal is not in bulk, and has its tier and level", async () => {
    const { client, hadas } = await setup();
    const { r } = await propose(hadas, client.id, [note("אוטומטי", { confidence: "HIGH", payload: { knowledgeStatus: "CONFIRMED", kind: "PREFERENCE", body: "אוטומטי" } })], true);
    expect(r.autoApplied).toHaveLength(1);
    expect(await row(r.autoApplied[0].proposalId)).toMatchObject({ autoApplied: true, bulk: false, reviewLevel: "HIGH", tierAtCreation: "AUTO" });
  });
});

describe("get_proposal_stats through the connector", () => {
  it("gives rows their level, bulk and decider key, groups by level, tasks and approvers apart", async () => {
    const { client, hadas, maya, byBody } = await setup();
    const { proposals } = await propose(hadas, client.id, [note("גבוה", { confidence: "HIGH" }), note("בינוני"), note("נדחה"), task("כבר נעשה"), task("ממתין")]);
    const id = (t: string) => byBody(proposals, t).id;
    await approveProposal(hadas, id("גבוה"));
    await decideProposals(maya, [id("בינוני")], { approve: true });
    await rejectProposal(maya, id("נדחה"), "לא נכון");
    await closeTaskProposalAsHandled(maya, id("כבר נעשה"));
    // A proposal from before the snapshot: no stored level, read from the audit for bulk.
    await prisma.knowledgeProposal.update({ where: { id: id("נדחה") }, data: { reviewLevel: null, bulk: null } });

    const stats = await call(hadas, "get_proposal_stats", { rows: true });
    const rows = Object.fromEntries(stats.rows.map((r: { id: string }) => [r.id, r]));
    // Keys are per call, in the order rows come; what holds is one key per person.
    const hadasKey = rows[id("גבוה")].decider;
    const mayaKey = rows[id("בינוני")].decider;
    expect([hadasKey, mayaKey].sort()).toEqual(["D1", "D2"]);
    expect(rows[id("גבוה")]).toMatchObject({ reviewLevel: "HIGH", tierAtCreation: "AUTO" });
    expect(rows[id("גבוה")]).not.toHaveProperty("reviewLevelComputed");
    expect(rows[id("בינוני")]).toMatchObject({ reviewLevel: "MEDIUM", bulk: true });
    expect(rows[id("נדחה")]).toMatchObject({ reviewLevel: "MEDIUM", reviewLevelComputed: true, decider: mayaKey });
    expect(rows[id("ממתין")]).not.toHaveProperty("decider");
    expect(JSON.stringify(stats)).not.toContain(hadas.id);
    expect(JSON.stringify(stats)).not.toContain(maya.id);

    expect(stats.groups.find((g: { kind: string; level: string }) => g.kind === "FACT.NOTE" && g.level === "HIGH")).toMatchObject({ total: 1, approvedAsIs: 1, decidedIndividually: 1, approvedAsIsIndividually: 1 });
    expect(stats.groups.find((g: { kind: string; level: string }) => g.kind === "FACT.NOTE" && g.level === "MEDIUM")).toMatchObject({ total: 2, approvedInBulk: 1, rejected: 1, decidedIndividually: 1, approvedAsIsIndividually: 0 });
    expect(stats.groups.some((g: { kind: string }) => g.kind === "TASK")).toBe(false);
    expect(stats.tasks).toMatchObject({ total: 2, pending: 1, outcomes: { alreadyDone: 1, alreadyInFile: 0 } });
    const d2 = stats.approvers.find((a: { decider: string }) => a.decider === mayaKey);
    expect(d2).toMatchObject({ decisions: 3, individually: 2, inBulk: 1, outcomes: { rejected: 1, alreadyDone: 1, asIs: 1 } });

    for (const k of ["groups", "tasks", "approvers", "reviewLevel", "reviewLevelComputed", "decider", "tierAtCreation"]) expect(stats.fieldNotes).toHaveProperty(k);
  });
});

describe("the manager screen's read", () => {
  it("refuses anyone who does not manage clients, in its own words", async () => {
    const { user } = await createTestUser({ role: "ANKORA_EMPLOYEE" });
    const err = await extractionQuality(user, qualityWindow({})).catch((e) => e);
    expect(err).toBeInstanceOf(DomainError);
    expect(err.code).toBe("extractionQuality.managersOnly");
  });

  it("builds cells, people, queue and tasks for the window", async () => {
    const { client, hadas, maya, byBody } = await setup();
    const { proposals } = await propose(hadas, client.id, [note("א"), note("ב"), note("ג", { confidence: "HIGH" }), note("ד"), task("משימה ממתינה"), task("משימה נדחית")]);
    const id = (t: string) => byBody(proposals, t).id;
    await approveProposal(hadas, id("א"));
    await approveProposal(hadas, id("ב"), { body: "ב מתוקן" });
    await decideProposals(maya, [id("ג")], { approve: true });
    await rejectProposal(maya, id("משימה נדחית"), "לא רלוונטי");
    const { r } = await propose(hadas, client.id, [note("אוטו", { confidence: "HIGH", payload: { knowledgeStatus: "CONFIRMED", kind: "PREFERENCE", body: "אוטו" } })], true);
    await markAutoReviewed(maya, r.autoApplied[0].proposalId);

    const report = await extractionQuality(hadas, qualityWindow({ days: 30 }));
    const medium = report.cells.find((c) => c.key === "FACT.NOTE|CREATE|MEDIUM")!;
    expect(medium).toMatchObject({ decided: 2, good: 1, share: 0.5, volume: 3, pending: 1, tier: "QUICK", status: "notEnough" });
    expect(report.cells.find((c) => c.key === "FACT.NOTE|CREATE|HIGH")).toMatchObject({ decided: 0, inBulk: 1, tier: "AUTO", status: "auto" });
    expect(report.cells.find((c) => c.key === "FACT.PREFERENCE|CREATE|HIGH")).toMatchObject({ autoApplied: 1, autoErrors: 0, autoErrorRate: 0 });
    expect(report.cells.some((c) => c.kind === "TASK")).toBe(false);
    expect(report.overall.all).toMatchObject({ decided: 2, good: 1 });
    // 12.12.2026 (Ariel): the screen's table by kind sums these cells.
    const note_ = groupCellsByKind(report.cells).find((g) => g.kind === "FACT.NOTE")!;
    expect(note_).toMatchObject({ decided: 2, good: 1, share: 0.5, volume: 4, pending: 1, inBulk: 1, best: "auto", bestCount: 1 });
    expect(note_.cellKeys.sort()).toEqual(["FACT.NOTE|CREATE|HIGH", "FACT.NOTE|CREATE|MEDIUM"]);

    const h = report.approvers.find((a) => a.person === hadas.id)!;
    expect(h).toMatchObject({ name: hadas.name, decisions: 2, individually: 2, outcomes: { asIs: 1, edited: 1 } });
    const m = report.approvers.find((a) => a.person === maya.id)!;
    expect(m).toMatchObject({ decisions: 2, inBulk: 1, reviewedOk: 1, outcomes: { asIs: 1, rejected: 1 } });

    expect(report.queue).toMatchObject({ pending: 2, byAge: { d0_7: 2, d8_14: 0, d15_21: 0, over21: 0 }, byLevel: { MEDIUM: 1, HIGH: 1, LOW: 0 } });
    expect(report.queue.byClient).toEqual([{ clientId: client.id, pending: 2, oldestDays: 0, name: "NUX" }]);
    const week = report.queue.weeks.at(-1)!;
    expect(week).toMatchObject({ intake: 7, humanDecisions: 4, autoApplied: 1 });
    expect(report.tasks).toMatchObject({ total: 2, pending: 1, decided: 1, rejectRate: 1 });
    expect(report.levelComputed).toBe(0);
  });

  // 12.12.2026: a cell's pending count links to the queue filtered by
  // kind, new or update and level. What the link stands for is what the
  // queue shows: the review level it reads is the one the cell counts.
  it("a cell's pending in the queue match what the queue filtered by kind, action and level shows", async () => {
    const { client, hadas } = await setup();
    await propose(hadas, client.id, [note("א"), note("ב"), note("ג", { confidence: "HIGH" }), task("משימה")]);
    const other = await createTestClient({ name: "ישן" });
    await prisma.userClientAccess.create({ data: { userId: hadas.id, clientId: other.id } });
    await propose(hadas, other.id, [note("ד")]);
    // An inactive client: still pending in its cell, not on the queue.
    await prisma.client.update({ where: { id: other.id }, data: { status: "PAUSED" } });

    const report = await extractionQuality(hadas, qualityWindow({ days: 30 }));
    const medium = report.cells.find((c) => c.key === "FACT.NOTE|CREATE|MEDIUM")!;
    expect(medium).toMatchObject({ pending: 3, inQueue: 2 });
    expect(report.cells.find((c) => c.key === "FACT.NOTE|CREATE|HIGH")).toMatchObject({ pending: 1, inQueue: 1 });

    const queue = await listOpenBatches(hadas);
    const shown = (params: Record<string, string>) => {
      const f = parseReviewFilters(params);
      return queue.flatMap((b) =>
        b.proposals.filter((p) =>
          proposalMatches(
            {
              target: p.target as never,
              action: p.action as never,
              state: p.state,
              payload: (p.payload ?? {}) as Record<string, unknown>,
              flags: [],
              hiddenFor: null,
              confidence: { level: "HIGH" },
              cellLevel: resolveLevel(p, b.source).level,
            },
            f
          )
        )
      ).length;
    };
    expect(shown({ kind: "FACT.NOTE", action: "CREATE", level: "MEDIUM", scope: "all" })).toBe(medium.inQueue);
    expect(shown({ kind: "FACT.NOTE", action: "CREATE", level: "HIGH", scope: "all" })).toBe(1);
    expect(shown({ kind: "FACT.NOTE", action: "CHANGE", scope: "all" })).toBe(0);
    expect(shown({ kind: "FACT.NOTE", scope: "all" })).toBe(3);
  });

  it("an expired task proposal is in no measure, only in the tasks block, with what became of the tasks opened", async () => {
    const { client, hadas, byBody } = await setup();
    const { proposals } = await propose(hadas, client.id, [task("פג"), task("אושר"), note("עובדה")]);
    const id = (t: string) => byBody(proposals, t).id;
    await prisma.knowledgeProposal.update({ where: { id: id("פג") }, data: { state: "EXPIRED" } });
    await approveProposal(hadas, id("אושר"));
    await approveProposal(hadas, id("עובדה"));

    const report = await extractionQuality(hadas, qualityWindow({}));
    expect(report.tasks).toMatchObject({ total: 2, pending: 0, decided: 1, outcomes: { expired: 1, asIs: 1 } });
    expect(report.tasks.followThrough).toMatchObject({ total: 2, expired: 1, opened: 1, outcomes: { OPEN: 1, DONE: 0, CANCELLED: 0 } });
    expect(report.approvers.find((a) => a.person === hadas.id)).toMatchObject({ decisions: 2, outcomes: { expired: 0 } });
    expect(report.overall.all).toMatchObject({ decided: 1, good: 1 });

    const stats = await call(hadas, "get_proposal_stats", {});
    expect(stats.tasks).toMatchObject({ outcomes: { expired: 1 }, followThrough: { expired: 1, opened: 1 } });
  });

  it("the review screen's quality line leaves tasks out and splits by level", async () => {
    const { client, hadas, byBody } = await setup();
    const { proposals } = await propose(hadas, client.id, [note("גבוה", { confidence: "HIGH" }), note("בינוני"), task("משימה")]);
    const id = (t: string) => byBody(proposals, t).id;
    await approveProposal(hadas, id("גבוה"));
    await approveProposal(hadas, id("בינוני"), { body: "בינוני מתוקן" });
    await rejectProposal(hadas, id("משימה"), "לא");
    const q = await proposalQuality(hadas, new Date(Date.now() - 30 * 86_400_000));
    expect(q).toMatchObject({ approved: 2, editedBeforeApproval: 1, rejected: 0 });
    expect(q.split.high).toMatchObject({ decided: 1, good: 1 });
    expect(q.split.rest).toMatchObject({ decided: 1, good: 0 });
  });
});
