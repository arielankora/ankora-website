import { describe, expect, it } from "vitest";
import type { User } from "@prisma/client";
import { prisma } from "./setup";
import { createTestClient, createTestUser } from "./factories";
import { ForbiddenError } from "@/lib/app-auth/permissions";
import { listClientFacts, removeClientFact, supersedeClientFact } from "@/lib/app-domain/client-facts";
import { updateClientContact } from "@/lib/app-domain/client-contacts";
import { proposalStatsForAi } from "@/lib/app-domain/proposal-stats";
import { approveProposal, proposeKnowledge, revertProposal, type ProposalItemInput } from "@/lib/app-domain/knowledge-proposals";
import { AUTO_APPLY_PAUSED, autoApplyOverview, autoApplySetting, liftAutoApplyPause, listAutoReview, markAutoReviewed, pauseBreakdown, setAutoApply } from "@/lib/app-domain/auto-apply";
import { inAutoSample } from "@/lib/auto-apply";
import { decideAutoAppliedForAi } from "@/lib/app-domain/mcp-approvals";
import { countApprovals } from "@/lib/app-domain/approvals";

// Auto-apply at intake (3.11.2026, approval tiers part 2). What is worth
// holding here: only the AUTO tier enters on arrival, and only when Claude
// sent it; a person looks at it after ("תקין" or "ביטול"); reverts and
// changes count as errors and send a client or a kind back to a person,
// with the managers told; a manager lifts it; the switch turns it all off.

const DAY = 86_400_000;
let n = 0;

async function setup(name = "NUX") {
  const client = await createTestClient({ name });
  const { user } = await createTestUser({ role: "ANKORA_EMPLOYEE" });
  await prisma.userClientAccess.create({ data: { userId: user.id, clientId: client.id } });
  const { user: manager } = await createTestUser({ role: "SUPER_ADMIN" });
  return { client, user, manager };
}

async function anotherClient(user: User, name: string) {
  const client = await createTestClient({ name });
  await prisma.userClientAccess.create({ data: { userId: user.id, clientId: client.id } });
  return client;
}

/// A new simple item, HIGH, at a minute in the recording: the AUTO tier.
function pref(body: string, extra: Partial<ProposalItemInput> = {}): ProposalItemInput {
  return { target: "FACT", reason: "נאמר בפגישה", at: "01:00", confidence: "HIGH", payload: { knowledgeStatus: "CONFIRMED", kind: "PREFERENCE", body }, ...extra };
}

function propose(user: User, clientId: string, items: ProposalItemInput[], autoApply = true) {
  n++;
  return proposeKnowledge(
    user,
    { clientId, source: { kind: "TRANSCRIPT", title: `פגישה ${n}`, occurredAt: new Date("2026-11-01T00:00:00Z"), externalIds: [`ff-auto-${n}`] }, items },
    { autoApply }
  );
}

describe("auto-apply at intake", () => {
  it("only the AUTO tier enters on arrival, as the person who sent it, and only from Claude", async () => {
    const { client, user } = await setup();
    const r = await propose(user, client.id, [
      pref("עדכונים במייל ולא בטלפון"),
      { target: "FACT", reason: "נאמר", at: "02:00", payload: { knowledgeStatus: "CONFIRMED", kind: "NOTE", body: "בלי ביטחון" } },
      { target: "TASK", reason: "הבטחנו", at: "03:00", confidence: "HIGH", payload: { title: "לשלוח לאורן את החוזה" } },
      pref("גלוי ללקוח", { at: "04:00", payload: { knowledgeStatus: "CONFIRMED", kind: "PREFERENCE", body: "גלוי ללקוח", clientVisible: true } }),
    ]);
    expect(r.proposed).toBe(4);
    expect(r.autoApplied).toHaveLength(1);
    const [auto] = r.autoApplied;
    expect(auto).toMatchObject({ target: "FACT", headline: expect.stringContaining("עדכונים במייל") });

    const row = await prisma.knowledgeProposal.findUniqueOrThrow({ where: { id: auto.proposalId } });
    expect(row).toMatchObject({ state: "APPROVED", autoApplied: true, decidedById: user.id, resultId: auto.resultId });
    expect(await prisma.auditEvent.count({ where: { entityId: auto.proposalId, action: "knowledge_proposal.auto_apply" } })).toBe(1);
    expect(await prisma.auditEvent.count({ where: { entityId: auto.proposalId, action: "knowledge_proposal.approve" } })).toBe(0);
    expect((await listClientFacts(user, client.id)).current.map((f) => f.body)).toEqual(["עדכונים במייל ולא בטלפון"]);
    expect(await prisma.knowledgeProposal.count({ where: { batchId: r.batchId!, state: "PENDING" } })).toBe(3);

    // The same from a screen (no autoApply): it waits.
    const typed = await propose(user, client.id, [pref("דוחות ביום ראשון")], false);
    expect(typed.autoApplied).toEqual([]);
    expect(await prisma.knowledgeProposal.count({ where: { batchId: typed.batchId!, state: "PENDING" } })).toBe(1);
  });

  it("is on by default, and the first 14 days start when it is first read", async () => {
    const s = await autoApplySetting();
    expect(s.enabled).toBe(true);
    expect(Math.abs(s.firstEnabledAt!.getTime() - Date.now())).toBeLessThan(60_000);
  });
});

