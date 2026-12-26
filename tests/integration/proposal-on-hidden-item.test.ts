import { describe, expect, it, vi } from "vitest";
import type { User } from "@prisma/client";
import { prisma } from "./setup";
import { createTestClient, createTestUser } from "./factories";
import { addClientSource } from "@/lib/app-domain/client-sources";
import { addClientContact } from "@/lib/app-domain/client-contacts";
import { addClientFact, listClientFacts, supersedeClientFact } from "@/lib/app-domain/client-facts";
import { approveProposal, listOpenBatches, rejectProposal } from "@/lib/app-domain/knowledge-proposals";
import { listAutoReview } from "@/lib/app-domain/auto-apply";

// Weekly level-3 hunt, 22.12.2026: a proposal that updates an item the
// file already keeps as sensitive and restricted.
//
// Every check on a sensitive proposal (R6, approvalTier, isSensitive)
// read the PROPOSAL's payload. An update says only what changes, so its
// payload did not say "SENSITIVE" even when the item it changes is. So
// possibleMatches named the hidden item to Claude, its SUPERSEDE entered
// on its own, the review row carried what the item said before, and a new
// version of a sensitive fact was stored NORMAL, also from the screen's
// own form. Fixed on 26.12.2026: the item is read too
// (lib/app-domain/item-guard.ts), and a new version keeps its marks.
//
// The first tests hold the setup, so a case cannot pass because the
// proposal never arrived.

vi.mock("@/lib/mcp/auth", () => ({
  actorFromAuthInfo: (authInfo: { extra: { user: User } }) => authInfo.extra.user,
}));

import { registerAnkoraTools } from "@/lib/mcp/tools";

type Handler = (args: unknown, ctx: unknown) => Promise<{ content: { text: string }[]; isError?: boolean }>;
type Validated = { value?: unknown; issues?: readonly { message: string }[] };
type Schema = { "~standard": { validate: (v: unknown) => Validated | Promise<Validated> } };
const tools = new Map<string, { schema: Schema; handler: Handler }>();
registerAnkoraTools({ registerTool: (name: string, c: { inputSchema: Schema }, h: Handler) => tools.set(name, { schema: c.inputSchema, handler: h }) } as never);

async function call(user: User, name: string, args: unknown): Promise<string> {
  const tool = tools.get(name)!;
  const validated = await tool.schema["~standard"].validate(args);
  if (validated.issues) throw new Error(`schema refused ${name}: ${validated.issues.map((i) => i.message).join("; ")}`);
  const result = await tool.handler(validated.value, { http: { authInfo: { extra: { user } } } });
  return result.content[0].text;
}

const SECRET = "בטיפולים רפואיים עד מרץ";
const NAME = "דנה כהן";
const S1 = [{ code: "S1" }];

async function setup() {
  const client = await createTestClient({ name: "NUX" });
  // Anna works on the client, and may not see or approve what is hidden.
  const { user: anna } = await createTestUser({ role: "ANKORA_EMPLOYEE" });
  const { user: manager } = await createTestUser({ role: "SUPER_ADMIN" });
  await prisma.userClientAccess.create({ data: { userId: anna.id, clientId: client.id } });
  const source = await addClientSource(manager, { clientId: client.id, kind: "PERSON", title: "שיחה" });
  const hidden = { sensitivity: "SENSITIVE" as const, audience: "RESTRICTED" as const, audienceUserIds: [manager.id] };
  const contact = await addClientContact(manager, { clientId: client.id, name: NAME, role: "CFO", context: SECRET, ...hidden, sources: S1 });
  const fact = await addClientFact(manager, { clientId: client.id, kind: "NOTE", body: SECRET, ...hidden, sources: S1 });
  const propose = (item: Record<string, unknown>) => call(anna, "propose_knowledge", { client: "NUX", sourceCode: source.code, items: [{ reason: "נאמר בשיחה", confidence: "HIGH", ...item }] });
  const updateContact = (confidence: "HIGH" | "MEDIUM") =>
    propose({ target: "CONTACT", action: "SUPERSEDE", targetId: contact.id, confidence, payload: { knowledgeStatus: "CONFIRMED", role: "CEO", context: "חזרה לעבודה" } });
  const updateFact = () => propose({ target: "FACT", action: "SUPERSEDE", targetId: fact.id, confidence: "MEDIUM", payload: { knowledgeStatus: "CONFIRMED", kind: "NOTE", body: "חזרה לעבודה" } });
  return { client, anna, manager, contact, fact, propose, updateContact, updateFact };
}

const onlyProposal = () => prisma.knowledgeProposal.findFirstOrThrow({});

describe("the setup: the item really is hidden, and the proposal really arrives", () => {
  it("neither Claude nor the employee reads the item in the client's file", async () => {
    const { client, anna } = await setup();
    const file = await call(anna, "get_client_file", { client: "NUX" });
    expect(file).not.toContain(SECRET);
    expect(file).not.toContain(NAME);
    expect(JSON.stringify(await listClientFacts(anna, client.id))).not.toContain(SECRET);
  });

  it("an update of it is accepted as a proposal, at either level", async () => {
    const { updateContact, updateFact } = await setup();
    // The pending one first: after the other enters, it changes nothing.
    await updateContact("MEDIUM");
    await updateContact("HIGH");
    await updateFact();
    expect(await prisma.knowledgeProposal.count({ where: { action: "SUPERSEDE" } })).toBe(3);
  });
});