describe("after the fact: נכנס אוטומטית", () => {
  it("lists every auto-applied item in the first 14 days; תקין takes it off the list", async () => {
    const { client, user } = await setup();
    const r = await propose(user, client.id, [pref("מעדיפים וואטסאפ"), { target: "CONTACT", reason: "נאמר", at: "02:00", confidence: "HIGH", payload: { knowledgeStatus: "CONFIRMED", name: "דנה כהן", role: "CFO" } }]);
    expect(r.autoApplied).toHaveLength(2);
    const list = await listAutoReview(user);
    expect(list.map((i) => i.id).sort()).toEqual(r.autoApplied.map((a) => a.proposalId).sort());
    expect(list[0]).toMatchObject({ clientId: client.id, clientName: "NUX", why: expect.stringContaining("14") });

    const [first] = r.autoApplied;
    await markAutoReviewed(user, first.proposalId);
    expect((await listAutoReview(user)).map((i) => i.id)).not.toContain(first.proposalId);
    expect(await prisma.auditEvent.count({ where: { entityId: first.proposalId, action: "knowledge_proposal.auto_review" } })).toBe(1);
    await expect(markAutoReviewed(user, first.proposalId)).rejects.toThrow("כבר סומן");

    // Someone not on the client sees none of it and cannot mark it.
    const { user: stranger } = await createTestUser({ role: "ANKORA_EMPLOYEE" });
    expect(await listAutoReview(stranger)).toEqual([]);
    await expect(markAutoReviewed(stranger, r.autoApplied[1].proposalId)).rejects.toBeInstanceOf(ForbiddenError);

    // A proposal a person approved is not "auto".
    const manual = await propose(user, client.id, [pref("בקשה ידנית")], false);
    const p = await prisma.knowledgeProposal.findFirstOrThrow({ where: { batchId: manual.batchId! } });
    await approveProposal(user, p.id);
    await expect(markAutoReviewed(user, p.id)).rejects.toThrow("לא נכנסה אוטומטית");
  });

  it("after the first 14 days only the sample, and every item again for 7 days after a guide approval", async () => {
    const { client, user, manager } = await setup();
    await autoApplySetting();
    await prisma.appSetting.update({ where: { key: "knowledge.auto_apply" }, data: { value: { enabled: true, firstEnabledAt: new Date(Date.now() - 60 * DAY).toISOString() } } });
    const items = Array.from({ length: 12 }, (_, i) => pref(`העדפה מספר ${i}`, { at: `0${Math.floor(i / 10)}:${String(i % 10).padStart(2, "0")}` }));
    const r = await propose(user, client.id, items);
    expect(r.autoApplied).toHaveLength(12);
    const ids = r.autoApplied.map((a) => a.proposalId);

    // A guide approved yesterday: every one of them.
    const guide = await prisma.extractionGuide.create({ data: { version: 1, body: "x", state: "APPROVED", decidedById: manager.id, decidedAt: new Date(Date.now() - DAY) } });
    expect((await listAutoReview(user)).map((i) => i.id).sort()).toEqual([...ids].sort());

    // A guide approved ten days ago: the sample only.
    await prisma.extractionGuide.update({ where: { id: guide.id }, data: { decidedAt: new Date(Date.now() - 10 * DAY) } });
    expect((await listAutoReview(user)).map((i) => i.id).sort()).toEqual(ids.filter(inAutoSample).sort());
  });
});

describe("errors send a client or a kind back to a person", () => {
  it("two reverts of one client pause the client, the managers are told, and a manager lifts it", async () => {
    const { client, user, manager } = await setup();
    const r = await propose(user, client.id, [pref("ראשון"), { target: "CONTACT", reason: "נאמר", at: "02:00", confidence: "HIGH", payload: { knowledgeStatus: "CONFIRMED", name: "יוסי לוי", role: "CEO" } }]);
    expect(r.autoApplied).toHaveLength(2);
    await revertProposal(user, r.autoApplied[0].proposalId);
    expect(await prisma.autoApplyPause.count()).toBe(0);
    await revertProposal(user, r.autoApplied[1].proposalId);

    const pause = await prisma.autoApplyPause.findFirstOrThrow({ where: { liftedAt: null } });
    expect(pause).toMatchObject({ scope: "CLIENT", key: client.id, errors: 2 });
    expect(pause.reason).not.toContain("NUX");
    const notice = await prisma.notification.findFirstOrThrow({ where: { type: AUTO_APPLY_PAUSED, userId: manager.id } });
    expect(notice.title).toContain("NUX");
    expect(await prisma.notification.count({ where: { type: AUTO_APPLY_PAUSED, userId: user.id } })).toBe(0);

    // Paused: the next AUTO item waits for a person.
    const waits = await propose(user, client.id, [pref("שלישי")]);
    expect(waits.autoApplied).toEqual([]);
    expect(await prisma.knowledgeProposal.count({ where: { batchId: waits.batchId!, state: "PENDING" } })).toBe(1);

    // Another client is not held.
    const other = await anotherClient(user, "RIMED");
    expect((await propose(user, other.id, [pref("של לקוח אחר")])).autoApplied).toHaveLength(1);

    await expect(liftAutoApplyPause(user, pause.id)).rejects.toBeInstanceOf(ForbiddenError);
    await liftAutoApplyPause(manager, pause.id);
    await expect(liftAutoApplyPause(manager, pause.id)).rejects.toThrow("כבר הוסרה");
    // Lifted, and the old errors do not pause it again.
    expect((await propose(user, client.id, [pref("רביעי")])).autoApplied).toHaveLength(1);
    expect(await prisma.autoApplyPause.count({ where: { liftedAt: null } })).toBe(0);
  });

  it("an item changed in the file by hand counts as an error too, read at the next arrival", async () => {
    const { client, user } = await setup();
    const r = await propose(user, client.id, [pref("יוסר ביד"), pref("יבוטל", { at: "02:00" })]);
    expect(r.autoApplied).toHaveLength(2);
    await removeClientFact(user, r.autoApplied[0].resultId!);
    await revertProposal(user, r.autoApplied[1].proposalId);
    // The revert saw both errors.
    expect(await prisma.autoApplyPause.findFirst({ where: { scope: "CLIENT", key: client.id, liftedAt: null } })).not.toBeNull();
  });

  it("three errors in the last 30 of a kind pause the kind, for every client, counted after the latest guide approval", async () => {
    const { user, manager } = await setup("A");
    const clients = [await anotherClient(user, "B"), await anotherClient(user, "C"), await anotherClient(user, "D"), await anotherClient(user, "E")];
    const applied = [];
    for (const c of clients.slice(0, 3)) applied.push((await propose(user, c.id, [pref(`העדפה של ${c.name}`)])).autoApplied[0]);
    await revertProposal(user, applied[0].proposalId);
    await revertProposal(user, applied[1].proposalId);
    // A new guide version: the kind's counters start again after it.
    await prisma.extractionGuide.create({ data: { version: 1, body: "x", state: "APPROVED", decidedById: manager.id, decidedAt: new Date() } });
    await revertProposal(user, applied[2].proposalId);
    expect(await prisma.autoApplyPause.count()).toBe(0);

    // Three more after the guide, each taken out: the kind pauses.
    const after = [];
    for (const c of clients.slice(0, 3)) after.push((await propose(user, c.id, [pref(`עוד העדפה של ${c.name}`, { at: "05:00" })])).autoApplied[0]);
    for (const a of after) await revertProposal(user, a.proposalId);
    // 13.12.2026, stage 5: the pause is recorded, and becomes its cells
    // going back to a person at once (the row is closed, by no one).
    const pauses = await prisma.autoApplyPause.findMany({ where: { scope: "KIND" } });
    expect(pauses).toHaveLength(1);
    expect(pauses[0]).toMatchObject({ key: "FACT.PREFERENCE", errors: 3, liftedById: null });
    expect(await prisma.autoCell.findUniqueOrThrow({ where: { key: "FACT.PREFERENCE|CREATE|HIGH" } })).toMatchObject({ auto: false, reason: { code: "kindPause", errors: 3 } });

    // A preference waits now, for a client with no errors; a contact does not.
    const r = await propose(user, clients[3].id, [pref("העדפה חדשה"), { target: "CONTACT", reason: "נאמר", at: "02:00", confidence: "HIGH", payload: { knowledgeStatus: "CONFIRMED", name: "רון כהן", role: "CTO" } }]);
    expect(r.autoApplied.map((a) => a.target)).toEqual(["CONTACT"]);
    expect(await prisma.notification.count({ where: { type: AUTO_APPLY_PAUSED, userId: manager.id, title: { contains: "העדפה" } } })).toBe(1);
  });
});