describe("a proposal about a sensitive, restricted item in the file", () => {
  it("possibleMatches does not name it to Claude", async () => {
    const { propose } = await setup();
    const reply = await propose({ target: "CONTACT", payload: { knowledgeStatus: "CONFIRMED", name: "דנה", role: "CEO" } });
    expect(reply).not.toContain(NAME);
  });

  it("an update of it does not enter the file with no person", async () => {
    const { updateContact } = await setup();
    await updateContact("HIGH");
    expect((await onlyProposal()).autoApplied).toBe(false);
  });

  it("what it said before does not reach the employee on the list of what entered on its own", async () => {
    const { anna, updateContact } = await setup();
    await updateContact("HIGH");
    expect(JSON.stringify(await listAutoReview(anna))).not.toContain(SECRET);
  });

  it("what it says now does not reach Claude beside a pending update", async () => {
    const { anna, updateContact } = await setup();
    await updateContact("MEDIUM");
    expect(await call(anna, "list_approvals", { kind: "knowledge" })).not.toContain(SECRET);
  });

  it("a new version of a sensitive fact stays sensitive and restricted", async () => {
    const { client, manager, updateFact } = await setup();
    // Only someone who approves sensitive information decides on it.
    await prisma.client.update({ where: { id: client.id }, data: { ruleApproverIds: [manager.id] } });
    await updateFact();
    const { resultId } = await approveProposal(manager, (await onlyProposal()).id);
    const now = await prisma.clientFact.findUniqueOrThrow({ where: { id: resultId! }, select: { sensitivity: true, audience: true } });
    expect(now).toEqual({ sensitivity: "SENSITIVE", audience: "RESTRICTED" });
  });

  it("a new version from the screen's form, which has no such field, keeps them too, with its people and what not to tell", async () => {
    const { manager, fact } = await setup();
    await prisma.clientFact.update({ where: { id: fact.id }, data: { doNotDisclose: "לא לספר ללקוח" } });
    const next = await supersedeClientFact(manager, fact.id, { kind: "NOTE", body: "חזרה לעבודה", sources: S1 });
    expect(next).toMatchObject({ sensitivity: "SENSITIVE", audience: "RESTRICTED", audienceUserIds: [manager.id], doNotDisclose: "לא לספר ללקוח" });
  });

  it("a flag about a possible copy says there is one, without its name", async () => {
    const { anna, propose } = await setup();
    await propose({ target: "CONTACT", payload: { knowledgeStatus: "CONFIRMED", name: "דנה", role: "CEO" } });
    const listed = await call(anna, "list_approvals", { kind: "knowledge" });
    expect(listed).toContain("ייתכן שהפריט כבר בתיק, בפריט רגיש או מוגבל");
    expect(listed).not.toContain(NAME);
    expect(JSON.stringify((await listOpenBatches(anna))[0].proposals)).not.toContain(NAME);
  });

  it("whoever may not see the item does not decide on it either way", async () => {
    const { anna, updateContact } = await setup();
    await updateContact("MEDIUM");
    const { id } = await onlyProposal();
    await expect(approveProposal(anna, id)).rejects.toThrow("מוגבל לחלק מהצוות");
    await expect(rejectProposal(anna, id, "לא נכון")).rejects.toThrow("מוגבל לחלק מהצוות");
  });

  it("an item marked sensitive after the update arrived is sensitive all the same", async () => {
    const { anna, contact, updateContact } = await setup();
    await prisma.clientContact.update({ where: { id: contact.id }, data: { sensitivity: "NORMAL", audience: "ALL_STAFF" } });
    await updateContact("MEDIUM");
    await prisma.clientContact.update({ where: { id: contact.id }, data: { sensitivity: "SENSITIVE" } });
    const [p] = (await listOpenBatches(anna))[0].proposals;
    expect(p.hiddenFor).toBeTruthy();
    expect(JSON.stringify(p)).not.toContain(SECRET);
    await expect(approveProposal(anna, p.id)).rejects.toThrow();
    expect((await onlyProposal()).state).toBe("PENDING");
  });

  it("an approver sees on the screen what it changes, and Claude does not, for the same person", async () => {
    const { client, manager, updateContact } = await setup();
    await prisma.client.update({ where: { id: client.id }, data: { ruleApproverIds: [manager.id] } });
    await updateContact("MEDIUM");
    const [p] = (await listOpenBatches(manager))[0].proposals;
    expect(p.hiddenFor).toBeNull();
    expect(JSON.stringify(p.changes)).toContain(SECRET);
    expect(await call(manager, "list_approvals", { client: "NUX", kind: "knowledge" })).not.toContain(SECRET);
  });
});