describe("the switch", () => {
  it("off: nothing enters on arrival, for any client; only a manager flips it", async () => {
    const { client, user, manager } = await setup();
    const first = (await autoApplySetting()).firstEnabledAt;
    await expect(setAutoApply(user, false)).rejects.toBeInstanceOf(ForbiddenError);
    const off = await setAutoApply(manager, false);
    expect(off).toMatchObject({ enabled: false, firstEnabledAt: first });
    const r = await propose(user, client.id, [pref("כשהמתג כבוי")]);
    expect(r.autoApplied).toEqual([]);
    expect(await prisma.knowledgeProposal.count({ where: { batchId: r.batchId!, state: "PENDING" } })).toBe(1);
    expect(await prisma.auditEvent.count({ where: { action: "knowledge.auto_apply_switch" } })).toBe(1);

    // On again: the first 14 days still count from the first time.
    const on = await setAutoApply(manager, true);
    expect(on.firstEnabledAt).toEqual(first);
    expect((await propose(user, client.id, [pref("כשהמתג דולק")])).autoApplied).toHaveLength(1);
  });

  it("a client marked בלי AI never auto-applies", async () => {
    const { client, user } = await setup();
    await prisma.client.update({ where: { id: client.id }, data: { aiExcluded: true } });
    const r = await propose(user, client.id, [pref("לקוח בלי AI")]);
    expect(r.autoApplied).toEqual([]);
  });
});

describe("from Claude: decide_knowledge_proposals on what entered automatically (3.11.2026)", () => {
  it("reviewed_ok marks it right like the screen; refused on a manual approval, twice, or for a stranger", async () => {
    const { client, user } = await setup();
    const r = await propose(user, client.id, [pref("מעדיפים מייל")]);
    const [auto] = r.autoApplied;
    const out = await decideAutoAppliedForAi(user, auto.proposalId, "reviewed_ok");
    expect(out).toMatchObject({ clientId: client.id, resultId: auto.resultId, headline: expect.stringContaining("מעדיפים מייל") });
    expect(await prisma.knowledgeProposal.findUniqueOrThrow({ where: { id: auto.proposalId } })).toMatchObject({ autoReviewedById: user.id });
    expect(await prisma.auditEvent.count({ where: { entityId: auto.proposalId, action: "knowledge_proposal.auto_review" } })).toBe(1);
    expect((await listAutoReview(user)).map((i) => i.id)).not.toContain(auto.proposalId);
    await expect(decideAutoAppliedForAi(user, auto.proposalId, "reviewed_ok")).rejects.toThrow("already marked");

    const manual = await propose(user, client.id, [pref("אושר ביד")], false);
    const p = await prisma.knowledgeProposal.findFirstOrThrow({ where: { batchId: manual.batchId! } });
    await approveProposal(user, p.id);
    await expect(decideAutoAppliedForAi(user, p.id, "reviewed_ok")).rejects.toThrow("enteredAutomatically");
    await expect(decideAutoAppliedForAi(user, p.id, "revert")).rejects.toThrow("enteredAutomatically");
    expect(await prisma.knowledgeProposal.findUniqueOrThrow({ where: { id: p.id } })).toMatchObject({ revertedAt: null });

    const { user: stranger } = await createTestUser({ role: "ANKORA_EMPLOYEE" });
    await expect(decideAutoAppliedForAi(stranger, auto.proposalId, "revert")).rejects.toThrow("No proposal");
  });

  it("revert takes the item out, and two of one client pause it, as the screen's ביטול", async () => {
    const { client, user, manager } = await setup();
    const r = await propose(user, client.id, [pref("ראשון"), { target: "CONTACT", reason: "נאמר", at: "02:00", confidence: "HIGH", payload: { knowledgeStatus: "CONFIRMED", name: "יוסי לוי", role: "CEO" } }]);
    expect(r.autoApplied).toHaveLength(2);
    // Marked right already: still taken out when it turns out wrong.
    await decideAutoAppliedForAi(user, r.autoApplied[0].proposalId, "reviewed_ok");
    await decideAutoAppliedForAi(user, r.autoApplied[0].proposalId, "revert");
    expect((await listClientFacts(user, client.id)).current).toEqual([]);
    await expect(decideAutoAppliedForAi(user, r.autoApplied[0].proposalId, "revert")).rejects.toThrow("כבר בוטלה");
    await expect(decideAutoAppliedForAi(user, r.autoApplied[0].proposalId, "reviewed_ok")).rejects.toThrow();
    await decideAutoAppliedForAi(user, r.autoApplied[1].proposalId, "revert");
    expect(await prisma.auditEvent.count({ where: { action: "knowledge_proposal.revert", clientId: client.id } })).toBe(2);
    expect(await prisma.autoApplyPause.findFirstOrThrow({ where: { liftedAt: null } })).toMatchObject({ scope: "CLIENT", key: client.id, errors: 2 });
    expect(await prisma.notification.count({ where: { type: AUTO_APPLY_PAUSED, userId: manager.id } })).toBe(1);
  });

  it("never for a client marked בלי AI", async () => {
    const { client, user } = await setup();
    const r = await propose(user, client.id, [pref("לפני הסימון")]);
    await prisma.client.update({ where: { id: client.id }, data: { aiExcluded: true } });
    await expect(decideAutoAppliedForAi(user, r.autoApplied[0].proposalId, "revert")).rejects.toThrow();
    await expect(decideAutoAppliedForAi(user, r.autoApplied[0].proposalId, "reviewed_ok")).rejects.toThrow();
    expect(await prisma.knowledgeProposal.findUniqueOrThrow({ where: { id: r.autoApplied[0].proposalId } })).toMatchObject({ revertedAt: null, autoReviewedAt: null });
  });
});

describe("the count beside אישורים, in the menu and the morning email", () => {
  it("counts the items still waiting for a look, the same set as ידע מהחילוץ", async () => {
    const { client, user } = await setup();
    const before = await countApprovals(user);
    const r = await propose(user, client.id, [pref("אחד"), pref("שניים", { at: "02:00" })]);
    expect(r.autoApplied).toHaveLength(2);
    expect((await listAutoReview(user)).length).toBe(2);
    expect(await countApprovals(user)).toBe(before + 2);
    await decideAutoAppliedForAi(user, r.autoApplied[0].proposalId, "reviewed_ok");
    expect(await countApprovals(user)).toBe(before + 1);
    await decideAutoAppliedForAi(user, r.autoApplied[1].proposalId, "revert");
    expect(await countApprovals(user)).toBe(before);
  });
});

describe("what the errors behind a pause were (14.11.2026)", () => {
  function contact(name: string, at: string): ProposalItemInput {
    return { target: "CONTACT", reason: "נאמר", at, confidence: "HIGH", payload: { knowledgeStatus: "CONFIRMED", name, role: "CEO", emails: [`${at.replace(":", "")}@nux.example`] } };
  }

  it("an auto-applied contact edited after it entered is UPDATED with the field names, and shows in the pause's breakdown", async () => {
    const { user, manager } = await setup("A");
    const clients = [await anotherClient(user, "B"), await anotherClient(user, "C"), await anotherClient(user, "D")];
    const applied = [];
    for (const [i, c] of clients.entries()) applied.push((await propose(user, c.id, [contact(`איש ${i}`, `0${i + 1}:00`)])).autoApplied[0]);
    expect(applied.map((a) => a.target)).toEqual(["CONTACT", "CONTACT", "CONTACT"]);

    // Two fixed by hand in the file: a role and an email, then a role.
    await updateClientContact(user, applied[0].resultId!, { role: "CTO", emails: ["fixed@nux.example"] });
    await updateClientContact(user, applied[1].resultId!, { role: "CFO" });
    // The third taken out: the kind's third error, read now.
    await revertProposal(user, applied[2].proposalId);
    const pause = await prisma.autoApplyPause.findFirstOrThrow({ where: { scope: "KIND", key: "CONTACT" } });
    expect(pause.errors).toBe(3);

    // "אישור אוטומטי" (13.12.2026): the kind's cells went back, with the
    // same breakdown of the errors that sent them.
    const breakdown = await pauseBreakdown(pause);
    expect(breakdown.errors).toBe(3);
    expect(breakdown.byType).toEqual({ REVERTED: 1, UPDATED: 2 });
    expect(breakdown.types.find((t) => t.type === "UPDATED")!.fields).toEqual([
      { field: "role", count: 2 },
      { field: "emails", count: 1 },
    ]);

    // get_proposal_stats: per row and per pause, names only.
    const stats = await proposalStatsForAi(manager, { rows: true });
    const byId = Object.fromEntries(stats.rows!.map((r) => [r.id, r]));
    expect(byId[applied[0].proposalId].autoError).toEqual({ type: "UPDATED", fields: ["emails", "role"] });
    expect(byId[applied[1].proposalId].autoError).toEqual({ type: "UPDATED", fields: ["role"] });
    expect(byId[applied[2].proposalId].autoError).toEqual({ type: "REVERTED", fields: [] });
    expect(stats.autoApply.cells.find((c) => c.key === "CONTACT|CREATE|HIGH")).toMatchObject({ state: "MANUAL", group: "manual", why: { code: "kindPause" } });
    const text = JSON.stringify(stats);
    expect(text).not.toContain("CTO");
    expect(text).not.toContain("fixed@nux.example");
  });

  it("a client's pause counts only the errors up to when it began, after its latest lift", async () => {
    const { client, user, manager } = await setup();
    const r = await propose(user, client.id, [contact("דנה", "01:00"), pref("ראשון", { at: "02:00" }), pref("שני", { at: "03:00" })]);
    expect(r.autoApplied).toHaveLength(3);
    await updateClientContact(user, r.autoApplied[0].resultId!, { role: "COO" });
    await revertProposal(user, r.autoApplied[1].proposalId);
    const pause = await prisma.autoApplyPause.findFirstOrThrow({ where: { scope: "CLIENT", key: client.id, liftedAt: null } });
    // A later fix to another of its items does not rewrite why it was paused.
    await removeClientFact(user, r.autoApplied[2].resultId!);
    const row = (await autoApplyOverview(manager))!.pauses.find((p) => p.id === pause.id)!;
    expect(row.breakdown.byType).toEqual({ REVERTED: 1, UPDATED: 1 });
    expect(row.breakdown.topFields).toEqual([{ field: "role", count: 1 }]);
  });
});

describe("a later source that replaces or contradicts is new information, not an error (17.11.2026)", () => {
  /// A batch from a given meeting: its day, and its recording (the same
  /// recording is the same source in the register).
  function fromMeeting(user: User, clientId: string, items: ProposalItemInput[], day: string, recording: string, autoApply = false) {
    return proposeKnowledge(user, { clientId, source: { kind: "TRANSCRIPT", title: `פגישה ${recording}`, occurredAt: new Date(`${day}T00:00:00Z`), externalIds: [recording] }, items }, { autoApply });
  }
  const supersede = (targetId: string, body: string, at: string): ProposalItemInput => ({
    target: "FACT",
    action: "SUPERSEDE",
    targetId,
    reason: "נאמר בפגישה",
    at,
    payload: { knowledgeStatus: "CONFIRMED", kind: "PREFERENCE", body },
  });

  async function threeAutoApplied(user: User, clientId: string) {
    const r = await fromMeeting(user, clientId, [pref("דוחות במייל"), pref("פגישות בבוקר", { at: "02:00" }), pref("חשבוניות לרון", { at: "03:00" })], "2026-11-01", "ff-first", true);
    expect(r.autoApplied).toHaveLength(3);
    return r.autoApplied;
  }

  async function approveAll(user: User, batchId: string) {
    for (const p of await prisma.knowledgeProposal.findMany({ where: { batchId, state: "PENDING" }, orderBy: { createdAt: "asc" } })) await approveProposal(user, p.id);
  }

  it("replacements from a later meeting pause neither the client nor the kind, and the stats show no error", async () => {
    const { client, user, manager } = await setup();
    const applied = await threeAutoApplied(user, client.id);
    const later = await fromMeeting(user, client.id, applied.map((a, i) => supersede(a.resultId!, `גרסה חדשה ${i}`, `0${i + 1}:00`)), "2026-11-05", "ff-later");
    await approveAll(user, later.batchId!);
    expect(await prisma.knowledgeProposal.count({ where: { batchId: later.batchId!, state: "APPROVED" } })).toBe(3);

    // The next arrival reads the counters: nothing pauses, and it enters.
    expect((await fromMeeting(user, client.id, [pref("עוד העדפה", { at: "09:00" })], "2026-11-06", "ff-next", true)).autoApplied).toHaveLength(1);
    expect(await prisma.autoApplyPause.count()).toBe(0);

    const stats = await proposalStatsForAi(manager, { rows: true });
    const byId = Object.fromEntries(stats.rows!.map((r) => [r.id, r]));
    for (const a of applied) expect(byId[a.proposalId]).toMatchObject({ autoError: null, autoChange: "NEWER_SOURCE" });
  });

  it("replacements from the same meeting, a same-day one, or by hand on the screen still count", async () => {
    const { client, user, manager } = await setup();
    const applied = await threeAutoApplied(user, client.id);
    // The same recording again: the same source.
    const same = await fromMeeting(user, client.id, [supersede(applied[0].resultId!, "תיקון", "05:00")], "2026-11-01", "ff-first");
    await approveAll(user, same.batchId!);
    // Another meeting on the same day.
    const sameDay = await fromMeeting(user, client.id, [supersede(applied[1].resultId!, "תיקון אחר", "01:00")], "2026-11-01", "ff-same-day");
    await approveAll(user, sameDay.batchId!);
    // A person on the screen.
    const handFixed = await prisma.clientFact.findUniqueOrThrow({ where: { id: applied[2].resultId! } });
    await supersedeClientFact(user, handFixed.id, { kind: "PREFERENCE", body: "תוקן ביד", knowledgeStatus: "CONFIRMED", sources: handFixed.sources as never });

    await fromMeeting(user, client.id, [pref("עוד העדפה", { at: "09:00" })], "2026-11-06", "ff-next", true);
    const pauses = await prisma.autoApplyPause.findMany({ where: { liftedAt: null } });
    expect(pauses.find((p) => p.scope === "CLIENT")).toMatchObject({ key: client.id });
    // The kind's pause became its cells going back (13.12.2026).
    expect(await prisma.autoApplyPause.findFirst({ where: { scope: "KIND" } })).toMatchObject({ key: "FACT.PREFERENCE", errors: 3 });

    const stats = await proposalStatsForAi(manager, { rows: true });
    const byId = Object.fromEntries(stats.rows!.map((r) => [r.id, r]));
    for (const a of applied) expect(byId[a.proposalId]).toMatchObject({ autoError: { type: "SUPERSEDED" }, autoChange: null });
  });
});
